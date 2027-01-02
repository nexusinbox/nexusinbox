"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { disconnectCalendar } from "../calendar/gcalAuth";
import { loadAddressBook, resetContactsKey, sealForSave } from "../contacts/address-book";
import { loadPin } from "../agents/peer-pins";
import { disconnectLLM } from "../llm/llmAuth";
import { defaultApiClient, type SendSigning } from "./client";
import { sendAppeal, sendCardReport } from "../reports/send-report";
import {
  AuditLogQuery,
  KeyWrap,
  AuthVerifyRequest,
  BlockFromMessageRequest,
  CreateAgentCredentialRequest,
  CreateAgentRequest,
  CreateBlockRequest,
  ContactsResponse,
  CreateContactRequest,
  MessageListQuery,
  MessageListResponse,
  OutboundAttachmentRef,
  PutAutoReplyPolicyRequest,
  UpdateAgentRequest,
  UpdateContactRequest,
  UpdateProfileRequest,
} from "./types";

export const queryKeys = {
  agentCredentials: () => ["agent-credentials"] as const,
  agents: () => ["agents"] as const,
  messages: (query: MessageListQuery) => ["messages", query] as const,
  messageContent: (id: string | null) => ["message-content", id] as const,
  messageAttachments: (id: string | null) => ["message-attachments", id] as const,
  blocks: () => ["blocks"] as const,
  contacts: () => ["contacts"] as const,
  reports: () => ["reports"] as const,
  authSession: () => ["auth", "session"] as const,
  status: () => ["status"] as const,
  auditLog: (query?: AuditLogQuery) => ["audit-log", query] as const,
  autoReplyPolicy: (agentId: string | null) =>
    ["auto-reply-policy", agentId] as const,
  oauthGrants: () => ["oauth-grants"] as const,
  agentDrafts: () => ["agent-drafts"] as const,
};

export function useStatusQuery() {
  return useQuery({
    queryKey: queryKeys.status(),
    queryFn: () => defaultApiClient.getStatus(),
    staleTime: 30_000,
    retry: 1,
  });
}

export function useAuthSessionQuery() {
  return useQuery({
    queryKey: queryKeys.authSession(),
    queryFn: () => defaultApiClient.getAuthSession(),
    staleTime: 15_000,
    retry: 0,
  });
}

export function useUpdateProfileMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: UpdateProfileRequest) => defaultApiClient.updateAuthProfile(payload),
    onSuccess: (data) => {
      queryClient.setQueryData(queryKeys.authSession(), data);
    },
  });
}

export function useBlocksQuery() {
  return useQuery({
    queryKey: queryKeys.blocks(),
    queryFn: () => defaultApiClient.listBlocks(),
    staleTime: 30_000,
    retry: 1,
  });
}

export function useCreateBlockMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: CreateBlockRequest) => defaultApiClient.createBlock(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.blocks() });
    },
  });
}

/**
 * Register a block against the sender of a specific received message.
 * The UI passes `message_id` + policy level; server resolves the
 * target identifier (sender_did for L1, world_id_hash for L2/L3).
 * Refreshes the blocks list on success so the /settings/blocks
 * panel reflects the new row without a manual refetch.
 */
export function useBlockFromMessageMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      messageId,
      payload,
    }: {
      messageId: string;
      payload: BlockFromMessageRequest;
    }) => defaultApiClient.blockFromMessage(messageId, payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.blocks() });
    },
  });
}

export function useDeleteBlockMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => defaultApiClient.deleteBlock(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.blocks() });
    },
  });
}

// Contacts are opened and sealed on this device (docs/28 P3-8).
export function useContactsQuery() {
  return useQuery({
    queryKey: queryKeys.contacts(),
    queryFn: () => loadAddressBook(defaultApiClient),
    staleTime: 30_000,
    retry: 1,
  });
}

