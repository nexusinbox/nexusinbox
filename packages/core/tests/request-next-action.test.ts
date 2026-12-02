import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { requestNextAction, type RequestState, type Actor } from "../src/request-state";

const cases = JSON.parse(readFileSync(new URL("../../../tests/vectors/request_next_action.json", import.meta.url), "utf8")) as Array<{
  state: RequestState; next: Actor; action: string;
}>;

describe("request navigation shared with the gateway", () => {
  for (const c of cases) {
    it(`${c.state}/${c.next} -> ${c.action}`, () => {
      expect(requestNextAction(c.state, c.next)).toBe(c.action);
    });
  }
});
