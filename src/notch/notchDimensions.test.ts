// @ts-expect-error -- bun:test is provided by the Bun test runner without @types/bun installed
import { describe, expect, test } from "bun:test";
import {
  computeNotchHeight,
  computeNotchOverlapRect,
  computeNotchWidth,
  computeRestingNotchWidth,
  type NotchHeightInput,
  type NotchWidthInput,
} from "./notchDimensions";

function baseWidthInput(overrides: Partial<NotchWidthInput> = {}): NotchWidthInput {
  return {
    fernMode: "status",
    deviceAlert: null,
    statusWidgets: { left: [], right: [] },
    isMicMuted: false,
    privacyAuraEnabled: false,
    micActive: false,
    camActive: false,
    isHovered: false,
    dualClockExtra: 0,
    shelfItemsCount: 0,
    isCalendarMode: false,
    settingsCalendarEnabled: true,
    showClockColumn: true,
    isMusicMode: false,
    mediaLayout: "classic",
    isLyricsOpen: false,
    settingsLyricsEnabled: false,
    showPowerPulse: false,
    showLowBatteryPulse: false,
    showUpdatePulse: false,
    agentWings: false,
    settingsVisualizerEnabled: false,
    isPlaying: false,
    settingsAlbumArtEnabled: false,
    ...overrides,
  };
}

function baseHeightInput(overrides: Partial<NotchHeightInput> = {}): NotchHeightInput {
  return {
    isExpanded: true,
    isHidden: false,
    isImpacted: false,
    fernMode: "status",
    agentActivity: null,
    agentPicks: { id: 0, choices: [] },
    agentPanelHeight: null,
    dynamicWidth: 360,
    deviceAlert: null,
    aiSizeMode: "compact",
    shelfItemsCount: 0,
    settingsCalendarEnabled: true,
    caldavConnected: false,
    showClockColumn: true,
    calendarHeight: 280,
    isHovered: true,
    showConnections: false,
    connectionsHeight: 220,
    ccResolved: { tiles: [], buttons: [], sliders: [] },
    isMusicMode: false,
    mediaInfo: {
      title: "",
      artist: "",
      is_playing: false,
      has_media: false,
    },
    mediaLayout: "classic",
    compactVolumeExpanded: false,
    isLyricsOpen: false,
    settingsLyricsEnabled: false,
    ...overrides,
  };
}

