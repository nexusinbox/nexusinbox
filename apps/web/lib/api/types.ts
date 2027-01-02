import type { AgentCard } from "../agents/card";

export type MessagePriority = "high" | "normal" | "low" | "background";
export type MessageStatus = "unread" | "read" | "archived";
export type MessageFolder =
  | "inbox"
  | "sent"
  | "drafts"
  | "archive"
  | "spam"
  | "trash"
  | "pending_approval";
// Virtual folders are not real buckets — the server resolves them by
// combining folder+starred+exclusions. Kept as a separate type so the
// call-site knows they can only appear in queries, never as a stored
// value on MessageIndexEntry.folder.
export type MessageFolderQuery = MessageFolder | "starred" | "all";

// Raw IDKit result forwarded directly to the backend.
// The backend adds action and forwards to World ID v4 verify API.
export type AuthVerifyRequest = {
  // Raw IDKit result (protocol_version 3.0 or 4.0)
  idkit_result: Record<string, unknown>;
  // Action name for verification
  action: string;
};

export type AuthVerifyResponse = {
  user: {
    id: string;
    display_name: string | null;
    verification_level: string;
    created_at: string;
  };
};

export type AuthLogoutResponse = {
  success: boolean;
};

export type AuthSessionUser = {
  id: string;
  display_name: string | null;
  verification_level: string;
  created_at: string;
};

/** A warning, temporary stop or ban (docs/51). */
export type AccountRestriction = {
  id: string;
  /** "lifted": a stop that ended on the person's appeal, until they close the notice. */
  level: "warn" | "suspend" | "ban" | "lifted";
  reason: "spam" | "harassment" | "fraud" | "illegal" | "other";
  created_at: string;
  /** When a temporary stop ends. */
  until: string | null;
  /** The agent whose card was taken down with this decision; "" if it is gone. */
  card?: string;
  /** The person's one appeal against the stop. `at`: received, or decided. */
  appeal?: { open: boolean; at: string };
};

export type AuthSessionResponse = {
  authenticated: boolean;
  user?: AuthSessionUser;
  restriction?: AccountRestriction;
};

export type UpdateProfileRequest = {
  display_name: string | null;
};

export type StatusResponse = {
  service: string;
  version: string;
  storage_backend: string;
  database_configured: boolean;
  database_connected: boolean;
  /** The daily data-retention job (docs/28). */
  retention_mode: "off" | "dry_run" | "enforce";
  websocket_enabled: boolean;
  world_id_verify_enabled: boolean;
};

export type Agent = {
  id: string;
  aid: string;
  did: string;
  label: string;
  public_key?: string;
  encryption_key?: string;
  is_active: boolean;
  auto_reply: boolean;
  /** One-line profile text (≤160 chars); empty when not set. */
  bio?: string;
  /** The name the person goes by with this agent (docs/52); "" for none. */
  owner_name?: string;
  /** The public intro page /to/<aid> is on (docs/36); off by default. */
  share_enabled?: boolean;
  /** The rest of the public card (docs/50); only while it is shared. */
  card?: AgentCard | null;
  /** AI tools on the computer only write drafts (docs/47); on for new agents. */
  ai_draft_only?: boolean;
  unread_count: number;
  created_at: string;
  // Every DID the agent answers on (created-with and computer keys).
  dids?: string[];
  /** The devices that can read this agent's new messages (docs/38 stage 4). */
  devices?: AgentDevice[];
  /** The latest device list the agent's root key signed (docs/40 §4.2). */
  device_list?: DeviceListRef;
  /** The browser that runs automatic replies (docs/40 §17.6); absent: `did`. */
  auto_reply_device?: string;
};

/** A signed device list as the server returns it (docs/40 §4.2). */
export type DeviceListRef = {
  version: number;
  /** Compact JWS by the agent's root key; check it with @nexusinbox/core/device-list. */
  jws: string;
};

