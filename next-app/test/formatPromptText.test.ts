import { describe, it, expect } from "vitest";
import { formatPromptText } from "../lib/formatPromptText";

describe("formatPromptText", () => {
  it("formats task notifications", () => {
    const raw = "<task-notification><task-id>abc</task-id><status>completed</status><summary>Background command finished</summary></task-notification>";
    expect(formatPromptText(raw)).toBe("Background task completed — Background command finished");
  });
  it("handles missing summary", () => {
    expect(formatPromptText("<task-notification><status>failed</status></task-notification>")).toBe("Background task failed");
  });
  it("formats agent messages without tags", () => {
    expect(formatPromptText("<agent-message>hello <b>there</b></agent-message>")).toBe("Agent message — hello there");
  });
  it("leaves normal text alone", () => {
    expect(formatPromptText("fix the bug <T>")).toBe("fix the bug <T>");
    expect(formatPromptText(undefined)).toBe("");
  });
});
