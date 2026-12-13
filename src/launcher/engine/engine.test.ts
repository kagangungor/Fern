// @ts-expect-error -- bun:test is provided by the Bun test runner without @types/bun installed
import { describe, expect, test } from "bun:test";
import { fuzzyScore, normalizeTurkish } from "./fuzzy";
import { evaluateExpression } from "./calculator";
import { buildWebSearchUrl, detectDirectUrl } from "./web";
import { appKey, isElevatableFile, isSharedHostWithArgs, scoreAppMatch } from "./apps";
import { getBuiltinAppAliases } from "./aliases";
import {
  filterRedundantSystemTools,
  partitionSystemTools,
  systemToolToSearchApp,
} from "./systemTools";
import { buildQuickCommands, matchQuickCommands } from "./commands";
import {
  IDLE_SECTIONS,
  SEARCH_SECTIONS,
  normalizeDisabled,
  normalizeOrder,
} from "../config";

describe("fuzzy", () => {
  test("folds Turkish diacritics", () => {
    expect(normalizeTurkish("Çeviri Şifre Işık İSTANBUL")).toBe("ceviri sifre isik istanbul");
    expect(normalizeTurkish("Ğğ Öö Üü Çç Şş İı I")).toBe("gg oo uu cc ss ii i");
  });

  test("ranks exact > prefix > word-start > substring > subsequence", () => {
    const exact = fuzzyScore("Code", "code");
    const prefix = fuzzyScore("Code Runner", "code");
    const wordStart = fuzzyScore("Visual Studio Code", "code");
    const substring = fuzzyScore("Decode Tool", "code");
    const subseq = fuzzyScore("Visual Studio Code", "vsc");
    expect(exact).toBeGreaterThan(prefix);
    expect(prefix).toBeGreaterThan(wordStart);
    expect(wordStart).toBeGreaterThan(substring);
    expect(substring).toBeGreaterThan(subseq);
    expect(subseq).toBeGreaterThan(0);
    expect(fuzzyScore("Spotify", "zzz")).toBe(-1);
  });

  test("matches Turkish words with ASCII queries", () => {
    expect(fuzzyScore("Görev Yöneticisi", "gorev")).toBeGreaterThan(0);
    expect(fuzzyScore("Geri Dönüşüm Kutusu", "donusum")).toBeGreaterThan(0);
    expect(fuzzyScore("İstanbul Saat", "istanbul")).toBeGreaterThan(0);
    expect(fuzzyScore("Işık Ayarları", "isik")).toBeGreaterThan(0);
  });

  test("handles empty inputs gracefully", () => {
    expect(fuzzyScore("Code", "")).toBe(-1);
    expect(fuzzyScore("", "code")).toBe(-1);
    expect(fuzzyScore("Code", "   ")).toBe(-1);
  });
});

describe("calculator", () => {
  test("evaluates precedence, parentheses, unary minus, and comma decimals", () => {
    expect(evaluateExpression("2 + 3 * 4")).toBe("14");
    expect(evaluateExpression("(2 + 3) * 4")).toBe("20");
    expect(evaluateExpression("2 * -3")).toBe("-6");
    expect(evaluateExpression("-(2 + 3)")).toBe("-5");
    expect(evaluateExpression("12,5 * 4")).toBe("50");
    expect(evaluateExpression("2^10")).toBe("1024");
    expect(evaluateExpression("2^3^2")).toBe("512");
    expect(evaluateExpression("10 % 3")).toBe("1");
    expect(evaluateExpression("0.1 + 0.2")).toBe("0.3");
  });

  test("normalizes ×, ÷, and x between numbers", () => {
    expect(evaluateExpression("6 × 7")).toBe("42");
    expect(evaluateExpression("20 ÷ 4")).toBe("5");
    expect(evaluateExpression("6 x 7")).toBe("42");
    expect(evaluateExpression("6x7")).toBe("42");
  });

  test("rejects plain numbers, division by zero, overflow, and non-math text", () => {
    expect(evaluateExpression("42")).toBeNull();
    expect(evaluateExpression("-42")).toBeNull();
    expect(evaluateExpression("(42)")).toBeNull();
    expect(evaluateExpression("10 / 0")).toBeNull();
    expect(evaluateExpression("10 % 0")).toBeNull();
    expect(evaluateExpression("10^1000")).toBeNull();
    expect(evaluateExpression("process.exit(1)")).toBeNull();
    expect(evaluateExpression("(2 + 3")).toBeNull();
    expect(evaluateExpression("2 + 3)")).toBeNull();
    expect(evaluateExpression("2 +")).toBeNull();
    expect(evaluateExpression("")).toBeNull();
  });
});