// The contact's agent and the root this browser remembers for it, sealed
// with the contact so the person's other browsers know it (docs/40 §12.4).
async function rootFieldsFor(did: string): Promise<{ aid?: string; root?: string }> {
  try {
    const served = await defaultApiClient.resolveRecipient(did);
    const pin = loadPin(served.aid);
    return pin ? { aid: served.aid, root: pin.root } : {};
  } catch {
    return {};
  }
}

export function useCreateContactMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: CreateContactRequest) => {
      const { did, ...fields } = payload;
      const sealed = await sealForSave(defaultApiClient, did, { ...fields, ...(await rootFieldsFor(did)) });
      return defaultApiClient.createContact({ did, sealed });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.contacts() });
    },
  });
}

export function useUpdateContactMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: { id: string; did: string; body: UpdateContactRequest }) => {
      // Keep the root already sealed in the contact.
      const existing = queryClient
        .getQueryData<ContactsResponse>(queryKeys.contacts())
        ?.contacts.find((c) => c.id === payload.id);
      const rootFields =
        existing?.aid && existing.root
          ? {
              aid: existing.aid,
              root: existing.root,
              verified: existing.verified ?? null,
              distrusted_root: existing.distrusted_root ?? null,
            }
          : {
              // Filled in now, but what the person already said about a
              // root stays (docs/40 §16.2).
              ...(await rootFieldsFor(payload.did)),
              verified: existing?.verified ?? null,
              distrusted_root: existing?.distrusted_root ?? null,
            };
      const sealed = await sealForSave(defaultApiClient, payload.did, { ...payload.body, ...rootFields });
      return defaultApiClient.updateContact(payload.id, { sealed });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.contacts() });
    },
  });
}

export function useResetContactsKeyMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => resetContactsKey(defaultApiClient),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.contacts() });
    },
  });
}

export function useDeleteContactMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => defaultApiClient.deleteContact(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.contacts() });
    },
  });
}

export function useAgentsQuery() {
  return useQuery({
    queryKey: queryKeys.agents(),
    queryFn: () => defaultApiClient.listAgents(),
    staleTime: 30_000,
    retry: 1,
  });
}

export function useMessagesQuery(
  query: MessageListQuery,
  options?: { refetchInterval?: (data: MessageListResponse | undefined) => number | false; enabled?: boolean },
) {
  return useQuery<MessageListResponse>({
    queryKey: queryKeys.messages(query),
    queryFn: () => defaultApiClient.listMessages(query),
    staleTime: 30_000,
    retry: 1,
    enabled: options?.enabled,
    refetchInterval: options?.refetchInterval && ((q) => options.refetchInterval!(q.state.data)),
  });
}

export function useCreateAgentMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: CreateAgentRequest) => defaultApiClient.createAgent(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.agents() });
    },
  });
}

export function useUpdateAgentMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: { id: string; body: UpdateAgentRequest }) =>
      defaultApiClient.updateAgent(payload.id, payload.body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.agents() });
    },
  });
}

export function useAgentCredentialsQuery(options?: { refetchInterval?: number }) {
  return useQuery({
    queryKey: queryKeys.agentCredentials(),
    queryFn: () => defaultApiClient.listAgentCredentials(),
    staleTime: 30_000,
    retry: 1,
    refetchInterval: options?.refetchInterval,
  });
}

export function useCreateAgentCredentialMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: CreateAgentCredentialRequest) =>
      defaultApiClient.createAgentCredential(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.agentCredentials() });
    },
  });
}

export function useRevokeAgentCredentialMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => defaultApiClient.revokeAgentCredential(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.agentCredentials() });
    },
  });
}

export function usePurgeAgentCredentialMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => defaultApiClient.purgeAgentCredential(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.agentCredentials() });
    },
  });
}

export function useDeleteAgentMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => defaultApiClient.deleteAgent(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.agents() });
      queryClient.invalidateQueries({ queryKey: ["messages"] });
    },
  });
}

export function useEmergencyShutdownMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (agentId: string) => defaultApiClient.emergencyShutdown(agentId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.agentCredentials() });
      queryClient.invalidateQueries({ queryKey: queryKeys.agents() });
      queryClient.invalidateQueries({ queryKey: queryKeys.auditLog() });
    },
  });
}