describe("computeNotchWidth", () => {
  test("returns idle baseline and adds privacy / pulse / music wing widths", () => {
    expect(computeNotchWidth(baseWidthInput())).toBe(140);
    expect(
      computeNotchWidth(
        baseWidthInput({
          isMicMuted: true,
          privacyAuraEnabled: true,
          micActive: true,
        }),
      ),
    ).toBe(140 + 26 + 22);
    expect(computeNotchWidth(baseWidthInput({ showPowerPulse: true }))).toBe(200);
    expect(computeNotchWidth(baseWidthInput({ showLowBatteryPulse: true }))).toBe(200);
    expect(computeNotchWidth(baseWidthInput({ showUpdatePulse: true }))).toBe(200);
    expect(
      computeNotchWidth(
        baseWidthInput({
          isMusicMode: true,
          isPlaying: true,
          settingsVisualizerEnabled: true,
          settingsAlbumArtEnabled: true,
          agentWings: true,
        }),
      ),
    ).toBe(140 + 24 + 30 + 30);
  });

  test("returns fixed widths for device alert and connected devices panels", () => {
    expect(
      computeNotchWidth(
        baseWidthInput({
          fernMode: "device",
          deviceAlert: {
            id: "dev-1",
            name: "AirPods",
            connected: true,
            battery: 85,
            art: "stem-buds",
            runId: 1,
          },
        }),
      ),
    ).toBe(330);
    expect(computeNotchWidth(baseWidthInput({ fernMode: "devices" }))).toBe(350);
    expect(computeNotchWidth(baseWidthInput({ fernMode: "menu" }))).toBe(244);
  });

  test("handles hovered music layout widths with and without lyrics", () => {
    expect(
      computeNotchWidth(
        baseWidthInput({
          fernMode: "music",
          isMusicMode: true,
          isHovered: true,
          mediaLayout: "classic",
        }),
      ),
    ).toBe(340);
    expect(
      computeNotchWidth(
        baseWidthInput({
          fernMode: "music",
          isMusicMode: true,
          isHovered: true,
          mediaLayout: "compact",
        }),
      ),
    ).toBe(300);
    expect(
      computeNotchWidth(
        baseWidthInput({
          fernMode: "music",
          isMusicMode: true,
          isHovered: true,
          mediaLayout: "compact",
          isLyricsOpen: true,
          settingsLyricsEnabled: true,
          isMicMuted: true,
        }),
      ),
    ).toBe(380 + 26);
  });

  test("clamps shelf width between minStatusWidth and 500px", () => {
    expect(computeNotchWidth(baseWidthInput({ fernMode: "shelf", shelfItemsCount: 0 }))).toBe(320);
    expect(computeNotchWidth(baseWidthInput({ fernMode: "shelf", shelfItemsCount: 4 }))).toBe(
      160 + 4 * 68,
    );
    expect(computeNotchWidth(baseWidthInput({ fernMode: "shelf", shelfItemsCount: 10 }))).toBe(500);
  });

  test("expands AI, calendar, command-center, and agent widths for dual clock and widgets", () => {
    expect(computeNotchWidth(baseWidthInput({ fernMode: "ai" }))).toBe(460);
    expect(
      computeNotchWidth(
        baseWidthInput({
          fernMode: "calendar",
          isCalendarMode: true,
          settingsCalendarEnabled: true,
          showClockColumn: true,
        }),
      ),
    ).toBe(480);
    expect(
      computeNotchWidth(
        baseWidthInput({
          fernMode: "calendar",
          isCalendarMode: true,
          settingsCalendarEnabled: true,
          showClockColumn: false,
        }),
      ),
    ).toBe(310);
    expect(
      computeNotchWidth(
        baseWidthInput({
          fernMode: "calendar",
          isCalendarMode: true,
          settingsCalendarEnabled: false,
        }),
      ),
    ).toBe(270);
    expect(
      computeNotchWidth(
        baseWidthInput({
          fernMode: "command-center",
          isHovered: true,
          dualClockExtra: 32,
        }),
      ),
    ).toBe(422);
    expect(
      computeNotchWidth(
        baseWidthInput({
          fernMode: "agent",
          dualClockExtra: 40,
        }),
      ),
    ).toBe(380);
    expect(
      computeNotchWidth(
        baseWidthInput({
          fernMode: "weather",
          isHovered: true,
        }),
      ),
    ).toBe(380);
  });
});