describe("web", () => {
  test("detects URLs and localhost without false positives", () => {
    expect(detectDirectUrl("https://github.com/kagangungor/Fern")).toBe(
      "https://github.com/kagangungor/Fern"
    );
    expect(detectDirectUrl("http://example.com/test?a=1")).toBe("http://example.com/test?a=1");
    expect(detectDirectUrl("github.com")).toBe("https://github.com");
    expect(detectDirectUrl("docs.rs/tauri/latest")).toBe("https://docs.rs/tauri/latest");
    expect(detectDirectUrl("localhost:1420")).toBe("http://localhost:1420");
    expect(detectDirectUrl("localhost:3000/api/health")).toBe("http://localhost:3000/api/health");
    expect(detectDirectUrl("localhost")).toBe("http://localhost");
    expect(detectDirectUrl("visual studio code")).toBeNull();
    expect(detectDirectUrl("2.5+3")).toBeNull();
    expect(detectDirectUrl("version.1")).toBeNull();
    expect(detectDirectUrl("a.b")).toBeNull();
    expect(detectDirectUrl("")).toBeNull();
  });

  test("builds Google and DuckDuckGo search URLs", () => {
    expect(buildWebSearchUrl("fern tauri", "google")).toBe(
      "https://www.google.com/search?q=fern%20tauri"
    );
    expect(buildWebSearchUrl("fern tauri", "duckduckgo")).toBe(
      "https://duckduckgo.com/?q=fern%20tauri"
    );
  });
});

describe("apps", () => {
  test("builds stable unique appKey from path and name", () => {
    const keyA = appKey({
      name: "Visual Studio Code",
      path: "C:\\Users\\user\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe",
      icon: null,
      is_running: false,
    });
    const keyB = appKey({
      name: "Visual Studio Code",
      path: "C:\\Users\\user\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe",
      icon: "data:image/png;base64,abc",
      is_running: true,
      hwnd: 12345,
    });
    const keyC = appKey({
      name: "Code Insiders",
      path: "C:\\Users\\user\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe",
      icon: null,
      is_running: false,
    });
    expect(keyA).toBe(
      "C:\\Users\\user\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe\u0000Visual Studio Code"
    );
    expect(keyA).toBe(keyB);
    expect(keyA).not.toBe(keyC);
  });

  test("identifies elevatable executable and script files", () => {
    expect(
      isElevatableFile({ is_dir: false, extension: "exe", path: "C:\\a\\tool.exe" })
    ).toBe(true);
    expect(
      isElevatableFile({ is_dir: false, extension: "BAT", path: "C:\\a\\build.BAT" })
    ).toBe(true);
    expect(
      isElevatableFile({ is_dir: false, extension: null, path: "C:\\a\\run.cmd" })
    ).toBe(true);
    expect(
      isElevatableFile({ is_dir: false, extension: "Ps1", path: "C:\\a\\init.Ps1" })
    ).toBe(true);
    expect(
      isElevatableFile({ is_dir: true, extension: "exe", path: "C:\\a\\folder.exe" })
    ).toBe(false);
    expect(
      isElevatableFile({ is_dir: false, extension: "txt", path: "C:\\a\\notes.txt" })
    ).toBe(false);
    expect(
      isElevatableFile({ is_dir: false, extension: null, path: "C:\\a\\exe" })
    ).toBe(false);
  });
});