/** One device in an agent's recipient set (docs/38 stage 4). */
export type AgentDevice = {
  did: string;
  /** The device's X25519 key, as senders wrap for it (docs/40). */
  encryption_public_key?: string;
  /** "browser": the key the agent was created with; "computer": a connected computer. */
  kind: "browser" | "computer" | "other";
  /** The computer's name, e.g. "macOS". */
  label?: string | null;
  activated_at: string;
  last_used_at?: string | null;
  /** Revoking it takes the computer out of the recipient set. */
  credential_id?: string | null;
  /** The computer's MAC over its keys with the connect code's secret (docs/40 §13.5). */
  pairing_mac?: string;
};

export type AgentsResponse = {
  agents: Agent[];
};

export type CreateAgentRequest = {
  label: string;
  public_key: string;
  encryption_key: string;
};

export type CreateAgentResponse = {
  id: string;
  aid: string;
  did: string;
};

// Agent Credentials (non-interactive access)

export type AgentCredential = {
  credential_id: string;
  aid: string;
  label: string;
  status: "pending" | "active" | "revoked" | "compromised";
  allowed_scopes: string[];
  enrollment_secret?: string | null;
  /** `XXXXX-XXXXX`, only in the answer to a create with `pairing: true`. */
  pairing_code?: string;
  enrollment_expires_at?: string | null;
  created_at: string;
  activated_at?: string | null;
  last_used_at?: string | null;
  /**
   * ISO timestamp; populated when `status === 'revoked'`. Used to compute
   * the client-side purge grace countdown.
   */
  revoked_at?: string | null;
  /**
   * Where the private-key material for this credential lives. Comes
   * straight from the API (migration 0014). The UI renders a Mode
   * badge from this value; pre-migration credentials return
   * `"unknown"` and the settings page treats them as Standard.
   * See docs/21_message_visibility_ux_for_mcp_modes.md §7.
   */
  key_holder?: "web_keystore" | "signer_daemon" | "unknown";
  /** Cloud AIs may reach this computer through the relay (docs/33 §12). */
  cloud_access?: boolean;
  /** The computer's MCP URL under the relay's domain, once assigned. */
  cloud_url?: string | null;
  /** When the computer last said it is reachable through the relay. */
  cloud_serving_at?: string | null;
};

export type AgentCredentialsResponse = {
  credentials: AgentCredential[];
};

export type CreateAgentCredentialRequest = {
  agent_id: string;
  label: string;
  scopes?: string[];
  /** Issue a 10-minute pairing code instead of an enrollment secret (docs/31). */
  pairing?: boolean;
};

/** One of an agent's devices that can read its messages (docs/38). */
export type DeviceKey = { did: string; encryption_public_key: string };

/** A message's content key wrapped for one device (docs/38). */
export type KeyWrap = { did: string; key: string };

export type RecipientResolutionResponse = {
  input: string;
  aid: string;
  did: string;
  label: string | null;
  signing_public_key: string;
  encryption_public_key: string;
  /** Every device of the agent that can read, newest first (docs/38). */
  devices?: DeviceKey[];
  /** The latest list of devices the agent's root signed (docs/40 §4.2). */
  device_list?: DeviceListRef | null;
  /**
   * Aggregate mode over the recipient agent's active credentials.
   * Optional because older API builds don't return it — absence
   * should be treated as `"unknown"` in the UI (i.e. show no hint).
   * See docs/21_message_visibility_ux_for_mcp_modes.md §4.4.
   */
  key_holder?: "web_keystore" | "signer_daemon" | "unknown";
};

// Agent Auth Token (non-interactive access)

export type AgentAuthTokenResponse = {
  access_token: string;
  refresh_token: string;
  token_type: "Bearer" | "DPoP";
  expires_in: number;
  scope: string;
};

export type AgentAuthRefreshRequest = {
  refresh_token: string;
};

