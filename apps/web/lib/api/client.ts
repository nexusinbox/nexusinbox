import { sentAtNow, signEnvelopeV2 } from "@nexusinbox/core/envelope-v2";
import {
  AuthSessionResponse,
  AuthVerifyRequest,
  AuthVerifyResponse,
  AuthLogoutResponse,
  UpdateProfileRequest,
  AgentsResponse,
  BlocksResponse,
  BrowserPairing,
  BrowserPairingKey,
  AddContactKeysRequest,
  ContactKeysResponse,
  AgentDraftsResponse,
  OAuthAuthorizeInfo,
  OAuthGrantsResponse,
  ContactRecord,
  ContactRecordsResponse,
  CreateAgentRequest,
  CreateAgentResponse,
  AgentCredential,
  AgentCredentialsResponse,
  CreateAgentCredentialRequest,
  RecipientResolutionResponse,
  KeyWrap,
  AgentAuthTokenResponse,
  AgentAuthRefreshRequest,
  UpdateAgentRequest,
  UpdateAgentResponse,
  BlockFromMessageRequest,
  ReportCardRequest,
  ReportStatus,
  BlockFromMessageResponse,
  CreateBlockRequest,
  CreateBlockResponse,
  CreateContactResponse,
  MessageContentResponse,
  MessageListQuery,
  MessageListResponse,
  MessagePriority,
  MessageStatus,
  StatusResponse,
  AuditLogQuery,
  AuditLogResponse,
  EmergencyShutdownResponse,
  AutoReplyPolicyResponse,
  PutAutoReplyPolicyRequest,
  MarkAutoReplySentRequest,
  MarkAutoReplySentResponse,
  CreateAttachmentIntentRequest,
  CreateAttachmentIntentResponse,
  CompleteAttachmentResponse,
  ListMessageAttachmentsResponse,
  AttachmentDownloadUrlResponse,
  OutboundAttachmentRef,
} from "./types";

export type ApiClientOptions = {
  baseUrl?: string;
  bearerToken?: string;
};

/** What signs an outgoing message (docs/40 §14.2). */
export type SendSigning = {
  /** The sending device's Ed25519 private key. */
  key: CryptoKey;
  senderAid: string;
  recipientAid: string;
};

export class ApiError extends Error {
  status: number;
  /** The API's `error` word, when it sent one. */
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const DEFAULT_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL ?? "/api";

function toSearchParams(query: MessageListQuery): URLSearchParams {
  const params = new URLSearchParams({ agent_did: query.agentDid });

  if (query.status) params.set("status", query.status);
  if (query.priority) params.set("priority", query.priority);
  if (query.folder) params.set("folder", query.folder);
  if (query.threadId) params.set("thread_id", query.threadId);
  if (query.page) params.set("page", String(query.page));
  if (query.perPage) params.set("per_page", String(query.perPage));

  return params;
}

export class NexusInboxApiClient {
  private readonly baseUrl: string;
  private readonly bearerToken: string;

  constructor(options: ApiClientOptions = {}) {
    this.baseUrl = options.baseUrl ?? DEFAULT_BASE_URL;
    this.bearerToken = options.bearerToken ?? "";
  }

  private resolveBearerToken(): string {
    return this.bearerToken;
  }

  private async request<T>(
    path: string,
    init?: RequestInit,
    options?: { auth?: boolean },
  ): Promise<T> {
    const headers = new Headers(init?.headers);
    headers.set("Content-Type", "application/json");
    if (options?.auth !== false) {
      const token = this.resolveBearerToken().trim();
      if (token) {
        headers.set("Authorization", "Bearer " + token);
      }
    }

    const response = await fetch(this.baseUrl + path, {
      ...init,
      headers,
      cache: "no-store",
      credentials: "include",
    });

    if (!response.ok) {
      let message = response.statusText;
      let code: string | undefined;
      try {
        const payload = (await response.json()) as { message?: string; error?: string };
        message = payload.message ?? message;
        code = payload.error;
      } catch {
        // no-op
      }
      throw new ApiError(message || "request failed", response.status, code);
    }

    return (await response.json()) as T;
  }

