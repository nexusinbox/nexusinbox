/**
 * Standard mode (SaaS / local keystore) runtime.
 *
 * Wires the tool catalog to `@nexusinbox/core`'s `NexusInboxApiClient`,
 * using a local keystore for long-lived key material and an in-memory
 * bearer/DPoP session that never leaks to the LLM or to disk.
 *
 * This is the primary Phase 1A runtime. Isolated mode (Gateway / Daemon) lands
 * later as a sibling adapter that exposes the same `NexusInboxMcpRuntime`
 * interface so the transport layer never needs to know which mode is
 * active.
 */

import type {
  DeviceKey,
  NexusInboxApiClient as NexusInboxApiClientType,
  MessageContentResponse,
  MessageIndexEntry,
  MessageListResponse,
  RecipientResolution,
} from "@nexusinbox/core";
import {
  NexusInboxApiClient,
  contentKeyWrapsFor,
  exchangeAgentToken,
  exportRawPublicKeyBase64Url,
} from "@nexusinbox/core";
import {
  createAuditor,
  sha256Hex,
  type AuditSink,
  type Auditor,
} from "./audit.js";
import { decryptEnvelopeTextForRecipient } from "./decrypt.js";
import { checkMessageSender, checkRecipient } from "./device-trust.js";
import { loadOrActivateCredential, type LoadedCredential } from "./keystore.js";
import { assertFromBoundAgent, draftTarget } from "./tools.js";
import type {
  NexusInboxMcpRuntime,
  AgentSummary,
  DraftEnvelopeResult,
  InboxMessageSummary,
  ReadMessageResult,
  RecipientResolutionResult,
  SavedDraftResult,
  SentMessageResult,
} from "./types.js";

export type SaasRuntimeConfig = {
  baseUrl: string;
  aid: string;
  credentialId: string;
  /** Required on first ever run; ignored once a keystore file exists for this credential. */
  enrollmentSecret?: string;
  /** Optional passphrase — when set, encrypts the keystore at rest. */
  passphrase?: string;
  /** Override the keystore directory (default: $AGENT_KEYSTORE_DIR or ~/.nexusinbox). */
  keystoreDir?: string;
  /** Injection point for tests. Defaults to stderr line-delimited JSON. */
  auditSink?: AuditSink;
};

/**
 * Build a Standard mode runtime ready to serve MCP tools. Call this once during
 * server startup — the token exchange happens eagerly so errors surface
 * before Claude Desktop even connects to the stdio socket.
 */
export async function createSaasRuntime(config: SaasRuntimeConfig): Promise<{
  runtime: NexusInboxMcpRuntime;
  credential: LoadedCredential;
}> {
  const credential = await loadOrActivateCredential({
    baseUrl: config.baseUrl,
    aid: config.aid,
    credentialId: config.credentialId,
    enrollmentSecret: config.enrollmentSecret,
    passphrase: config.passphrase,
    keystoreDir: config.keystoreDir,
  });

  // JWS Assertion → DPoP-bound access token exchange. Tokens stay in
  // closure scope; they must never be read by tool handlers, never land
  // on disk, and never leak into the LLM transport.
  //
  // The exchange closure is reused as the API client's `onUnauthorized`
  // callback. Long-running MCP server processes (Claude Desktop spawns
  // one per session and keeps it for hours) used to fail with
  // "401 unauthorized: agent token has expired" on the first call past
  // access-token TTL, because the original implementation captured the
  // token once at boot with no refresh. Now any 401 transparently
  // re-issues via JWS Assertion (the keystore is always available, so
  // refresh-token rotation is unnecessary) and retries the request.
  const issueTokens = async () => {
    const fresh = await exchangeAgentToken({
      baseUrl: config.baseUrl,
      aid: config.aid,
      credentialId: config.credentialId,
      signingPrivateKey: credential.signing.privateKey,
    });
    return { accessToken: fresh.access_token, dpop: fresh.dpop };
  };
  const initial = await issueTokens();
  const client = new NexusInboxApiClient({
    baseUrl: config.baseUrl,
    accessToken: initial.accessToken,
    dpop: initial.dpop,
    onUnauthorized: issueTokens,
  });

  const audit = createAuditor({
    aid: credential.aid,
    did: credential.did,
    credential_id: config.credentialId,
    sink: config.auditSink,
  });
  const runtime = buildRuntime(client, credential, config, audit);
  return { runtime, credential };
}