describe("commands", () => {
  const enLabels: Record<string, string> = {
    "launcher.cmd.settings": "Fern Settings",
    "launcher.cmd.calendar": "Open Calendar",
    "launcher.cmd.micMute": "Toggle Microphone Mute",
    "launcher.cmd.notchToggle": "Toggle Notch",
    "launcher.cmd.restart": "Restart Fern",
    "launcher.cmd.taskmgr": "Task Manager",
    "launcher.cmd.desktop": "Show Desktop",
    "launcher.cmd.lock": "Lock Screen",
    "launcher.cmd.sleep": "Sleep",
    "launcher.cmd.emptyBin": "Empty Recycle Bin",
  };

  const trLabels: Record<string, string> = {
    "launcher.cmd.settings": "Fern Ayarları",
    "launcher.cmd.calendar": "Takvimi Aç",
    "launcher.cmd.micMute": "Mikrofonu Sustur / Aç",
    "launcher.cmd.notchToggle": "Çentiği Aç / Kapat",
    "launcher.cmd.restart": "Fern'ü Yeniden Başlat",
    "launcher.cmd.taskmgr": "Görev Yöneticisi",
    "launcher.cmd.desktop": "Masaüstünü Göster",
    "launcher.cmd.lock": "Ekranı Kilitle",
    "launcher.cmd.sleep": "Uyku Modu",
    "launcher.cmd.emptyBin": "Geri Dönüşüm Kutusunu Boşalt",
  };

  test("registers all 10 commands with confirmRequired only on destructive actions", () => {
    const commands = buildQuickCommands();
    expect(commands).toHaveLength(10);

    const byId = new Map(commands.map((c) => [c.id, c]));
    expect(byId.get("sys-empty-bin")?.confirmRequired).toBe(true);
    expect(byId.get("sys-sleep")?.confirmRequired).toBe(true);
    expect(byId.get("fern-settings")?.confirmRequired).toBeFalsy();
    expect(byId.get("sys-lock")?.confirmRequired).toBeFalsy();
    expect(byId.get("sys-taskmgr")?.confirmRequired).toBeFalsy();
  });

  test("matches bilingual EN/TR queries and Turkish diacritics", () => {
    const commands = buildQuickCommands();
    const tEn = (k: string) => enLabels[k] ?? k;
    const tTr = (k: string) => trLabels[k] ?? k;

    // English query against EN labels
    const lockEn = matchQuickCommands(commands, "lock", tEn);
    expect(lockEn[0]?.command.id).toBe("sys-lock");

    // Turkish query against EN labels (via bilingual keywords)
    const kilitleEn = matchQuickCommands(commands, "kilitle", tEn);
    expect(kilitleEn[0]?.command.id).toBe("sys-lock");

    // ASCII query matching Turkish diacritics ("çentik", "görev", "boşalt", "masaüstü")
    const centik = matchQuickCommands(commands, "centik", tTr);
    expect(centik[0]?.command.id).toBe("fern-notch-toggle");

    const gorev = matchQuickCommands(commands, "gorev", tTr);
    expect(gorev[0]?.command.id).toBe("sys-taskmgr");

    const bosalt = matchQuickCommands(commands, "bosalt", tTr);
    expect(bosalt[0]?.command.id).toBe("sys-empty-bin");

    const masaustu = matchQuickCommands(commands, "masaustu", tEn);
    expect(masaustu[0]?.command.id).toBe("sys-desktop");

    // Empty query yields no matches
    expect(matchQuickCommands(commands, "   ", tEn)).toEqual([]);
  });

  test("sorts matched commands by descending score", () => {
    const commands = buildQuickCommands();
    const tEn = (k: string) => enLabels[k] ?? k;
    const results = matchQuickCommands(commands, "fern", tEn);
    expect(results.length).toBeGreaterThanOrEqual(2);
    for (let i = 1; i < results.length; i++) {
      expect(results[i - 1].score).toBeGreaterThanOrEqual(results[i].score);
    }
  });
});

describe("launcher config", () => {
  test("normalizeOrder preserves custom order, strips unknown, appends missing", () => {
    expect(normalizeOrder('["running","recents"]', IDLE_SECTIONS)).toEqual([
      "running",
      "recents",
    ]);
    expect(normalizeOrder('["web","unknown","apps","web"]', SEARCH_SECTIONS)).toEqual([
      "web",
      "apps",
      "calculator",
      "commands",
      "files",
    ]);
    expect(normalizeOrder("invalid-json", SEARCH_SECTIONS)).toEqual([
      ...SEARCH_SECTIONS,
    ]);
  });

  test("normalizeDisabled filters invalid ids and deduplicates", () => {
    expect(normalizeDisabled('["files","bogus","files"]', SEARCH_SECTIONS)).toEqual([
      "files",
    ]);
    expect(normalizeDisabled(null, IDLE_SECTIONS)).toEqual([]);
  });
});

