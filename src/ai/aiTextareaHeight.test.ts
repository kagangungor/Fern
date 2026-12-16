// @ts-expect-error -- bun:test is provided by the Bun test runner without @types/bun installed
import { describe, expect, test } from "bun:test";
import { AI_TEXTAREA_MAX_HEIGHT, resolveTextareaHeight } from "../components/NotchAiChat";

describe("resolveTextareaHeight", () => {
  test("returns empty string when prompt is empty even if scrollHeight is inflated by wrapped placeholder", () => {
    expect(resolveTextareaHeight("", 96)).toBe("");
    expect(resolveTextareaHeight("", 76)).toBe("");
    expect(resolveTextareaHeight("", 26)).toBe("");
  });

  test("returns scrollHeight in px when prompt is non-empty and within maxHeight", () => {
    expect(resolveTextareaHeight("hello", 26)).toBe("26px");
    expect(resolveTextareaHeight("line 1\nline 2", 44)).toBe("44px");
    expect(resolveTextareaHeight("three lines", AI_TEXTAREA_MAX_HEIGHT)).toBe(`${AI_TEXTAREA_MAX_HEIGHT}px`);
  });

  test("caps height at maxHeight when scrollHeight exceeds limit", () => {
    expect(resolveTextareaHeight("very long text", 140)).toBe(`${AI_TEXTAREA_MAX_HEIGHT}px`);
    expect(resolveTextareaHeight("custom cap", 120, 60)).toBe("60px");
  });
});