describe("computeNotchHeight", () => {
  test("returns collapsed/hidden pill height with impact variant", () => {
    expect(computeNotchHeight(baseHeightInput({ isExpanded: false, isImpacted: false }))).toBe(44.2);
    expect(computeNotchHeight(baseHeightInput({ isExpanded: false, isImpacted: true }))).toBe(28.9);
    expect(computeNotchHeight(baseHeightInput({ isHidden: true, isImpacted: true }))).toBe(28.9);
  });

  test("computes AI size modes, shelf empty/filled, device alert, and devices heights", () => {
    expect(computeNotchHeight(baseHeightInput({ fernMode: "ai", aiSizeMode: "compact" }))).toBe(214);
    expect(computeNotchHeight(baseHeightInput({ fernMode: "ai", aiSizeMode: "tall" }))).toBe(236);
    expect(computeNotchHeight(baseHeightInput({ fernMode: "ai", aiSizeMode: "chat" }))).toBe(360);
    expect(computeNotchHeight(baseHeightInput({ fernMode: "shelf", shelfItemsCount: 0 }))).toBe(96);
    expect(computeNotchHeight(baseHeightInput({ fernMode: "shelf", shelfItemsCount: 2 }))).toBe(176);
    expect(computeNotchHeight(baseHeightInput({ fernMode: "devices" }))).toBe(320);
    expect(computeNotchHeight(baseHeightInput({ fernMode: "menu" }))).toBe(176);
    expect(computeNotchHeight(baseHeightInput({ fernMode: "weather", isHovered: true }))).toBe(162);
    expect(computeNotchHeight(baseHeightInput({ fernMode: "weather", isHovered: false }))).toBe(36);
    expect(
      computeNotchHeight(
        baseHeightInput({
          fernMode: "device",
          deviceAlert: {
            id: "dev-1",
            name: "USB",
            connected: true,
            battery: null,
            art: "flash-drive",
            runId: 1,
          },
        }),
      ),
    ).toBe(76);
  });

  test("clamps calendar height according to CalDAV and clock column state", () => {
    expect(
      computeNotchHeight(baseHeightInput({ fernMode: "calendar", settingsCalendarEnabled: false })),
    ).toBe(262);
    expect(
      computeNotchHeight(
        baseHeightInput({ fernMode: "calendar", settingsCalendarEnabled: true, caldavConnected: false }),
      ),
    ).toBe(284);
    expect(
      computeNotchHeight(
        baseHeightInput({
          fernMode: "calendar",
          caldavConnected: true,
          showClockColumn: false,
          calendarHeight: 150,
        }),
      ),
    ).toBe(228);
    expect(
      computeNotchHeight(
        baseHeightInput({
          fernMode: "calendar",
          caldavConnected: true,
          showClockColumn: true,
          calendarHeight: 500,
        }),
      ),
    ).toBe(356);
  });

  test("computes command-center rows and connections height clamping", () => {
    expect(
      computeNotchHeight(baseHeightInput({ fernMode: "command-center", isHovered: false })),
    ).toBe(36);
    expect(
      computeNotchHeight(
        baseHeightInput({
          fernMode: "command-center",
          showConnections: true,
          connectionsHeight: 90,
        }),
      ),
    ).toBe(132);
    expect(
      computeNotchHeight(
        baseHeightInput({
          fernMode: "command-center",
          showConnections: true,
          connectionsHeight: 480,
        }),
      ),
    ).toBe(340);
    // 3 tiles -> 2 rows (2*42 + 10 + 14 = 108), buttons (44), 2 sliders (2*22 + 12 + 14 = 70) + base 46
    expect(
      computeNotchHeight(
        baseHeightInput({
          fernMode: "command-center",
          ccResolved: {
            tiles: ["wifi", "bt", "dnd"],
            buttons: ["screenshot"],
            sliders: ["volume", "brightness"],
          },
        }),
      ),
    ).toBe(46 + 108 + 44 + 70);
  });

  test("computes hovered music heights for classic/compact, progress bar, volume slider, and lyrics", () => {
    expect(
      computeNotchHeight(
        baseHeightInput({
          fernMode: "music",
          isMusicMode: true,
          mediaLayout: "classic",
        }),
      ),
    ).toBe(120);
    expect(
      computeNotchHeight(
        baseHeightInput({
          fernMode: "music",
          isMusicMode: true,
          mediaLayout: "compact",
          mediaInfo: { title: "Song", artist: "Art", is_playing: true, has_media: true, duration_ms: 0 },
        }),
      ),
    ).toBe(126);
    expect(
      computeNotchHeight(
        baseHeightInput({
          fernMode: "music",
          isMusicMode: true,
          mediaLayout: "compact",
          mediaInfo: { title: "Song", artist: "Art", is_playing: true, has_media: true, duration_ms: 180000 },
          compactVolumeExpanded: true,
          isLyricsOpen: true,
          settingsLyricsEnabled: true,
        }),
      ),
    ).toBe(146 + 36 + 122);
  });

  test("clamps measured and estimated agent panel heights for questions vs status", () => {
    expect(
      computeNotchHeight(
        baseHeightInput({
          fernMode: "agent",
          agentPanelHeight: 80,
        }),
      ),
    ).toBe(120);
    expect(
      computeNotchHeight(
        baseHeightInput({
          fernMode: "agent",
          agentPanelHeight: 500,
        }),
      ),
    ).toBe(320);
    expect(
      computeNotchHeight(
        baseHeightInput({
          fernMode: "agent",
          agentPanelHeight: 500,
          agentActivity: {
            state: "needs_input",
            name: "Claude",
            ask: {
              id: 7,
              detail: "",
              questions: [{ question: "Which mode?", options: ["Fast", "Safe"] }],
            },
          },
        }),
      ),
    ).toBe(400);
    expect(
      computeNotchHeight(
        baseHeightInput({
          fernMode: "agent",
          agentPanelHeight: null,
          agentActivity: {
            state: "working",
            name: "Claude",
          },
        }),
      ),
    ).toBe(138);
  });
});