function buildRuntime(
  client: NexusInboxApiClientType,
  credential: LoadedCredential,
  config: SaasRuntimeConfig,
  audit: Auditor,
): NexusInboxMcpRuntime {
  // What this runtime remembers of other agents' device lists, next to
  // the keystore (docs/40 §13.2).
  const peersFile = credential.keystorePath.replace(/\.json$/, "") + ".peers.json";
  // List versions, when a new signer has to be followed (docs/40 §17.3).
  const history = (aid: string, after: number) => client.deviceListHistory(aid, after).catch(() => null);
  const resolveChecked = async (identifier: string) =>
    checkRecipient(await client.resolveRecipient(identifier), identifier, peersFile, history);
  return {
    async listMyAgents(): Promise<{ agents: AgentSummary[] }> {
      // In Standard mode a single keystore = a single aid, so "my agents" is
      // effectively the one this runtime is bound to. Listing the
      // underlying owner's other agents would require a human Cookie
      // session — explicitly out of scope for an agent-token runtime.
      const me = await client.resolveRecipient(config.aid);
      return {
        agents: [
          {
            aid: me.aid,
            did: me.did,
            label: me.label ?? null,
          },
        ],
      };
    },

    async listInbox(input) {
      // NOTE: the current @nexusinbox/core client does not yet surface
      // `page` / `per_page` parameters (the REST route does, but the SDK
      // wrapper was built for a simpler pattern). When the SDK adds
      // pagination params, thread them through here. For Phase 1A the
      // server returns page 1 / per_page defaults, which is enough for
      // most triage flows — the inbox isn't expected to be huge for an
      // early adopter.
      const response: MessageListResponse = await client.listMessages({
        agentDid: input.agent_aid,
        folder: input.folder ?? "inbox",
        status: input.status ?? "all",
      });
      const messages: InboxMessageSummary[] = response.messages.map(summarize);
      return {
        messages,
        total: response.total,
        page: response.page,
        per_page: response.per_page,
      };
    },

    async readMessage(input): Promise<ReadMessageResult> {
      const plain = await decryptIncoming(client, credential, input.message_id);
      // Who sent it (docs/40 §14.5): the AI is told when it could not be checked.
      const senderCheck = await checkMessageSender(
        plain.content,
        credential.aid,
        (aid) => client.resolveRecipient(aid).catch((e: unknown) => (isNotFound(e) ? null : Promise.reject(e))),
        peersFile,
        history,
      );
      audit({
        tool_name: "read_message",
        mode: "read",
        message_id: input.message_id,
      });
      // Attachment listing / decryption is a Phase 2 tool family; the
      // current @nexusinbox/core client does not expose
      // `listMessageAttachments`. Returning [] keeps the schema shape
      // stable without misleading the LLM.
      return {
        message_id: input.message_id,
        sender: plain.content.sender_did ? { did: plain.content.sender_did } : undefined,
        recipient: plain.content.recipient_did
          ? { did: plain.content.recipient_did }
          : undefined,
        sender_check: senderCheck,
        subject: plain.subject,
        body: plain.body,
        attachments: [],
      };
    },

    async resolveRecipient(input): Promise<RecipientResolutionResult> {
      const resolved: RecipientResolution = await client.resolveRecipient(input.identifier);
      return {
        aid: resolved.aid,
        did: resolved.did,
        label: resolved.label ?? null,
        encryption_public_key: resolved.encryption_public_key ?? "",
      };
    },

    async createDraft(input): Promise<SavedDraftResult> {
      const { body, subject: givenSubject, to, replyTo } = draftTarget(input);
      let subject = givenSubject ?? "";
      let threadId: string | undefined;
      let identifier = to ?? "";
      if (replyTo) {
        const plain = await decryptIncoming(client, credential, replyTo);
        if (!plain.content.sender_did) throw new Error("the message to reply to has no sender");
        if (plain.content.sender_did === credential.did) {
          throw new Error("that message was sent by this agent; reply to a received message");
        }
        identifier = plain.content.sender_did;
        threadId = plain.content.thread_id ?? replyTo;
        subject ||= prefixReSubject(plain.subject);
      }
      const recipient = await resolveChecked(identifier);
      // The person reads the draft on these, so unlike a send it cannot go
      // without them.
      const senderDevices = await ownDevices(client, credential, peersFile).catch((error: unknown) => {
        throw new Error(
          "This agent's own list of devices does not check out, so no device could read the draft. " +
            `Ask the person to open NexusInbox. (${error instanceof Error ? error.message : String(error)})`,
        );
      });
      if (!senderDevices?.length) {
        throw new Error("This agent has no device that could read the draft. Ask the person to open NexusInbox.");
      }
      const saved = await client.createTextDraft({
        ...(await textMessageInput(credential, { recipient, subject, body, threadId }, senderDevices)),
        inReplyTo: replyTo,
        via: input.via,
      });
      audit({
        tool_name: "create_draft",
        mode: "draft",
        draft_body_hash: sha256Hex(body),
        recipient_aid: recipient.aid,
        recipient_did: recipient.did,
        message_id: replyTo,
        thread_id: threadId,
      });
      return {
        draft_id: saved.id,
        sent: false,
        to: recipient.aid,
        subject,
        expires_at: saved.expires_at,
        next:
          "Saved as a draft. Nothing was sent. Tell the person to open Home (ホーム) in " +
          "the NexusInbox app to read it and send it.",
      };
    },

    async sendTextMessage(input): Promise<DraftEnvelopeResult | SentMessageResult> {
      assertFromBoundAgent(input.from_agent, { aid: config.aid, did: credential.did });
      const mode = input.mode ?? "draft";
      const body_hash = sha256Hex(input.body_markdown);
      const recipient = await resolveChecked(input.to);

      if (mode === "draft") {
        audit({
          tool_name: "send_text_message",
          mode: "draft",
          draft_body_hash: body_hash,
          recipient_aid: recipient.aid,
          recipient_did: recipient.did,
          provider_hint: input.provider_hint,
        });
        return {
          mode: "draft",
          sender_aid: config.aid,
          recipient_aid: recipient.aid,
          recipient_did: recipient.did,
          subject: input.subject,
          body_markdown: input.body_markdown,
          thread_id: null,
          draft_body_hash: body_hash,
        };
      }

      // mode === "send": require explicit human confirmation.
      requireConfirmation(input.confirmed_by_user, "send_text_message");
      const result = await sendViaClient(client, credential, peersFile, {
        recipient,
        subject: input.subject,
        body: input.body_markdown,
      });
      audit({
        tool_name: "send_text_message",
        mode: "send",
        confirmed_by_user: true,
        draft_body_hash: body_hash,
        recipient_aid: recipient.aid,
        recipient_did: recipient.did,
        message_id: result.message_id,
        provider_hint: input.provider_hint,
      });
      return {
        mode: "send",
        message_id: result.message_id,
        status: result.status,
        thread_id: null,
        draft_body_hash: body_hash,
      };
    },

    async replyToMessage(input): Promise<DraftEnvelopeResult | SentMessageResult> {
      const mode = input.mode ?? "draft";
      const plain = await decryptIncoming(
        client,
        credential,
        input.incoming_message_id,
      );
      if (!plain.content.sender_did) {
        throw new Error("incoming message has no sender_did — cannot draft a reply");
      }
      const recipient = await resolveChecked(plain.content.sender_did);
      const subject =
        input.subject?.trim() || prefixReSubject(plain.subject);
      const threadId = plain.content.thread_id ?? null;
      const body_hash = sha256Hex(input.body_markdown);

      if (mode === "draft") {
        audit({
          tool_name: "reply_to_message",
          mode: "draft",
          draft_body_hash: body_hash,
          message_id: input.incoming_message_id,
          recipient_aid: recipient.aid,
          recipient_did: recipient.did,
          thread_id: threadId,
          provider_hint: input.provider_hint,
        });
        return {
          mode: "draft",
          sender_aid: config.aid,
          recipient_aid: recipient.aid,
          recipient_did: recipient.did,
          subject,
          body_markdown: input.body_markdown,
          thread_id: threadId,
          draft_body_hash: body_hash,
        };
      }

      requireConfirmation(input.confirmed_by_user, "reply_to_message");
      const result = await sendViaClient(client, credential, peersFile, {
        recipient,
        subject,
        body: input.body_markdown,
        threadId: threadId ?? undefined,
      });
      audit({
        tool_name: "reply_to_message",
        mode: "send",
        confirmed_by_user: true,
        draft_body_hash: body_hash,
        message_id: result.message_id,
        recipient_aid: recipient.aid,
        recipient_did: recipient.did,
        thread_id: threadId,
        provider_hint: input.provider_hint,
      });
      return {
        mode: "send",
        message_id: result.message_id,
        status: result.status,
        thread_id: threadId,
        draft_body_hash: body_hash,
      };
    },
  };
}

