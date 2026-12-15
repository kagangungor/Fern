// @ts-expect-error -- bun:test is provided by the Bun test runner without @types/bun installed
import { describe, expect, test } from "bun:test";
import { resolveLyricsLoading } from "./useLyrics";

describe("resolveLyricsLoading", () => {
  test("is true immediately on frame 0 when opening an unloaded track", () => {
    expect(
      resolveLyricsLoading({
        isOpen: true,
        enabled: true,
        trackKey: "Artist|Song",
        loadedTrackKey: "",
        settledNullCycle: 0,
        openCycle: 1,
        fetching: false,
      })
    ).toBe(true);
  });

  test("is false when track is already cached", () => {
    expect(
      resolveLyricsLoading({
        isOpen: true,
        enabled: true,
        trackKey: "Artist|Song",
        loadedTrackKey: "Artist|Song",
        settledNullCycle: 0,
        openCycle: 1,
        fetching: false,
      })
    ).toBe(false);
  });

  test("is false after a fetch settles with null in the current open cycle", () => {
    expect(
      resolveLyricsLoading({
        isOpen: true,
        enabled: true,
        trackKey: "Artist|Song",
        loadedTrackKey: "",
        settledNullCycle: 1,
        openCycle: 1,
        fetching: false,
      })
    ).toBe(false);
  });

  test("is true again when user closes and re-opens to retry a null track", () => {
    expect(
      resolveLyricsLoading({
        isOpen: true,
        enabled: true,
        trackKey: "Artist|Song",
        loadedTrackKey: "",
        settledNullCycle: 1,
        openCycle: 2,
        fetching: false,
      })
    ).toBe(true);
  });

  test("is false when closed, disabled, or trackKey is empty", () => {
    expect(
      resolveLyricsLoading({
        isOpen: false,
        enabled: true,
        trackKey: "Artist|Song",
        loadedTrackKey: "",
        settledNullCycle: 0,
        openCycle: 1,
        fetching: false,
      })
    ).toBe(false);
    expect(
      resolveLyricsLoading({
        isOpen: true,
        enabled: true,
        trackKey: "",
        loadedTrackKey: "",
        settledNullCycle: 0,
        openCycle: 1,
        fetching: false,
      })
    ).toBe(false);
  });
});