export function useAutoReplyPolicyQuery(agentId: string | null) {
  return useQuery({
    queryKey: queryKeys.autoReplyPolicy(agentId),
    queryFn: () => {
      if (!agentId) {
        throw new Error("agentId is required");
      }
      return defaultApiClient.getAutoReplyPolicy(agentId);
    },
    enabled: Boolean(agentId),
    staleTime: 5_000,
  });
}

export function useUpdateAutoReplyPolicyMutation(agentId: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: PutAutoReplyPolicyRequest) => {
      if (!agentId) {
        throw new Error("agentId is required");
      }
      return defaultApiClient.putAutoReplyPolicy(agentId, payload);
    },
    onSuccess: (data) => {
      if (agentId) {
        // Write through so the next read doesn't round-trip, but
        // still invalidate in case another tab beat us to it.
        queryClient.setQueryData(queryKeys.autoReplyPolicy(agentId), data);
        queryClient.invalidateQueries({ queryKey: queryKeys.auditLog() });
      }
    },
  });
}

export function useDeleteAutoReplyPolicyMutation(agentId: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => {
      if (!agentId) {
        throw new Error("agentId is required");
      }
      return defaultApiClient.deleteAutoReplyPolicy(agentId);
    },
    onSuccess: () => {
      if (agentId) {
        queryClient.invalidateQueries({
          queryKey: queryKeys.autoReplyPolicy(agentId),
        });
        queryClient.invalidateQueries({ queryKey: queryKeys.auditLog() });
      }
    },
  });
}

export function useSendMessageMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: {
      senderDid: string;
      recipientDid: string;
      subjectEncrypted: string;
      encryptedContent: string;
      encryptedKey: string;
      nonce: string;
      signing: SendSigning;
      threadId?: string | null;
      attachments?: OutboundAttachmentRef[];
      /**
       * MIME of the decrypted body. Set to the A2A MIME
       * (`application/vnd.nexusinbox.a2a+json; v=1`) when sending
       * a protocol message so the recipient's client can dispatch
       * on it. Defaults to `text/plain` in the API client when
       * omitted, preserving pre-A2A behaviour.
       */
      contentType?: string;
      /** The content key wrapped for the sender (docs/35 §5). */
      senderEncryptedKey?: string;
      /** The content key for each recipient device / own device (docs/38). */
      encryptedKeys?: KeyWrap[];
      senderEncryptedKeys?: KeyWrap[];
    }) => defaultApiClient.seedMessage(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["messages"] });
    },
  });
}

export function useUpdateMessageStatusMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: { id: string; status: "read" | "archived" }) =>
      defaultApiClient.updateMessageStatus(payload.id, payload.status),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["messages"] });
      queryClient.invalidateQueries({ queryKey: ["message-content"] });
    },
  });
}

export function useUpdateMessageFlagsMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: {
      id: string;
      folder?: string;
      starred?: boolean;
    }) =>
      defaultApiClient.updateMessageFlags(payload.id, {
        folder: payload.folder,
        starred: payload.starred,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["messages"] });
    },
  });
}

export function useAuthVerifyMutation() {
  return useMutation({
    mutationFn: (payload: AuthVerifyRequest) => defaultApiClient.verifyAuth(payload),
  });
}

export function useAuthLogoutMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => defaultApiClient.logoutAuth(),
    onSuccess: async () => {
      await queryClient.clear();
    },
    onSettled: async () => {
      // Session-scoped secrets die with the session, even when the
      // server call failed (the button navigates to /login regardless).
      // All are re-obtainable: re-enter the LLM key,
      // reconnect Google Calendar (its token lives about an hour anyway;
      // revoked here so a shared machine keeps no calendar access). The
      // E2E private keys in IndexedDB are deliberately left alone — this
      // browser may hold the only copy.
      await disconnectLLM();
      await disconnectCalendar().catch(() => {});
    },
  });
}

export function useAcknowledgeWarningMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => defaultApiClient.acknowledgeWarning(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.authSession() }),
  });
}

