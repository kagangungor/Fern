// @ts-expect-error -- bun:test is provided by the Bun test runner without @types/bun installed
import { describe, expect, test } from "bun:test";
import { AI_DEFAULT_MODELS, AI_MODEL_PRESETS, aiModelLabel } from "./types";
import { mergeModelEntries, resolveModelLabel } from "./useAiModels";

describe("AI model catalog & presets", () => {
  test("includes all current official models and consistent defaults", () => {
    expect(AI_DEFAULT_MODELS.claude).toBe("claude-sonnet-5-5");
    expect(AI_DEFAULT_MODELS.openai).toBe("gpt-6.2-sol");
    expect(AI_DEFAULT_MODELS.gemini).toBe("gemini-flash-latest");

    expect(AI_MODEL_PRESETS.claude).toEqual([
      "claude-sonnet-5-5",
      "claude-opus-5-5",
      "claude-haiku-5-5",
      "claude-fable-5-2",
    ]);
    expect(AI_MODEL_PRESETS.openai).toEqual([
      "gpt-6-luna",
      "gpt-6.1-sol",
      "gpt-6.2-sol",
      "gpt-6.2-astra",
    ]);
    expect(AI_MODEL_PRESETS.gemini).toEqual([
      "gemini-flash-latest",
      "gemini-3.8-flash",
      "gemini-4-neon",
      "gemini-4-carbon",
    ]);
  });

  test("preserves readable labels for legacy saved model IDs", () => {
    expect(aiModelLabel("claude-opus-4-5")).toBe("Opus 4.5");
    expect(aiModelLabel("claude-sonnet-4-5")).toBe("Sonnet 4.5");
    expect(aiModelLabel("gpt-4.1-mini")).toBe("GPT-4.1 Mini");
    expect(aiModelLabel("o4-mini")).toBe("o4 Mini");
    expect(aiModelLabel("gemini-2.5-pro")).toBe("2.5 Pro");
  });
});

describe("mergeModelEntries", () => {
  test("falls back to updated presets when live list is empty", () => {
    const merged = mergeModelEntries("claude", [], "claude-sonnet-5-5");
    expect(merged.map((m) => m.id)).toEqual([...AI_MODEL_PRESETS.claude]);
    expect(merged[0].label).toBe("Sonnet 5.5");
  });

  test("uses live models when available, deduplicates, and keeps curated labels", () => {
    const merged = mergeModelEntries(
      "openai",
      [
        { id: "gpt-6.2-astra", label: "gpt-6.2-astra" },
        { id: "gpt-6.2-astra", label: "Duplicate" },
        { id: "gpt-6.3-custom", label: "GPT-6.3 Custom" },
      ],
      "gpt-6.2-astra"
    );
    expect(merged).toEqual([
      { id: "gpt-6.2-astra", label: "GPT-6.2 Astra" },
      { id: "gpt-6.3-custom", label: "GPT-6.3 Custom" },
    ]);
    expect(resolveModelLabel("gpt-6.3-custom", merged)).toBe("GPT-6.3 Custom");
  });

  test("prepends previously stored legacy model when missing from live or preset list", () => {
    const merged = mergeModelEntries("claude", [], "claude-opus-4-5");
    expect(merged[0]).toEqual({ id: "claude-opus-4-5", label: "Opus 4.5" });
    expect(merged.length).toBe(AI_MODEL_PRESETS.claude.length + 1);
  });
});
