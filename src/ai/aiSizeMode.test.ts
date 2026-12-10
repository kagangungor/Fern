// @ts-expect-error -- bun:test is provided by the Bun test runner without @types/bun installed
import { describe, expect, test } from "bun:test";
import { resolveAiSizeMode } from "./useAiChat";

describe("resolveAiSizeMode", () => {
  test("returns compact when setup is open regardless of messages or images", () => {
    expect(resolveAiSizeMode({ setupOpen: true, messageCount: 5, imageCount: 2 })).toBe("compact");
    expect(resolveAiSizeMode({ setupOpen: true, messageCount: 0, imageCount: 0 })).toBe("compact");
  });

  test("returns chat when setup is closed and messages exist", () => {
    expect(resolveAiSizeMode({ setupOpen: false, messageCount: 1, imageCount: 0 })).toBe("chat");
    expect(resolveAiSizeMode({ setupOpen: false, messageCount: 4, imageCount: 2 })).toBe("chat");
  });

  test("returns tall when setup is closed, no messages exist, and images are attached", () => {
    expect(resolveAiSizeMode({ setupOpen: false, messageCount: 0, imageCount: 1 })).toBe("tall");
  });

  test("returns compact when setup is closed and neither messages nor images exist", () => {
    expect(resolveAiSizeMode({ setupOpen: false, messageCount: 0, imageCount: 0 })).toBe("compact");
  });
});