describe("acronym & alias matching", () => {
  test("ranks acronym above loose subsequence while staying below substring", () => {
    const substring = fuzzyScore("Decode Tool", "code");
    const acronymExact = fuzzyScore("Visual Studio Code", "vsc");
    const acronymPrefix = fuzzyScore("Visual Studio Code", "vs");
    const looseSubseq = fuzzyScore("Very Slow Calculator", "vsc");
    const looseOther = fuzzyScore("View Source Control Panel", "vcp");
    expect(substring).toBeGreaterThan(acronymExact);
    expect(acronymExact).toBeGreaterThan(acronymPrefix);
    expect(acronymPrefix).toBeGreaterThan(fuzzyScore("Voice Studio Recorder", "vsd"));
    expect(acronymExact).toBeGreaterThan(fuzzyScore("Voice Studio Recorder", "vsd"));
    expect(looseSubseq).toBeGreaterThan(0);
    expect(looseOther).toBeGreaterThan(0);
  });

  test("resolves bilingual & Win+R aliases by exe and by UWP display name", () => {
    const cmdAliases = getBuiltinAppAliases({ name: "Komut İstemi", executable: "cmd.exe" });
    expect(cmdAliases).toContain("cmd");
    expect(cmdAliases).toContain("command prompt");

    const uwpCalcAliases = getBuiltinAppAliases({ name: "Hesap Makinesi", executable: null });
    expect(uwpCalcAliases).toContain("calc");
    expect(uwpCalcAliases).toContain("calculator");

    const localizedAliases = getBuiltinAppAliases(
      { name: "Unknown Shell Name", executable: null },
      "Not Defteri"
    );
    expect(localizedAliases).toContain("notepad");

    const settingsAliases = getBuiltinAppAliases({ name: "Settings", executable: null });
    expect(settingsAliases).toContain("ms-settings");
  });

  test("strips .msc and .cpl stems in scoreAppMatch and protects shared-host wrappers with args", () => {
    const wfShortcut = {
      name: "Windows Defender Firewall with Advanced Security",
      path: "C:\\ProgramData\\Start Menu\\WF.lnk",
      icon: null,
      is_running: false,
      executable: "WF.msc",
    };
    expect(scoreAppMatch(wfShortcut, "wf", wfShortcut.name)).toBeGreaterThan(1000);

    const ncpaShortcut = {
      name: "Network Connections",
      path: "C:\\Windows\\System32\\ncpa.cpl",
      icon: null,
      is_running: false,
      executable: "ncpa.cpl",
    };
    expect(scoreAppMatch(ncpaShortcut, "ncpa", ncpaShortcut.name)).toBeGreaterThan(1000);

    const nodePrompt = {
      name: "Node.js command prompt",
      path: "C:\\ProgramData\\Start Menu\\Node.js command prompt.lnk",
      icon: null,
      is_running: false,
      executable: "cmd.exe",
      args: '/k "C:\\Program Files\\nodejs\\nodevars.bat"',
    };
    expect(isSharedHostWithArgs(nodePrompt)).toBe(true);
    expect(getBuiltinAppAliases(nodePrompt)).toEqual([]);
    // Does not get 1180 exe-stem or builtin "cmd" alias score; only weak subsequence on name
    expect(
      scoreAppMatch(nodePrompt, "cmd", nodePrompt.name, getBuiltinAppAliases(nodePrompt))
    ).toBeLessThan(1000);

    const plainCmd = {
      name: "Command Prompt",
      path: "C:\\Windows\\System32\\cmd.exe",
      icon: null,
      is_running: false,
      executable: "cmd.exe",
    };
    expect(isSharedHostWithArgs(plainCmd)).toBe(false);
    expect(
      scoreAppMatch(plainCmd, "cmd", plainCmd.name, getBuiltinAppAliases(plainCmd))
    ).toBe(1180);
  });

  test("scoreAppMatch matches executable stem, App Paths aliases, and bilingual aliases", () => {
    const cmdApp = {
      name: "Komut İstemi",
      path: "C:\\Windows\\System32\\cmd.exe",
      icon: null,
      is_running: false,
      executable: "cmd.exe",
    };
    expect(
      scoreAppMatch(cmdApp, "cmd", "Komut İstemi", getBuiltinAppAliases(cmdApp))
    ).toBeGreaterThan(1000);

    const wordApp = {
      name: "Word",
      path: "C:\\ProgramData\\Start Menu\\Word.lnk",
      icon: null,
      is_running: false,
      executable: "WINWORD.EXE",
      aliases: ["winword"],
    };
    expect(scoreAppMatch(wordApp, "winword", "Word")).toBeGreaterThan(1000);

    const uwpCalc = {
      name: "Hesap Makinesi",
      path: "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App",
      icon: null,
      is_running: false,
      executable: null,
    };
    expect(
      scoreAppMatch(uwpCalc, "calc", "Hesap Makinesi", getBuiltinAppAliases(uwpCalc))
    ).toBeGreaterThan(1000);

    const directNameApp = {
      name: "cmd",
      path: "C:\\Tools\\cmd.exe",
      icon: null,
      is_running: false,
      executable: "cmd.exe",
    };
    expect(scoreAppMatch(directNameApp, "cmd", "cmd")).toBeGreaterThan(
      scoreAppMatch(cmdApp, "cmd", "Komut İstemi", getBuiltinAppAliases(cmdApp))
    );
    expect(scoreAppMatch(cmdApp, "zzzzz", "Komut İstemi", getBuiltinAppAliases(cmdApp))).toBe(-1);
  });
});

