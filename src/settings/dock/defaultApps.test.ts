// @ts-expect-error -- bun:test is provided by the Bun test runner without @types/bun installed
import { describe, expect, test } from "bun:test";
import { defaultAppOptions, resolveDefaultAppValue } from "./defaultApps";

const t = (key: string) => `t:${key}`;
const cmd = { name: "Command Prompt", path: "C:\\Windows\\System32\\cmd.exe" };

describe("defaultAppOptions", () => {
  test("lists the installed programs and translates the Command Prompt", () => {
    const pwsh = { name: "PowerShell 7", path: "C:\\p\\pwsh.exe" };
    expect(defaultAppOptions([pwsh, cmd], "default", t)).toEqual([
      { value: pwsh.path, label: "PowerShell 7" },
      { value: cmd.path, label: "t:launcher.tool.cmd" },
    ]);
  });

  test("adds a program picked by hand once, by its file name", () => {
    const own = "D:\\Tools\\My Files v2.1.exe";
    expect(defaultAppOptions([cmd], own, t)[1]).toEqual({ value: own, label: "My Files v2.1" });
    expect(defaultAppOptions([cmd], cmd.path, t)).toHaveLength(1);
  });

  test("ignores empty values and matches Windows paths case-insensitively", () => {
    expect(resolveDefaultAppValue([cmd], "")).toBe("default");
    expect(resolveDefaultAppValue([cmd], "   ")).toBe("default");
    expect(defaultAppOptions([cmd], "", t)).toHaveLength(1);

    const lowerCmd = cmd.path.toLowerCase();
    expect(resolveDefaultAppValue([cmd], lowerCmd)).toBe(cmd.path);
    expect(defaultAppOptions([cmd], lowerCmd, t)).toHaveLength(1);
  });
});