export type UpdateAgentRequest = {
  label?: string;
  auto_reply?: boolean;
  /** Trimmed by the server; at most 160 characters. */
  bio?: string;
  /** Shown in conversations and on the card; "" takes it away. */
  owner_name?: string;
  share_enabled?: boolean;
  /** Replaces the card; only together with `share_enabled: true`. */
  card?: AgentCard;
  /** `false` needs a recent World ID sign-in. */
  ai_draft_only?: boolean;
};

export type UpdateAgentResponse = {
  id: string;
  label: string;
  auto_reply: boolean;
  bio?: string;
  owner_name?: string;
  share_enabled?: boolean;
  card?: AgentCard | null;
  ai_draft_only?: boolean;
};

/** GET /public/agents/{aid} (no session): only agents shared by their owner. */
export type PublicAgent = {
  aid: string;
  label: string;
  bio: string;
  owner_name: string;
  card: AgentCard | null;
  /** 0–5, the same colour the app gives this agent's DID (not published). */
  avatar_color?: number;
};

export type AutoReplyDecision =
  | "queue_for_human"
  | "auto_accept"
  | "auto_decline"
  | "auto_accept_if_free"
  | "delegate_to_llm";

export type MessageIndexEntry = {
  id: string;
  sender_did: string;
  sender_label: string | null;
  recipient_did: string;
  recipient_label: string | null;
  thread_id: string | null;
  subject_encrypted: string;
  status: MessageStatus;
  priority: MessagePriority;
  ai_category: string | null;
  created_at: string;
  trust_score: number;
  folder: MessageFolder;
  starred: boolean;
  // Phase 4.4b: cached auto-reply evaluator output. Absent when the
  // evaluator has not run for this row (pre-4.4b, or server gate off).
  // See docs/25b for decision/reason codes.
  auto_reply_decision?: AutoReplyDecision;
  auto_reply_reason?: string;
  // Phase 4.4c: set by the executor after it has dispatched the
  // auto-reply for this recipient-side row. See docs/25c §3.2.
  auto_reply_sent_at?: string;
  // The automatic reply, when one went out. Rows handled without one
  // (not a request, a policy override, …) are marked sent without it.
  auto_reply_message_id?: string;
  // docs/29 §2.5: set when an executor claimed the row before sending.
  // Without auto_reply_sent_at, the send was attempted but not confirmed.
  auto_reply_claimed_at?: string;
};

export type MarkAutoReplySentRequest = {
  reply_message_id?: string;
};

export type MarkAutoReplySentResponse = {
  id: string;
  auto_reply_sent_at: string;
};

export type UpdateMessageFlagsRequest = {
  folder?: MessageFolder;
  starred?: boolean;
};

export type UpdateMessageFlagsResponse = {
  id: string;
  folder: MessageFolder;
  starred: boolean;
};

export type MessageListResponse = {
  messages: MessageIndexEntry[];
  total: number;
  page: number;
  per_page: number;
};

export type MessageContentResponse = {
  encrypted_content: string;
  encrypted_key: string;
  nonce: string;
  // Added so the compose page can prefill a reply's recipient + subject
  // and so replies can continue the existing thread. Optional for
  // forward-compat with older API builds.
  sender_did?: string;
  recipient_did?: string;
  subject_encrypted?: string;
  thread_id?: string | null;
  // MIME type of the decrypted body. Used by the inbox UI to decide
  // whether to parse the body as an A2A protocol payload (docs/24)
  // or render it as plain text/markdown. Optional for forward-compat
  // with older API builds and legacy stored messages.
  content_type?: string | null;
  // The content key wrapped for the sender's own encryption key, when the
  // sender kept one, so the sender can read what they sent (docs/35 §5).
  sender_encrypted_key?: string | null;
  // The content key for each recipient device / each sender device (docs/38).
  encrypted_keys?: KeyWrap[];
  sender_encrypted_keys?: KeyWrap[];
  // Envelope signature v2, the attachments it covers and the sender's
  // device list when it was sent (docs/40 §14.6). Absent on older messages.
  signature_v2?: { signature: string; sent_at: string; sender_aid: string; recipient_aid: string } | null;
  attachments?: { id: string; metadata_encrypted: string; metadata_nonce: string }[];
  sender_device_list?: { version: number; jws: string } | null;
};