/** Asked anew each time the report dialog opens. */
export function useReportStatusQuery() {
  return useQuery({
    queryKey: queryKeys.reports(),
    queryFn: () => defaultApiClient.getReportStatus(),
    staleTime: 0,
    gcTime: 0,
  });
}

export function useReportCardMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: sendCardReport,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.blocks() }),
  });
}

export function useAppealMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: sendAppeal,
    // Also after a refusal: another tab may have sent one.
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.authSession() }),
  });
}

export function useDeleteAccountMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => defaultApiClient.deleteAccount(),
    onSuccess: async () => {
      // Same clean-up as logout: the session is gone with the account.
      await queryClient.clear();
      await disconnectLLM();
      await disconnectCalendar().catch(() => {});
    },
  });
}

export function useMessageContentQuery(id: string | null) {
  return useQuery({
    queryKey: queryKeys.messageContent(id),
    queryFn: () => {
      if (!id) {
        throw new Error("message id is required");
      }
      return defaultApiClient.getMessageContent(id);
    },
    enabled: Boolean(id),
    staleTime: 30_000,
    retry: 1,
  });
}

export function useMessageAttachmentsQuery(id: string | null) {
  return useQuery({
    queryKey: queryKeys.messageAttachments(id),
    queryFn: () => {
      if (!id) {
        throw new Error("message id is required");
      }
      return defaultApiClient.listMessageAttachments(id);
    },
    enabled: Boolean(id),
    staleTime: 60_000,
    retry: 1,
  });
}

export function useAuditLogQuery(query?: AuditLogQuery, options?: { refetchInterval?: number }) {
  return useQuery({
    queryKey: queryKeys.auditLog(query),
    queryFn: () => defaultApiClient.listAuditLog(query),
    staleTime: 15_000,
    retry: 1,
    refetchInterval: options?.refetchInterval,
  });
}

// docs/33 §9: drafts a cloud AI made, waiting for the person.
export function useAgentDraftsQuery() {
  return useQuery({
    queryKey: queryKeys.agentDrafts(),
    queryFn: () => defaultApiClient.listAgentDrafts(),
    staleTime: 10_000,
    refetchInterval: 30_000,
    retry: 1,
  });
}


export function useSendAgentDraftMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      ...wraps
    }: {
      id: string;
      senderEncryptedKey?: string;
      encryptedKeys?: KeyWrap[];
      senderEncryptedKeys?: KeyWrap[];
    }) => defaultApiClient.sendAgentDraft(id, wraps),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.agentDrafts() });
      queryClient.invalidateQueries({ queryKey: ["messages"] });
    },
  });
}

export function useDeleteAgentDraftMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => defaultApiClient.deleteAgentDraft(id),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.agentDrafts() });
    },
  });
}

// docs/33 §10: AI apps connected to the person's agents.
export function useOAuthGrantsQuery(options?: { refetchInterval?: number }) {
  return useQuery({
    queryKey: queryKeys.oauthGrants(),
    queryFn: () => defaultApiClient.listOAuthGrants(),
    staleTime: 30_000,
    // Connecting happens in the AI's own app: look again on coming back.
    refetchOnWindowFocus: true,
    retry: 1,
    refetchInterval: options?.refetchInterval,
  });
}

// docs/33 §12: let cloud AIs reach a computer through the relay, or stop it
// (which also disconnects the AI apps let in through it).
export function useSetCloudAccessMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ credentialId, enabled }: { credentialId: string; enabled: boolean }) =>
      defaultApiClient.setCloudAccess(credentialId, enabled),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.agentCredentials() });
      queryClient.invalidateQueries({ queryKey: queryKeys.oauthGrants() });
    },
  });
}

export function useDismissOAuthNoticeMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => defaultApiClient.dismissOAuthNotice(id),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.oauthGrants() });
    },
  });
}

export function useDeleteOAuthGrantMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => defaultApiClient.deleteOAuthGrant(id),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.oauthGrants() });
    },
  });
}