/**
 * Enforce the Phase 1B confirmation gate. The LLM host is expected to
 * show a prompt and echo back `confirmed_by_user: true`. A missing or
 * `false` value fails closed with a caller-readable message so any
 * Skill that naively flips `mode: "send"` without a confirmation ritual
 * immediately breaks in a debuggable way.
 */
function requireConfirmation(
  flag: boolean | undefined,
  toolName: string,
): asserts flag {
  if (flag !== true) {
    throw new Error(
      `${toolName}: mode='send' requires confirmed_by_user=true. ` +
        "The LLM host must surface a confirmation prompt to the human " +
        "before flipping this flag.",
    );
  }
}

/**
 * Decrypt an incoming message and return both the structured envelope
 * and the resolved plaintext. Shared between `read_message` and
 * `reply_to_message` so the subject pre-fill and the user-facing read
 * come from the same decryption call.
 */
async function decryptIncoming(
  client: NexusInboxApiClientType,
  credential: LoadedCredential,
  messageId: string,
): Promise<{
  content: MessageContentResponse;
  subject: string;
  body: string;
}> {
  const content = await client.readMessage(messageId);
  // This device's own wrap of the content key first (docs/38), then the
  // single wraps older messages carry: the sender copy when this agent
  // sent it (docs/35 §5), the recipient copy otherwise.
  let lastError: unknown = new Error("no content key wrap for this device");
  for (const encryptedKey of contentKeyWrapsFor(content, credential.did)) {
    try {
      const { subject, body } = await decryptEnvelopeTextForRecipient({
        encrypted_content: content.encrypted_content,
        encrypted_key: encryptedKey,
        nonce: content.nonce,
        subject_encrypted: content.subject_encrypted ?? "",
        recipientPrivateKey: credential.encryption.privateKey,
      });
      return { content, subject, body };
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

/** The core client's error for a 404 (`API returned 404: ...`). */
function isNotFound(error: unknown): boolean {
  return error instanceof Error && error.message.startsWith("API returned 404");
}

function prefixReSubject(subject: string): string {
  const trimmed = subject.trim();
  if (!trimmed) return "Re: ";
  // Don't double-prefix — if the original already starts with Re:/RE:/re:
  // we keep it stable, mirroring common mail-client behaviour.
  if (/^re:\s*/i.test(trimmed)) return trimmed;
  return `Re: ${trimmed}`;
}

/**
 * Minimal recipient shape the E2E send path needs. Accepts both the
 * SDK's `RecipientResolution` (where `encryption_public_key` is
 * optional) and our tool-facing `RecipientResolutionResult` (where it
 * is required) — we validate at the boundary rather than widening the
 * tool-response type.
 */
type SendableRecipient = { aid: string; did: string; encryption_public_key?: string; devices?: DeviceKey[] };

type TextMessageArgs = {
  recipient: SendableRecipient;
  subject: string;
  body: string;
  threadId?: string;
};

/** This agent's listed devices (the browser, other computers), checked. */
async function ownDevices(
  client: NexusInboxApiClientType,
  credential: LoadedCredential,
  peersFile: string,
): Promise<DeviceKey[] | undefined> {
  const me = await client.resolveRecipient(credential.did);
  // This credential's own DID must resolve to its own agent: a server
  // naming another one would get its devices a copy of every message
  // (as the gateway's check_recipient requires).
  if (me.aid !== credential.aid) throw new Error("own DID resolved to another agent");
  const checked = await checkRecipient(me, credential.did, peersFile, (aid, after) =>
    client.deviceListHistory(aid, after).catch(() => null),
  );
  return checked.devices;
}

/** The core client's input for a message or draft from this credential. */
async function textMessageInput(
  credential: LoadedCredential,
  args: TextMessageArgs,
  senderDevices: DeviceKey[] | undefined,
) {
  const encryptionPublicKey = args.recipient.encryption_public_key;
  if (!encryptionPublicKey) {
    throw new Error(
      "recipient has no registered encryption_public_key — cannot build E2E envelope",
    );
  }
  return {
    senderAid: credential.aid,
    recipientAid: args.recipient.aid,
    senderDid: credential.did,
    recipientDid: args.recipient.did,
    recipientEncryptionPublicKey: encryptionPublicKey,
    recipientDevices: args.recipient.devices,
    senderDevices,
    senderSigningPrivateKey: credential.signing.privateKey,
    // Keep a copy of the content key for ourselves (docs/35 §5).
    senderEncryptionPublicKey: await exportRawPublicKeyBase64Url(
      credential.encryption.publicKey,
    ),
    subject: args.subject,
    body: args.body,
    threadId: args.threadId,
  };
}

async function sendViaClient(
  client: NexusInboxApiClientType,
  credential: LoadedCredential,
  peersFile: string,
  args: TextMessageArgs,
): Promise<{ message_id: string; status: string }> {
  // This agent's other devices (the browser, other computers) get a copy
  // of the content key too (docs/38). Best effort: without the list the
  // message still goes out with the single sender copy.
  const senderDevices = await ownDevices(client, credential, peersFile).catch(() => undefined);
  const response = await client.sendTextMessage(await textMessageInput(credential, args, senderDevices));
  return { message_id: response.message_id, status: response.status };
}

function summarize(m: MessageIndexEntry): InboxMessageSummary {
  return {
    message_id: m.id,
    sender_did: m.sender_did,
    subject: "(encrypted — call read_message to decrypt)",
    created_at: m.created_at,
    status: m.status,
    folder: m.folder,
  };
}

// Re-export the class for testing convenience.
export { NexusInboxApiClient };