// --- Attachment upload types (docs/17_attachment_upload_r2_spec.md) -------

export type CreateAttachmentIntentRequest = {
  sender_did?: string;
  draft_id?: string;
  ciphertext_size_bytes: number;
};

export type CreateAttachmentIntentResponse = {
  attachment_id: string;
  upload_url: string;
  upload_method: string;
  upload_expires_at: string;
  required_headers: Record<string, string>;
  max_ciphertext_size_bytes: number;
};

export type CompleteAttachmentResponse = {
  attachment_id: string;
  status: string;
};

export type MessageAttachmentSummary = {
  attachment_id: string;
  metadata_encrypted: string;
  metadata_nonce: string;
  ciphertext_size_bytes: number;
};

export type ListMessageAttachmentsResponse = {
  attachments: MessageAttachmentSummary[];
};

export type AttachmentDownloadUrlResponse = {
  download_url: string;
  expires_at: string;
};

/**
 * Plaintext shape of the per-attachment metadata blob that gets encrypted
 * with the message's content key before being sent as `metadata_encrypted`.
 * The server never sees this — it only sees the ciphertext.
 */
export type AttachmentMetadataPlain = {
  filename: string;
  mime: string;
  plaintext_size_bytes: number;
  cipher_algorithm: "aes-gcm-256";
  cipher_nonce: string;
  attachment_key_wraps: Array<{
    recipient_did: string;
    wrapped_key: string;
  }>;
  sha256_plaintext: string;
};

/**
 * Payload shape the compose page passes to `seedMessage` for each attachment.
 * `attachment_id` comes from the intents endpoint; `metadata_encrypted` is
 * the client-encrypted AttachmentMetadataPlain.
 */
export type OutboundAttachmentRef = {
  attachment_id: string;
  metadata_encrypted: string;
  metadata_nonce: string;
};

export type MessageListQuery = {
  agentDid: string;
  status?: "unread" | "read" | "all";
  priority?: MessagePriority;
  folder?: MessageFolderQuery;
  threadId?: string;
  page?: number;
  perPage?: number;
};

export type BlockLevel = "l1_did" | "l2_identity" | "l3_stealth";

export type BlockEntry = {
  id: string;
  level: BlockLevel;
  target_did: string | null;
  created_at: string;
};

export type BlocksResponse = {
  blocks: BlockEntry[];
};

export type CreateBlockRequest = {
  level: BlockLevel;
  target_did?: string;
  target_world_id?: string;
};

export type CreateBlockResponse = {
  id: string;
};

/**
 * Body for `POST /blocks/from-message/:message_id`. The server
 * derives the target identifier (sender_did for L1, world_id_hash
 * for L2/L3) from the message's owner-scoped row so the UI never
 * needs to handle a World ID nullifier hash by hand.
 */
export type BlockFromMessageRequest = {
  level: BlockLevel;
};

/**
 * Response shape for the "Block sender" flow. Includes the resolved
 * target so the client can surface "Blocked did:key:…" / "Blocked
 * this sender's World ID" in the confirmation toast without a
 * second round-trip.
 */
export type BlockFromMessageResponse = {
  id: string;
  level: BlockLevel;
  target_did: string | null;
};

// A contact as the API returns it (docs/28 P3-8): the DID and the fields
// sealed on the person's device.
export type ContactRecord = {
  id: string;
  did: string;
  sealed: string;
  created_at: string;
  updated_at: string;
};

export type ContactRecordsResponse = {
  contacts: ContactRecord[];
};

