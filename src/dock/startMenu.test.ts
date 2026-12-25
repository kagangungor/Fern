// @ts-expect-error -- bun:test is provided by the Bun test runner without @types/bun installed
import { describe, expect, test } from "bun:test";
import { DEFAULT_START_MENU_IDS, parseStartMenuItems, START_MENU_IDS } from "./startMenu";

describe("parseStartMenuItems", () => {
  test("uses the defaults until something is saved, also for people updating Fern", () => {
    expect(parseStartMenuItems(null)).toEqual(DEFAULT_START_MENU_IDS);
    expect(parseStartMenuItems("bad-json")).toEqual(DEFAULT_START_MENU_IDS);
  });

  test("keeps the menu's order, drops unknown ids and can be empty", () => {
    expect(parseStartMenuItems('["power","bogus","apps"]')).toEqual(["apps", "power"]);
    expect(parseStartMenuItems(["run"])).toEqual(["run"]);
    expect(parseStartMenuItems("[]")).toEqual([]);
  });

  test("the rarely used tools are off by default but can be turned on", () => {
    expect(START_MENU_IDS.filter((id) => !DEFAULT_START_MENU_IDS.includes(id))).toEqual(["compmgmt", "eventvwr", "services"]);
    expect(parseStartMenuItems('["services"]')).toEqual(["services"]);
  });
});