describe("computeRestingNotchWidth", () => {
  test("stays at resting pill width regardless of hover, expanded panels, or transient pulses", () => {
    const base = baseWidthInput({
      dualClockExtra: 48,
      isMusicMode: true,
      isPlaying: true,
      settingsVisualizerEnabled: true,
      settingsAlbumArtEnabled: true,
    });
    const resting = computeRestingNotchWidth(base);
    expect(resting).toBe(248);

    expect(computeRestingNotchWidth({ ...base, fernMode: "command-center", isHovered: true })).toBe(resting);
    expect(computeRestingNotchWidth({ ...base, fernMode: "ai", isHovered: true })).toBe(resting);
    expect(computeRestingNotchWidth({ ...base, fernMode: "calendar", isCalendarMode: true, isHovered: true })).toBe(resting);
    expect(computeRestingNotchWidth({ ...base, showPowerPulse: true, showUpdatePulse: true })).toBe(resting);
    expect(
      computeRestingNotchWidth({
        ...base,
        fernMode: "device",
        deviceAlert: { id: "d1", name: "USB", connected: true, battery: 90, art: "flash-drive", runId: 1 },
      }),
    ).toBe(resting);
  });
});

describe("computeNotchOverlapRect", () => {
  test("centers resting pill in viewport CSS pixels across scale, offset, and float gap", () => {
    expect(
      computeNotchOverlapRect({
        viewportWidth: 1920,
        restingWidth: 240,
        scale: 1,
        notchOffset: 0,
        notchFloatGap: 0,
        notchEnabled: true,
      }),
    ).toEqual({ x: 840, y: 0, width: 240, height: 36 });

    expect(
      computeNotchOverlapRect({
        viewportWidth: 1920,
        restingWidth: 200,
        scale: 0.8,
        notchOffset: 100,
        notchFloatGap: 8,
        notchEnabled: true,
      }),
    ).toEqual({ x: 980, y: 6, width: 160, height: 29 });
  });

  test("clamps excessive notchOffset inside viewport and returns zero rect when disabled", () => {
    expect(
      computeNotchOverlapRect({
        viewportWidth: 1000,
        restingWidth: 200,
        scale: 1,
        notchOffset: 9999,
        notchFloatGap: 0,
        notchEnabled: true,
      }),
    ).toEqual({ x: 792, y: 0, width: 200, height: 36 });

    expect(
      computeNotchOverlapRect({
        viewportWidth: 1920,
        restingWidth: 240,
        scale: 1,
        notchOffset: 0,
        notchFloatGap: 6,
        notchEnabled: false,
      }),
    ).toEqual({ x: 0, y: 0, width: 0, height: 0 });
  });
});