// A contact as the app uses it, opened on this device.
export type ContactEntry = {
  id: string;
  did: string;
  person_name: string;
  agent_label: string | null;
  note: string | null;
  /** Sealed with the fields: the contact's agent and its list's root (docs/40 §12.4). */
  aid?: string | null;
  root?: string | null;
  /** Checked with the confirmation number (docs/40 §16.2). */
  verified?: { root: string; at: string } | null;
  distrusted_root?: string | null;
  /** false when this device cannot open the sealed fields */
  readable: boolean;
  created_at: string;
  updated_at: string;
};

export type ContactsResponse = {
  contacts: ContactEntry[];
  /** "locked": this device holds no agent key that opens the contacts key */
  keyState: "ready" | "locked";
  /** a locked device that could start a new contacts key after a reset */
  canReset: boolean;
};

// What the app hands to the create/update mutations; they seal it.
export type CreateContactRequest = {
  did: string;
  person_name: string;
  agent_label: string | null;
  note: string | null;
};

export type CreateContactResponse = {
  id: string;
};

export type UpdateContactRequest = {
  person_name: string;
  agent_label: string | null;
  note: string | null;
};

export type ContactKeyWrap = {
  agent_id: string;
  agent_did: string;
  wrapped_key: string;
};

export type ContactKeysResponse = {
  wraps: ContactKeyWrap[];
};

export type AddContactKeysRequest = {
  wraps: Array<{ agent_id: string; wrapped_key: string }>;
  initial?: boolean;
};

// Audit log

export type AuditLogEntry = {
  id: string;
  credential_id: string | null;
  aid: string | null;
  event: string;
  detail: Record<string, unknown>;
  created_at: string;
};

export type AuditLogResponse = {
  events: AuditLogEntry[];
  total: number;
};

export type AuditLogQuery = {
  credential_id?: string;
  /**
   * Filter by agent identifier (`aid:ai:...`). Used by per-agent
   * visibility panels (e.g. auto-reply decision history) so the
   * client doesn't need to over-fetch and filter by aid in JS.
   * Server caps the value length at 128 chars and only does an
   * equality match — no wildcards.
   */
  aid?: string;
  event?: string;
  /**
   * Prefix match on the `event` column — useful for grouping a
   * family of events (e.g. `attachment_*`) into one view.
   * Server silently ignores non-alphanumeric/underscore input to
   * defang LIKE wildcard injection.
   */
  event_prefix?: string;
  limit?: number;
  offset?: number;
};

export type EmergencyShutdownResponse = {
  agent_id: string;
  aid: string;
  credentials_revoked: number;
  tokens_revoked: number;
  /** AI apps (OAuth grants) disconnected; absent from older API versions. */
  ai_apps_disconnected?: number;
};

// --- Auto-reply policy (Phase 4.4a, docs/25) ------------------------------

export type AutoReplyAction =
  | "queue_for_human"
  | "auto_accept"
  | "auto_decline"
  | "auto_accept_if_free" // Phase 4.4d (Calendar), UI may disable until landing
  | "delegate_to_llm";    // Phase 4.4e (LLM), UI may disable until landing

export type AutoReplyPriorityValue = "high" | "normal" | "low" | "background";

export type AutoReplyConditions = {
  min_trust_score?: number;      // 0.0 - 1.0
  require_contact?: boolean;
  priority_at_most?: AutoReplyPriorityValue;
  sender_in_allowlist?: string[];
};

export type AutoReplyProtocolAction = {
  action: AutoReplyAction;
  conditions?: AutoReplyConditions;
  note_template?: string;
};

export type AutoReplyPolicy = {
  v: 1;
  default_action: AutoReplyAction;
  /** Checked by the server too, since it cannot see which protocol a message uses. */
  default_conditions?: AutoReplyConditions;
  protocols?: {
    schedule_negotiation?: {
      propose?: AutoReplyProtocolAction;
    };
    task_delegation?: {
      delegate?: AutoReplyProtocolAction;
    };
  };
};

