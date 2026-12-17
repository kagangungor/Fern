// @ts-expect-error -- bun:test is provided by the Bun test runner without @types/bun installed
import { describe, expect, test } from "bun:test";
import { t as translate } from "../i18n";
import {
  batteryTooltip,
  deviceAlertStatus,
  formatDuration,
  msUntilNextMinute,
} from "./utils";

describe("formatDuration", () => {
  test("clamps sub-minute durations to 1m and formats hours + minutes", () => {
    expect(formatDuration(0)).toBe("1m");
    expect(formatDuration(20)).toBe("1m");
    expect(formatDuration(90)).toBe("2m");
    expect(formatDuration(3600)).toBe("1h 0m");
    expect(formatDuration(5400)).toBe("1h 30m");
  });
});

describe("deviceAlertStatus", () => {
  test("selects inserted/removed for sd-card, plugged/unplugged for wired devices, connected/disconnected for wireless", () => {
    expect(deviceAlertStatus("sd-card", true)).toBe(translate("device.inserted"));
    expect(deviceAlertStatus("sd-card", false)).toBe(translate("device.removed"));

    expect(deviceAlertStatus("flash-drive", true)).toBe(translate("device.plugged_in"));
    expect(deviceAlertStatus("flash-drive", false)).toBe(translate("device.unplugged"));
    expect(deviceAlertStatus("stem-buds", true, true)).toBe(translate("device.plugged_in"));

    expect(deviceAlertStatus("stem-buds", true, false)).toBe(translate("device.connected"));
    expect(deviceAlertStatus("stem-buds", false, false)).toBe(translate("device.disconnected"));
  });
});

describe("batteryTooltip", () => {
  test("shows full state at 100% while charging and appends health + power mode", () => {
    const tip = batteryTooltip(true, 100, null, {
      present: true,
      percent: 100,
      plugged_in: true,
      charging: true,
      health_percent: 94,
      power_mode: "Balanced",
      seconds_left: null,
      seconds_to_full: null,
    });
    expect(tip).toBe(
      [translate("battery.full"), translate("battery.health", { percent: 94 }), "Balanced"].join(
        " · ",
      ),
    );
  });

  test("prefers detailed seconds_to_full / seconds_left over fallback secondsLeft", () => {
    const chargingTip = batteryTooltip(true, 62, 600, {
      present: true,
      percent: 62,
      plugged_in: true,
      charging: true,
      health_percent: null,
      power_mode: null,
      seconds_left: null,
      seconds_to_full: 3600,
    });
    expect(chargingTip).toBe(
      translate("battery.untilFull", {
        state: translate("battery.charging"),
        level: 62,
        duration: "1h 0m",
      }),
    );

    const noEtaTip = batteryTooltip(false, 45, 0, null);
    expect(noEtaTip).toBe(
      translate("battery.status", {
        state: translate("battery.onBattery"),
        level: 45,
      }),
    );
  });
});

describe("msUntilNextMinute", () => {
  test("computes remaining ms until rollover plus 50ms cushion and clamps >= 250ms", () => {
    const mid = new Date(2026, 0, 1, 12, 0, 30, 0);
    expect(msUntilNextMinute(mid)).toBe(30_050);

    const almostDone = new Date(2026, 0, 1, 12, 0, 59, 950);
    expect(msUntilNextMinute(almostDone)).toBe(250);
  });
});