  /** `request` for endpoints that answer 204 with no body. */
  private async requestNoContent(path: string, init?: RequestInit): Promise<void> {
    const headers = new Headers(init?.headers);
    headers.set("Content-Type", "application/json");
    const token = this.resolveBearerToken().trim();
    if (token) headers.set("Authorization", "Bearer " + token);
    const response = await fetch(this.baseUrl + path, {
      ...init,
      headers,
      cache: "no-store",
      credentials: "include",
    });
    if (!response.ok) {
      let message = response.statusText;
      let code: string | undefined;
      try {
        const payload = (await response.json()) as { message?: string; error?: string };
        message = payload.message ?? message;
        code = payload.error;
      } catch {
        // no-op
      }
      throw new ApiError(message || "request failed", response.status, code);
    }
  }

  async listMessages(query: MessageListQuery): Promise<MessageListResponse> {
    const params = toSearchParams(query);
    return this.request<MessageListResponse>("/messages?" + params.toString());
  }

  async listAgents(): Promise<AgentsResponse> {
    return this.request<AgentsResponse>("/agents");
  }

  async createAgent(payload: CreateAgentRequest): Promise<CreateAgentResponse> {
    return this.request<CreateAgentResponse>("/agents", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  async updateAgent(id: string, payload: UpdateAgentRequest): Promise<UpdateAgentResponse> {
    return this.request<UpdateAgentResponse>("/agents/" + encodeURIComponent(id), {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  }

  async listAgentCredentials(): Promise<AgentCredentialsResponse> {
    return this.request<AgentCredentialsResponse>("/agent-credentials");
  }

  async createAgentCredential(payload: CreateAgentCredentialRequest): Promise<AgentCredential> {
    return this.request<AgentCredential>("/agent-credentials", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  async revokeAgentCredential(id: string): Promise<void> {
    const headers = new Headers({ "Content-Type": "application/json" });
    const token = this.bearerToken.trim();
    if (token) headers.set("Authorization", "Bearer " + token);
    const response = await fetch(this.baseUrl + "/agent-credentials/" + encodeURIComponent(id), {
      method: "DELETE",
      headers,
      cache: "no-store",
      credentials: "include",
    });
    if (!response.ok) {
      throw new ApiError(response.statusText || "revoke credential failed", response.status);
    }
  }

  /**
   * Physically delete a revoked credential row. Only succeeds if the
   * row is `status='revoked'` and was revoked at least the server-side
   * grace period ago (default 7 days). See docs §non-interactive-agent
   * or `purge_agent_credential` in services/api for the contract.
   */
  async purgeAgentCredential(id: string): Promise<void> {
    const headers = new Headers({ "Content-Type": "application/json" });
    const token = this.bearerToken.trim();
    if (token) headers.set("Authorization", "Bearer " + token);
    const response = await fetch(
      this.baseUrl + "/agent-credentials/" + encodeURIComponent(id) + "/purge",
      {
        method: "POST",
        headers,
        cache: "no-store",
        credentials: "include",
      },
    );
    if (!response.ok) {
      // Surface the server's structured error (e.g. purge_grace_period)
      // so the UI can distinguish "try again later" from other failures.
      let message = response.statusText || "purge credential failed";
      try {
        const body = (await response.json()) as { message?: string; error?: string };
        if (body?.message) message = body.message;
        else if (body?.error) message = body.error;
      } catch {}
      throw new ApiError(message, response.status);
    }
  }

  async refreshAgentToken(refreshToken: string): Promise<AgentAuthTokenResponse> {
    return this.request<AgentAuthTokenResponse>(
      "/agent-auth/refresh",
      {
        method: "POST",
        body: JSON.stringify({ refresh_token: refreshToken } satisfies AgentAuthRefreshRequest),
      },
      { auth: false },
    );
  }

  async listAuditLog(query?: AuditLogQuery): Promise<AuditLogResponse> {
    const params = new URLSearchParams();
    if (query?.credential_id) params.set("credential_id", query.credential_id);
    if (query?.aid) params.set("aid", query.aid);
    if (query?.event) params.set("event", query.event);
    if (query?.event_prefix) params.set("event_prefix", query.event_prefix);
    if (query?.limit) params.set("limit", String(query.limit));
    if (query?.offset) params.set("offset", String(query.offset));
    const qs = params.toString();
    return this.request<AuditLogResponse>("/agent-audit-log" + (qs ? "?" + qs : ""));
  }

  /** Store a device list the agent's root key signed (docs/40 §4.2). */
  async putDeviceList(agentId: string, jws: string): Promise<{ version: number }> {
    return this.request<{ version: number }>(
      "/agents/" + encodeURIComponent(agentId) + "/device-list",
      { method: "PUT", body: JSON.stringify({ jws }) },
    );
  }

  /** Which browser runs the agent's automatic replies (docs/40 §17.6); null: the first one. */
  async setAutoReplyDevice(agentId: string, did: string | null): Promise<void> {
    await this.requestNoContent("/agents/" + encodeURIComponent(agentId) + "/auto-reply-device", {
      method: "PUT",
      body: JSON.stringify({ did }),
    });
  }

  // A second browser (docs/40 §17.4).
  async createBrowserPairing(aids: string[]): Promise<{ id: string; code: string; expires_at: string }> {
    return this.request("/browser-pairings", { method: "POST", body: JSON.stringify({ aids }) });
  }

  async resolveBrowserPairing(code: string): Promise<BrowserPairing> {
    return this.request<BrowserPairing>("/browser-pairings/resolve", {
      method: "POST",
      body: JSON.stringify({ code }),
    });
  }

  async getBrowserPairing(id: string): Promise<BrowserPairing> {
    return this.request<BrowserPairing>("/browser-pairings/" + encodeURIComponent(id));
  }

  async claimBrowserPairing(
    id: string,
    payload: { label: string; devices: Array<BrowserPairingKey & { proof: string }> },
  ): Promise<BrowserPairing> {
    return this.request<BrowserPairing>("/browser-pairings/" + encodeURIComponent(id) + "/claim", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  async putBrowserPairingRoot(id: string, agents: Array<{ aid: string; mac: string }>): Promise<void> {
    await this.requestNoContent("/browser-pairings/" + encodeURIComponent(id) + "/root", {
      method: "PUT",
      body: JSON.stringify({ agents }),
    });
  }

  async emergencyShutdown(agentId: string): Promise<EmergencyShutdownResponse> {
    return this.request<EmergencyShutdownResponse>(
      "/agents/" + encodeURIComponent(agentId) + "/emergency-shutdown",
      { method: "POST", body: JSON.stringify({}) },
    );
  }

  async getAutoReplyPolicy(agentId: string): Promise<AutoReplyPolicyResponse> {
    return this.request<AutoReplyPolicyResponse>(
      "/agents/" + encodeURIComponent(agentId) + "/auto-reply-policy",
    );
  }

  async putAutoReplyPolicy(
    agentId: string,
    payload: PutAutoReplyPolicyRequest,
  ): Promise<AutoReplyPolicyResponse> {
    return this.request<AutoReplyPolicyResponse>(
      "/agents/" + encodeURIComponent(agentId) + "/auto-reply-policy",
      { method: "PUT", body: JSON.stringify(payload) },
    );
  }

  async deleteAutoReplyPolicy(agentId: string): Promise<void> {
    const headers = new Headers({ "Content-Type": "application/json" });
    const token = this.bearerToken.trim();
    if (token) headers.set("Authorization", "Bearer " + token);
    const response = await fetch(
      this.baseUrl + "/agents/" + encodeURIComponent(agentId) + "/auto-reply-policy",
      {
        method: "DELETE",
        headers,
        cache: "no-store",
        credentials: "include",
      },
    );
    if (!response.ok) {
      throw new ApiError(
        response.statusText || "delete auto-reply policy failed",
        response.status,
      );
    }
  }

  async deleteAgent(id: string): Promise<void> {
    const headers = new Headers({ "Content-Type": "application/json" });
    const token = this.bearerToken.trim();
    if (token) headers.set("Authorization", "Bearer " + token);
    const response = await fetch(this.baseUrl + "/agents/" + encodeURIComponent(id), {
      method: "DELETE",
      headers,
      cache: "no-store",
      credentials: "include",
    });
    if (!response.ok) {
      throw new ApiError(response.statusText || "delete agent failed", response.status);
    }
  }

  async getMessageContent(id: string): Promise<MessageContentResponse> {
    return this.request<MessageContentResponse>(
      "/messages/" + encodeURIComponent(id) + "/content",
    );
  }

  async updateMessageStatus(id: string, status: Extract<MessageStatus, "read" | "archived">) {
    return this.request<{ id: string; status: MessageStatus }>("/messages/" + encodeURIComponent(id), {
      method: "PATCH",
      body: JSON.stringify({ status }),
    });
  }

  async updateMessageFlags(
    id: string,
    flags: { folder?: string; starred?: boolean },
  ) {
    return this.request<{ id: string; folder: string; starred: boolean }>(
      "/messages/" + encodeURIComponent(id) + "/flags",
      {
        method: "PATCH",
        body: JSON.stringify(flags),
      },
    );
  }

  /**
   * Phase 4.4c executor idempotency flip. Called by the browser auto-
   * reply executor after it has dispatched the outgoing reply via
   * {@link seedMessage}. See docs/25c §5.2.
   */
  async markAutoReplySent(
    id: string,
    params: { replyMessageId?: string } = {},
  ): Promise<MarkAutoReplySentResponse> {
    const body: MarkAutoReplySentRequest = {};
    if (params.replyMessageId) body.reply_message_id = params.replyMessageId;
    return this.request<MarkAutoReplySentResponse>(
      "/messages/" + encodeURIComponent(id) + "/auto-reply-sent",
      {
        method: "PATCH",
        body: JSON.stringify(body),
      },
    );
  }

  /**
   * Takes an inbox row before the auto-reply executor sends, so two
   * executors (two tabs, or a tab and the Agent Gateway) cannot both
   * reply. Resolves `false` when another executor holds the row or the
   * reply already went out (409). See docs/29 §2.5.
   */
  async claimAutoReply(id: string): Promise<boolean> {
    try {
      await this.request<{ claimed: boolean }>(
        "/messages/" + encodeURIComponent(id) + "/auto-reply-claim",
        { method: "POST" },
      );
      return true;
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) return false;
      throw error;
    }
  }

  /**
   * Gives back an unsent claim after the API refused the send, so a later
   * pass can retry. 204 on success, so this skips {@link request}, which
   * always parses a JSON body.
   */
  async releaseAutoReplyClaim(id: string): Promise<void> {
    const headers = new Headers();
    const token = this.bearerToken.trim();
    if (token) headers.set("Authorization", "Bearer " + token);
    const response = await fetch(
      this.baseUrl + "/messages/" + encodeURIComponent(id) + "/auto-reply-claim",
      {
        method: "DELETE",
        headers,
        cache: "no-store",
        credentials: "include",
      },
    );
    if (!response.ok) {
      throw new ApiError(response.statusText || "release failed", response.status);
    }
  }

  /**
   * Record that an auto-reply was left to the person because the sender's
   * device list did not check out (docs/40 §13.3). Reason code only.
   */
  async skipAutoReply(id: string, reason: string): Promise<void> {
    await this.requestNoContent("/messages/" + encodeURIComponent(id) + "/auto-reply-skip", {
      method: "POST",
      body: JSON.stringify({ reason }),
    });
  }

  /** The browser's MAC over the agent's root, for a paired computer (docs/40 §13.5). */
  async putPairingRoot(credentialId: string, mac: string): Promise<void> {
    await this.requestNoContent("/agent-credentials/" + encodeURIComponent(credentialId) + "/pairing-root", {
      method: "PUT",
      body: JSON.stringify({ mac }),
    });
  }

  async seedMessage(params: {
    senderDid: string;
    recipientDid: string;
    subjectEncrypted: string;
    encryptedContent: string;
    encryptedKey: string;
    nonce: string;
    /**
     * The sending device's key and both agents: the whole envelope is
     * signed here, with signature v2 (docs/40 §14.2).
     */
    signing: SendSigning;
    threadId?: string | null;
    attachments?: OutboundAttachmentRef[];
    /**
     * MIME for the encrypted body. Defaults to "text/plain" to
     * preserve the pre-A2A behaviour for every existing caller.
     * A2A (docs/24) callers set this to
     * "application/vnd.nexusinbox.a2a+json; v=1" so the recipient
     * knows to parse the decrypted body as a protocol envelope.
     */
    contentType?: string;
    /**
     * Phase 4.4c executor marker — when the browser auto-reply
     * executor sends a message it tags the envelope so the
     * recipient-side server evaluator skips it and no second auto-
     * reply is triggered. Recommended value: "client_protocol_v1"
     * (docs/25c §3.1).
     */
    autoReplyOrigin?: string;
    /**
     * The content key wrapped for the sender's own encryption key, so the
     * sender can read the message later (docs/35 §5). Not signed.
     */
    senderEncryptedKey?: string;
    /** The content key for each recipient device / own device (docs/38). */
    encryptedKeys?: KeyWrap[];
    senderEncryptedKeys?: KeyWrap[];
  }) {
    const attachments = params.attachments ?? [];
    const contentType = params.contentType ?? "text/plain";
    const metadata: Record<string, unknown> = {
      subject_encrypted: params.subjectEncrypted,
      content_type: contentType,
      has_attachments: attachments.length > 0,
    };
    const sentAt = sentAtNow();
    const signature = await signEnvelopeV2(params.signing.key, {
      sender_aid: params.signing.senderAid,
      sender_did: params.senderDid,
      recipient_aid: params.signing.recipientAid,
      recipient_did: params.recipientDid,
      sent_at: sentAt,
      content_type: contentType,
      thread_id: params.threadId || null,
      subject_encrypted: params.subjectEncrypted,
      encrypted_content: params.encryptedContent,
      encrypted_key: params.encryptedKey,
      nonce: params.nonce,
      sender_encrypted_key: params.senderEncryptedKey || null,
      encrypted_keys: params.encryptedKeys ?? [],
      sender_encrypted_keys: params.senderEncryptedKeys ?? [],
      attachments: attachments.map((a) => ({
        id: a.attachment_id,
        metadata_encrypted: a.metadata_encrypted,
        metadata_nonce: a.metadata_nonce,
      })),
    });
    if (params.threadId) {
      metadata.thread_id = params.threadId;
    }
    if (params.autoReplyOrigin) {
      metadata.auto_reply_origin = params.autoReplyOrigin;
    }
    const envelope: Record<string, unknown> = {
      encrypted_content: params.encryptedContent,
      encrypted_key: params.encryptedKey,
      nonce: params.nonce,
      signature_v2: {
        signature,
        sent_at: sentAt,
        sender_aid: params.signing.senderAid,
        recipient_aid: params.signing.recipientAid,
      },
      metadata,
    };
    if (params.senderEncryptedKey) {
      envelope.sender_encrypted_key = params.senderEncryptedKey;
    }
    if (params.encryptedKeys?.length) {
      envelope.encrypted_keys = params.encryptedKeys;
    }
    if (params.senderEncryptedKeys?.length) {
      envelope.sender_encrypted_keys = params.senderEncryptedKeys;
    }
    const body: Record<string, unknown> = {
      sender_did: params.senderDid,
      recipient_did: params.recipientDid,
      envelope,
    };
    if (attachments.length > 0) {
      body.attachment_ids = attachments.map((a) => a.attachment_id);
      body.attachments = attachments;
    }
    return this.request<{ message_id: string; status: string }>("/messages", {
      method: "POST",
      body: JSON.stringify(body),
    });
  }

  // --- Attachments (docs/17_attachment_upload_r2_spec.md) ----------------

  async createAttachmentIntent(
    request: CreateAttachmentIntentRequest,
  ): Promise<CreateAttachmentIntentResponse> {
    return this.request<CreateAttachmentIntentResponse>("/attachments/intents", {
      method: "POST",
      body: JSON.stringify(request),
    });
  }

  async completeAttachment(
    attachmentId: string,
    ciphertextSizeBytes: number,
  ): Promise<CompleteAttachmentResponse> {
    return this.request<CompleteAttachmentResponse>(
      `/attachments/${encodeURIComponent(attachmentId)}/complete`,
      {
        method: "POST",
        body: JSON.stringify({ ciphertext_size_bytes: ciphertextSizeBytes }),
      },
    );
  }

  async deleteAttachment(attachmentId: string): Promise<void> {
    await this.request<void>(`/attachments/${encodeURIComponent(attachmentId)}`, {
      method: "DELETE",
    });
  }

  async listMessageAttachments(
    messageId: string,
  ): Promise<ListMessageAttachmentsResponse> {
    return this.request<ListMessageAttachmentsResponse>(
      `/messages/${encodeURIComponent(messageId)}/attachments`,
    );
  }

  async getAttachmentDownloadUrl(
    messageId: string,
    attachmentId: string,
  ): Promise<AttachmentDownloadUrlResponse> {
    return this.request<AttachmentDownloadUrlResponse>(
      `/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}/download`,
      { method: "POST", body: "{}" },
    );
  }

  async listBlocks(): Promise<BlocksResponse> {
    return this.request<BlocksResponse>("/blocks");
  }

  async createBlock(payload: CreateBlockRequest): Promise<CreateBlockResponse> {
    return this.request<CreateBlockResponse>("/blocks", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  /**
   * Register a block against the sender of a specific received
   * message. Server resolves sender_did → world_id_hash internally
   * so the UI never has to surface / collect the raw hash.
   */
  async blockFromMessage(
    messageId: string,
    payload: BlockFromMessageRequest,
  ): Promise<BlockFromMessageResponse> {
    return this.request<BlockFromMessageResponse>(
      "/blocks/from-message/" + encodeURIComponent(messageId),
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  }

  async deleteBlock(id: string): Promise<void> {
    const headers = new Headers({ "Content-Type": "application/json" });
    const token = this.bearerToken.trim();
    if (token) headers.set("Authorization", "Bearer " + token);
    const response = await fetch(this.baseUrl + "/blocks/" + encodeURIComponent(id), {
      method: "DELETE",
      headers,
      cache: "no-store",
      credentials: "include",
    });
    if (!response.ok) {
      throw new ApiError(response.statusText || "delete block failed", response.status);
    }
  }

  async listContacts(): Promise<ContactRecordsResponse> {
    return this.request<ContactRecordsResponse>("/contacts");
  }

  async resolveRecipient(identifier: string): Promise<RecipientResolutionResponse> {
    const params = new URLSearchParams({ identifier });
    return this.request<RecipientResolutionResponse>("/recipients/resolve?" + params.toString());
  }

  /** An agent's device list versions after `after` (docs/40 §17.3). */
  async deviceListHistory(aid: string, after: number): Promise<Array<{ version: number; jws: string }>> {
    const params = new URLSearchParams({ aid, after: String(after) });
    const response = await this.request<{ lists: Array<{ version: number; jws: string }> }>(
      "/recipients/device-lists?" + params.toString(),
    );
    return response.lists;
  }

  async createContact(payload: { did: string; sealed: string }): Promise<CreateContactResponse> {
    return this.request<CreateContactResponse>("/contacts", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  async updateContact(id: string, payload: { sealed: string }): Promise<ContactRecord> {
    return this.request<ContactRecord>("/contacts/" + encodeURIComponent(id), {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  }

  async oauthAuthorizeInfo(query: string): Promise<OAuthAuthorizeInfo> {
    return this.request<OAuthAuthorizeInfo>("/oauth/authorize/info?" + query);
  }

  async oauthAuthorizeDecide(
    params: Record<string, string>,
    approve: boolean,
  ): Promise<{ redirect_to: string }> {
    return this.request<{ redirect_to: string }>("/oauth/authorize", {
      method: "POST",
      body: JSON.stringify({ ...params, approve }),
    });
  }

  async setCloudAccess(
    credentialId: string,
    enabled: boolean,
  ): Promise<{ cloud_access: boolean; disconnected: number }> {
    return this.request<{ cloud_access: boolean; disconnected: number }>(
      "/agent-credentials/" + encodeURIComponent(credentialId) + "/cloud-access",
      { method: "PUT", body: JSON.stringify({ enabled }) },
    );
  }

  async listOAuthGrants(): Promise<OAuthGrantsResponse> {
    return this.request<OAuthGrantsResponse>("/oauth/grants");
  }

  /** Close the notice that a connection ended; the connection is not touched. */
  async dismissOAuthNotice(id: string): Promise<void> {
    await this.requestNoContent("/oauth/grants/" + encodeURIComponent(id) + "/dismiss", { method: "POST" });
  }

  async deleteOAuthGrant(id: string): Promise<void> {
    await this.requestNoContent("/oauth/grants/" + encodeURIComponent(id), { method: "DELETE" });
  }

  async listAgentDrafts(): Promise<AgentDraftsResponse> {
    return this.request<AgentDraftsResponse>("/agent-drafts");
  }

  /**
   * The draft's content key wrapped for the sending agent, so the agent's
   * owner can read the sent message (docs/35 §5), and for every device of
   * both agents (docs/38). The reviewing browser opened the draft, so it
   * holds the content key.
   */
  async sendAgentDraft(
    id: string,
    wraps: {
      senderEncryptedKey?: string;
      encryptedKeys?: KeyWrap[];
      senderEncryptedKeys?: KeyWrap[];
    } = {},
  ): Promise<{ message_id: string; status: string }> {
    const body: Record<string, unknown> = {};
    if (wraps.senderEncryptedKey) body.sender_encrypted_key = wraps.senderEncryptedKey;
    if (wraps.encryptedKeys?.length) body.encrypted_keys = wraps.encryptedKeys;
    if (wraps.senderEncryptedKeys?.length) body.sender_encrypted_keys = wraps.senderEncryptedKeys;
    return this.request<{ message_id: string; status: string }>(
      "/agent-drafts/" + encodeURIComponent(id) + "/send",
      Object.keys(body).length > 0
        ? { method: "POST", body: JSON.stringify(body) }
        : { method: "POST" },
    );
  }

  async deleteAgentDraft(id: string): Promise<void> {
    await this.requestNoContent("/agent-drafts/" + encodeURIComponent(id), { method: "DELETE" });
  }

  async listContactKeys(): Promise<ContactKeysResponse> {
    return this.request<ContactKeysResponse>("/contact-keys");
  }

  async addContactKeys(payload: AddContactKeysRequest): Promise<void> {
    await this.requestNoContent("/contact-keys", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  /** The contacts key wrapped to a browser added with a pairing (docs/40 §17.4). */
  async addDeviceContactKey(payload: { did: string; wrapped_key: string }): Promise<void> {
    await this.requestNoContent("/contact-keys/devices", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  async resetContactKeys(): Promise<void> {
    await this.requestNoContent("/contact-keys", { method: "DELETE" });
  }

  async deleteContact(id: string): Promise<void> {
    const headers = new Headers({ "Content-Type": "application/json" });
    const token = this.bearerToken.trim();
    if (token) headers.set("Authorization", "Bearer " + token);
    const response = await fetch(this.baseUrl + "/contacts/" + encodeURIComponent(id), {
      method: "DELETE",
      headers,
      cache: "no-store",
      credentials: "include",
    });
    if (!response.ok) {
      throw new ApiError(response.statusText || "delete contact failed", response.status);
    }
  }

  async approveMessage(id: string): Promise<{ id: string; status: MessageStatus }> {
    return this.updateMessageStatus(id, "read");
  }

  async rejectMessage(id: string): Promise<{ id: string; status: MessageStatus }> {
    return this.updateMessageStatus(id, "archived");
  }

  async verifyAuth(payload: AuthVerifyRequest): Promise<AuthVerifyResponse> {
    return this.request<AuthVerifyResponse>(
      "/auth/verify",
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
      { auth: false },
    );
  }

  async getStatus(): Promise<StatusResponse> {
    return this.request<StatusResponse>("/status", { method: "GET" }, { auth: false });
  }

  async getAuthSession(): Promise<AuthSessionResponse> {
    // Do not throw on 401/unauthenticated: callers rely on the
    // `authenticated` flag to decide how to react. Throwing would
    // leave TanStack Query in an error state with undefined data,
    // which races against guards that drive /login redirects.
    const response = await fetch(this.baseUrl + "/auth/session", {
      method: "GET",
      headers: { "Content-Type": "application/json" },
      cache: "no-store",
      credentials: "include",
    });

    if (response.status === 401 || response.status === 403) {
      return { authenticated: false } as AuthSessionResponse;
    }

    if (!response.ok) {
      throw new ApiError(response.statusText || "auth session failed", response.status);
    }

    return (await response.json()) as AuthSessionResponse;
  }

  async updateAuthProfile(payload: UpdateProfileRequest): Promise<AuthSessionResponse> {
    return this.request<AuthSessionResponse>(
      "/auth/session",
      {
        method: "PATCH",
        body: JSON.stringify(payload),
      },
      { auth: false },
    );
  }

  /** Closes the notice of a warning (docs/51). */
  /** How many more reports the person can send now, and what they reported. */
  async getReportStatus(): Promise<ReportStatus> {
    return this.request<ReportStatus>("/reports");
  }

  /** Reports a public card to the operator (docs/51 §3.1). */
  async reportCard(payload: ReportCardRequest): Promise<void> {
    await this.requestNoContent("/reports/card", { method: "POST", body: JSON.stringify(payload) });
  }

  /** Asks once for a stop to be looked at again (docs/51 §8). */
  async appeal(id: string, sealed: string): Promise<void> {
    await this.requestNoContent("/auth/restrictions/" + encodeURIComponent(id) + "/appeal", {
      method: "POST",
      body: JSON.stringify({ sealed }),
    });
  }

  async acknowledgeWarning(id: string): Promise<void> {
    await this.requestNoContent("/auth/restrictions/" + encodeURIComponent(id) + "/acknowledge", { method: "POST" });
  }

  /**
   * Deletes the signed-in person's account (DELETE /auth/account). 204 on
   * success, so this skips {@link request}, which always parses a JSON body.
   * A 403 means the sign-in is too old: sign in with World ID again first.
   */
  async deleteAccount(): Promise<void> {
    const response = await fetch(this.baseUrl + "/auth/account", {
      method: "DELETE",
      cache: "no-store",
      credentials: "include",
    });
    if (!response.ok) {
      let message = response.statusText;
      try {
        const payload = (await response.json()) as { message?: string };
        message = payload.message ?? message;
      } catch {
        // empty body
      }
      throw new ApiError(message || "delete account failed", response.status);
    }
  }

  async logoutAuth(): Promise<AuthLogoutResponse> {
    return this.request<AuthLogoutResponse>(
      "/auth/logout",
      {
        method: "POST",
        body: JSON.stringify({}),
      },
      { auth: false },
    );
  }
}

export const defaultApiClient = new NexusInboxApiClient();

/**
 * Device list versions for the checks in core (docs/40 §17.3), fetched only
 * when a list is signed by a signer not trusted yet. Null when they cannot
 * be fetched: the check then stops.
 */
export const deviceListHistory = (aid: string, after: number) =>
  defaultApiClient.deviceListHistory(aid, after).catch(() => null);

// Produce a friendly display for a participant. Falls back to a
// short prefix of the DID so the inbox is never dominated by raw
// base58 strings. Prefer the server-computed label when available.
export function formatParticipant(label: string | null | undefined, did: string): string {
  const trimmed = label?.trim();
  if (trimmed) return trimmed;
  if (!did) return "(不明な相手)";
  if (did.length <= 18) return did;
  return did.slice(0, 12) + "…" + did.slice(-4);
}

export function mapPriorityLabel(priority: MessagePriority): string {
  switch (priority) {
    case "high":
      return "優先度 高";
    case "normal":
      return "優先度 標準";
    case "low":
      return "優先度 低";
    case "background":
      return "要確認";
    default:
      return "優先度 標準";
  }
}