export type AutoReplyPolicyResponse = {
  agent_id: string;
  schema_version: 1;
  /**
   * 0 when no row exists yet. Clients should echo back in subsequent
   * PUT requests (via `If-Match` header or body `revision` field) so
   * the server can detect concurrent edits.
   */
  revision: number;
  /** Empty object when no row exists yet. */
  policy: AutoReplyPolicy | Record<string, never>;
  updated_at: string | null;
};

export type PutAutoReplyPolicyRequest = {
  policy: AutoReplyPolicy;
  /**
   * Optional revision. The server prefers the `If-Match` header but
   * accepts this body field as a fallback for proxies / CDNs that
   * strip conditional-request headers.
   */
  revision?: number;
};

// docs/33 §9: drafts that a cloud AI wrote. The server cannot read them.
export type AgentDraft = {
  id: string;
  aid: string;
  sender_did: string;
  sender_label: string | null;
  recipient_did: string;
  recipient_label: string | null;
  thread_id: string | null;
  in_reply_to: string | null;
  subject_encrypted: string;
  encrypted_content: string;
  content_type: string | null;
  via: string | null;
  /** Signed with v2 and its wraps by the computer: approving only sends it (docs/40 §14.4). */
  signed_v2?: boolean;
  /** The draft's content key for each device on the agent's list (docs/40 §16.3). */
  sender_encrypted_keys?: KeyWrap[];
  created_at: string;
  expires_at: string;
};

export type AgentDraftsResponse = {
  drafts: AgentDraft[];
};

// docs/33 §10: OAuth for cloud AIs.
export type OAuthAuthorizeInfo = {
  client_name: string;
  client_id: string;
  client_kind: "registered" | "metadata_document";
  redirect_host: string;
  agent_label: string;
  device_label: string | null;
  aid: string;
  scope: string[];
  /** What the app may do now, if it is connected: this replaces it. */
  current_scope?: string[] | null;
};

export type OAuthGrant = {
  id: string;
  aid: string;
  /** The MCP URL of the computer the app was let in through. */
  resource: string;
  agent_label: string;
  client_name: string;
  scope: string[];
  created_at: string;
  last_used_at: string;
  /** The computer behind `resource`; null when none is known. */
  credential_id?: string | null;
  /** The connection ends then unless the app uses it again (docs/57 P0-3). */
  renew_by?: string;
};

/** A connection that ended without the person asking for it (docs/57 P0-3). */
export type EndedOAuthGrant = {
  id: string;
  aid: string;
  agent_label: string;
  client_name: string;
  reason: "idle" | "app" | "reuse" | "computer" | "unknown";
  ended_at: string;
};

export type OAuthGrantsResponse = {
  grants: OAuthGrant[];
  /** Missing from an API before docs/57 step 3. */
  ended?: EndedOAuthGrant[];
};

/** A key the new browser made for one agent (docs/40 §17.4). */
export type BrowserPairingKey = {
  aid: string;
  did: string;
  signing_public_key: string;
  encryption_public_key: string;
  /** HMAC under the secret after `#` in the link. */
  mac: string;
};

/** A pairing for a second browser, as both browsers see it. */
export type BrowserPairing = {
  id: string;
  aids: string[];
  label: string | null;
  claimed: BrowserPairingKey[] | null;
  root_macs: Array<{ aid: string; mac: string }> | null;
  expires_at: string;
};

/** GET /reports: what the report dialog needs before it opens (docs/51 §3). */
export type ReportStatus = {
  remaining: number;
  reported_card_aids: string[];
};

/** POST /reports/card: the note is sealed, the card is what the server has. */
export type ReportCardRequest = {
  aid: string;
  reason: string;
  sealed: string;
  block: boolean;
};
