import { describe, expect, it } from "vitest";
import { previewLabel } from "./preview-label";

const start = "2027-01-08T10:00:00+09:00";
const accept = {
  type: "schedule_negotiation",
  action: "accept",
  payload: { selected_candidate: { start, end: "2027-01-08T10:30:00+09:00" } },
};

describe("previewLabel", () => {
  it("names what a verified request or answer is", () => {
    expect(previewLabel(accept, true)).toEqual({ key: "scheduleAcceptAt", time: start });
    expect(previewLabel({ ...accept, action: "propose", payload: {} }, true)).toEqual({ key: "schedulePropose" });
    expect(previewLabel({ type: "task_delegation", action: "delegate", payload: { title: " 資料 " } }, true)).toEqual({
      key: "taskDelegateTitled",
      title: "資料",
    });
  });

  it("gives no time or title of one that did not check out", () => {
    expect(previewLabel(accept, false)).toEqual({ key: "scheduleUnverified" });
    expect(previewLabel({ type: "task_delegation", action: "delegate", payload: { title: "振込" } }, false)).toEqual({
      key: "taskUnverified",
    });
  });

  it("does not break on a bad time, and leaves other messages to their text", () => {
    expect(previewLabel({ ...accept, payload: { selected_candidate: { start: "?" } } }, true)).toEqual({
      key: "scheduleAccept",
    });
    expect(previewLabel({ ...accept, payload: null }, true)).toEqual({ key: "scheduleAccept" });
    expect(previewLabel(null, true)).toBeNull();
  });
});