describe("systemTools", () => {
  test("hides system tools already present in installed apps without hiding cpl/msc tools", () => {
    const installed = [
      {
        name: "Komut İstemi",
        path: "C:\\Windows\\System32\\cmd.exe",
        icon: null,
        is_running: false,
        executable: "cmd.exe",
      },
      {
        name: "Denetim Masası",
        path: "C:\\Windows\\System32\\control.exe",
        icon: null,
        is_running: false,
        executable: "control.exe",
      },
      {
        name: "Hesap Makinesi",
        path: "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App",
        icon: null,
        is_running: false,
        executable: null,
      },
    ];
    const tools = [
      {
        id: "cmd",
        label_key: "launcher.tool.cmd",
        path: "C:\\Windows\\System32\\cmd.exe",
        args: null,
        executable: "cmd.exe",
        aliases: ["cmd"],
        match_names: ["cmd.exe", "command prompt", "komut istemi"],
      },
      {
        id: "calc",
        label_key: "launcher.tool.calc",
        path: "C:\\Windows\\System32\\calc.exe",
        args: null,
        executable: "calc.exe",
        aliases: ["calc", "calculator", "hesap makinesi"],
        match_names: ["calc.exe", "calculator", "hesap makinesi"],
      },
      {
        id: "ncpa",
        label_key: "launcher.tool.ncpa",
        path: "C:\\Windows\\System32\\control.exe",
        args: "ncpa.cpl",
        executable: "ncpa.cpl",
        aliases: ["ncpa.cpl", "ağ bağlantıları"],
        match_names: ["ncpa.cpl"],
      },
      {
        id: "dxdiag",
        label_key: "launcher.tool.dxdiag",
        path: "C:\\Windows\\System32\\dxdiag.exe",
        args: null,
        executable: "dxdiag.exe",
        aliases: ["dxdiag"],
        match_names: ["dxdiag.exe"],
      },
    ];

    const filtered = filterRedundantSystemTools(tools, installed);
    expect(filtered.map((t) => t.id)).toEqual(["ncpa", "dxdiag"]);
  });

  test("converts system tools to SearchApp entries preserving args and aliases", () => {
    const labels: Record<string, string> = {
      "launcher.tool.ncpa": "Ağ Bağlantıları",
      "launcher.tool.dxdiag": "DirectX Tanılama Aracı",
    };
    const t = (key: string) => labels[key] ?? key;

    const ncpa = systemToolToSearchApp(
      {
        id: "ncpa",
        label_key: "launcher.tool.ncpa",
        path: "C:\\Windows\\System32\\control.exe",
        args: "ncpa.cpl",
        executable: "ncpa.cpl",
        aliases: ["ncpa.cpl", "ncpa", "network connections", "ağ bağlantıları"],
        match_names: ["ncpa.cpl"],
      },
      t
    );
    expect(ncpa).toEqual({
      name: "Ağ Bağlantıları",
      path: "C:\\Windows\\System32\\control.exe",
      icon: null,
      is_running: false,
      args: "ncpa.cpl",
      executable: "ncpa.cpl",
      aliases: ["ncpa.cpl", "ncpa", "network connections", "ağ bağlantıları"],
    });
    expect(scoreAppMatch(ncpa, "ncpa.cpl", ncpa.name)).toBeGreaterThan(1000);
    expect(scoreAppMatch(ncpa, "ag baglantilari", ncpa.name)).toBeGreaterThan(1000);

    const dxdiag = systemToolToSearchApp(
      {
        id: "dxdiag",
        label_key: "launcher.tool.dxdiag",
        path: "C:\\Windows\\System32\\dxdiag.exe",
        args: null,
        executable: "dxdiag.exe",
        aliases: ["dxdiag", "dxdiag.exe", "directx"],
        match_names: ["dxdiag.exe"],
      },
      t
    );
    expect(dxdiag.args).toBeUndefined();
    expect(dxdiag.name).toBe("DirectX Tanılama Aracı");
    expect(scoreAppMatch(dxdiag, "dxdiag", dxdiag.name)).toBeGreaterThan(1000);
  });

  test("partitionSystemTools preserves tool aliases on matched Start Menu apps, deduplicates .msc/.cpl, and ignores shared-host wrappers", () => {
    const resmonShortcut = {
      name: "Resource Monitor",
      path: "C:\\ProgramData\\Start Menu\\Administrative Tools\\Resource Monitor.lnk",
      icon: null,
      is_running: false,
      executable: "perfmon.exe",
      args: "/res",
    };
    const wfShortcut = {
      name: "Windows Defender Firewall with Advanced Security",
      path: "C:\\ProgramData\\Start Menu\\Administrative Tools\\Windows Defender Firewall.lnk",
      icon: null,
      is_running: false,
      executable: "WF.msc",
    };
    const nodePrompt = {
      name: "Node.js command prompt",
      path: "C:\\ProgramData\\Start Menu\\Node.js command prompt.lnk",
      icon: null,
      is_running: false,
      executable: "cmd.exe",
      args: '/k "C:\\Program Files\\nodejs\\nodevars.bat"',
    };
    const controlPanel = {
      name: "Control Panel",
      path: "C:\\Windows\\System32\\control.exe",
      icon: null,
      is_running: false,
      executable: "control.exe",
    };

    const tools = [
      {
        id: "cmd",
        label_key: "launcher.tool.cmd",
        path: "C:\\Windows\\System32\\cmd.exe",
        args: null,
        executable: "cmd.exe",
        aliases: ["cmd", "cmd.exe", "command prompt", "komut istemi", "dos"],
        match_names: ["cmd.exe", "command prompt", "komut istemi"],
      },
      {
        id: "resmon",
        label_key: "launcher.tool.resmon",
        path: "C:\\Windows\\System32\\resmon.exe",
        args: null,
        executable: "resmon.exe",
        aliases: ["resmon", "resmon.exe", "resource monitor", "kaynak izleyicisi"],
        match_names: ["resmon.exe", "resource monitor", "kaynak izleyicisi"],
      },
      {
        id: "wf",
        label_key: "launcher.tool.wf",
        path: "C:\\Windows\\System32\\mmc.exe",
        args: "C:\\Windows\\System32\\wf.msc",
        executable: "wf.msc",
        aliases: [
          "wf",
          "wf.msc",
          "firewall",
          "firewall.cpl",
          "windows firewall",
          "güvenlik duvarı",
        ],
        match_names: ["wf.msc", "windows defender firewall", "windows güvenlik duvarı"],
      },
      {
        id: "ncpa",
        label_key: "launcher.tool.ncpa",
        path: "C:\\Windows\\System32\\control.exe",
        args: "ncpa.cpl",
        executable: "ncpa.cpl",
        aliases: ["ncpa.cpl", "ncpa", "network connections", "ağ bağlantıları"],
        match_names: ["ncpa.cpl"],
      },
    ];

    const { remaining, aliasesByAppKey } = partitionSystemTools(tools, [
      resmonShortcut,
      wfShortcut,
      nodePrompt,
      controlPanel,
    ]);

    // cmd stays (not hidden by Node.js command prompt wrapper); ncpa stays (not hidden by control.exe)
    // resmon (matched by name) and wf (matched by WF.msc) are deduplicated
    expect(remaining.map((t) => t.id)).toEqual(["cmd", "ncpa"]);

    // Node.js command prompt wrapper must NOT steal cmd aliases
    expect(aliasesByAppKey.get(appKey(nodePrompt))).toBeUndefined();

    // Resource Monitor Start Menu shortcut inherits resmon aliases
    const resmonAliases = aliasesByAppKey.get(appKey(resmonShortcut)) ?? [];
    expect(resmonAliases).toContain("resmon");
    expect(resmonAliases).toContain("kaynak izleyicisi");
    expect(
      scoreAppMatch(resmonShortcut, "resmon", resmonShortcut.name, resmonAliases)
    ).toBeGreaterThan(1000);

    // WF.msc shortcut inherits wf aliases including "wf" and "firewall.cpl"
    const wfAliases = aliasesByAppKey.get(appKey(wfShortcut)) ?? [];
    expect(wfAliases).toContain("wf");
    expect(wfAliases).toContain("wf.msc");
    expect(wfAliases).toContain("firewall.cpl");
    expect(wfAliases).toContain("güvenlik duvarı");
    expect(
      scoreAppMatch(wfShortcut, "firewall.cpl", wfShortcut.name, wfAliases)
    ).toBeGreaterThan(1000);
  });
});
