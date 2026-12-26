// The one line a request or an answer gets in the conversation list
// (docs/49): what it is, from its structured part. Details (the title, the
// time) only when the sender checked out; otherwise just that something
// about scheduling or a task arrived. Never called a calendar entry.

type Protocol = { type: string; action: string; payload: unknown };

export type PreviewLabel = {
  /** i18n key under `preview.`. */
  key: string;
  title?: string;
  /** A start time, formatted where it is shown. */
  time?: string;
};

export function previewLabel(protocol: Protocol | null | undefined, verified: boolean): PreviewLabel | null {
  if (!protocol) return null;
  const kind =
    protocol.type === "schedule_negotiation" ? "schedule" : protocol.type === "task_delegation" ? "task" : null;
  if (!kind) return null;
  if (!verified) return { key: `${kind}Unverified` };
  const payload = (protocol.payload ?? {}) as { title?: unknown; selected_candidate?: { start?: unknown } };
  switch (`${kind}.${protocol.action}`) {
    case "schedule.propose":
      return { key: "schedulePropose" };
    case "schedule.accept": {
      const start = payload.selected_candidate?.start;
      return typeof start === "string" && !Number.isNaN(Date.parse(start))
        ? { key: "scheduleAcceptAt", time: start }
        : { key: "scheduleAccept" };
    }
    case "schedule.decline":
      return { key: "scheduleDecline" };
    case "schedule.counter":
      return { key: "scheduleCounter" };
    case "task.delegate":
      return typeof payload.title === "string" && payload.title.trim()
        ? { key: "taskDelegateTitled", title: payload.title.trim() }
        : { key: "taskDelegate" };
    case "task.accept":
      return { key: "taskAccept" };
    case "task.decline":
      return { key: "taskDecline" };
    case "task.complete":
      return { key: "taskComplete" };
    default:
      return { key: `${kind}Unverified` };
  }
}
