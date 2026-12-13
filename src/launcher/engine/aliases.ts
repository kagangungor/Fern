import type { SearchApp } from "../types";
import { isSharedHostWithArgs } from "./apps";
import { normalizeTurkish } from "./fuzzy";

interface AliasGroup {
  exes: readonly string[];
  names: readonly string[];
  aliases: readonly string[];
}

const ALIAS_GROUPS: readonly AliasGroup[] = [
  {
    exes: ["cmd.exe"],
    names: ["command prompt", "komut istemi"],
    aliases: ["cmd", "command prompt", "komut istemi", "terminal", "dos"],
  },
  {
    exes: ["powershell.exe", "pwsh.exe"],
    names: ["windows powershell", "powershell", "powershell 7"],
    aliases: ["powershell", "ps", "pwsh", "shell"],
  },
  {
    exes: ["wt.exe", "windowsterminal.exe"],
    names: ["windows terminal", "terminal"],
    aliases: ["wt", "terminal", "windows terminal"],
  },
  {
    exes: ["calc.exe", "calculatorapp.exe"],
    names: ["calculator", "hesap makinesi"],
    aliases: ["calc", "calculator", "hesap makinesi", "hesap"],
  },
  {
    exes: ["notepad.exe"],
    names: ["notepad", "not defteri"],
    aliases: ["notepad", "not defteri", "np"],
  },
  {
    exes: ["mspaint.exe"],
    names: ["paint"],
    aliases: ["mspaint", "paint", "pbrush"],
  },
  {
    exes: ["mstsc.exe"],
    names: ["remote desktop connection", "uzak masaustu baglantisi"],
    aliases: ["mstsc", "rdp", "remote desktop", "uzak masaüstü"],
  },
  {
    exes: ["regedit.exe"],
    names: ["registry editor", "kayit defteri duzenleyicisi"],
    aliases: ["regedit", "registry", "registry editor", "kayıt defteri"],
  },
  {
    exes: ["control.exe"],
    names: ["control panel", "denetim masasi"],
    aliases: ["control", "control panel", "denetim masası"],
  },
  {
    exes: ["explorer.exe"],
    names: ["file explorer", "dosya gezgini"],
    aliases: ["explorer", "file explorer", "dosya gezgini", "gezgin"],
  },
  {
    exes: ["snippingtool.exe", "screenclippinghost.exe"],
    names: ["snipping tool", "ekran alintisi araci"],
    aliases: ["snip", "snipping", "snippingtool", "ekran alıntısı", "screenshot"],
  },
  {
    exes: ["systemsettings.exe"],
    names: ["settings", "ayarlar"],
    aliases: ["settings", "windows settings", "ayarlar", "ms-settings"],
  },
  {
    exes: ["magnify.exe"],
    names: ["magnifier", "buyutec"],
    aliases: ["magnify", "magnifier", "büyüteç"],
  },
  {
    exes: ["code.exe"],
    names: ["visual studio code"],
    aliases: ["code", "vscode", "vs code", "vsc"],
  },
  {
    exes: ["devenv.exe"],
    names: ["visual studio"],
    aliases: ["devenv", "visual studio", "vs"],
  },
  {
    exes: ["winword.exe"],
    names: ["word", "microsoft word"],
    aliases: ["winword", "word"],
  },
  {
    exes: ["excel.exe"],
    names: ["excel", "microsoft excel"],
    aliases: ["excel", "xls"],
  },
  {
    exes: ["powerpnt.exe"],
    names: ["powerpoint", "microsoft powerpoint"],
    aliases: ["powerpnt", "ppt", "powerpoint"],
  },
  {
    exes: ["msedge.exe"],
    names: ["microsoft edge", "edge"],
    aliases: ["msedge", "edge"],
  },
  {
    exes: ["chrome.exe"],
    names: ["google chrome", "chrome"],
    aliases: ["chrome"],
  },
  {
    exes: ["firefox.exe"],
    names: ["mozilla firefox", "firefox"],
    aliases: ["firefox", "ff"],
  },
  {
    exes: ["discord.exe"],
    names: ["discord"],
    aliases: ["discord", "dc"],
  },
  {
    exes: ["telegram.exe"],
    names: ["telegram", "telegram desktop"],
    aliases: ["telegram", "tg"],
  },
  {
    exes: ["whatsapp.exe"],
    names: ["whatsapp"],
    aliases: ["whatsapp", "wp"],
  },
  {
    exes: ["photoshop.exe"],
    names: ["adobe photoshop", "photoshop"],
    aliases: ["photoshop", "ps"],
  },
];

const BY_EXE = new Map<string, readonly string[]>();
const BY_NAME = new Map<string, readonly string[]>();

for (const group of ALIAS_GROUPS) {
  for (const exe of group.exes) {
    BY_EXE.set(exe.toLowerCase(), group.aliases);
  }
  for (const name of group.names) {
    BY_NAME.set(normalizeTurkish(name).trim(), group.aliases);
  }
}

export function getBuiltinAppAliases(
  app: Pick<SearchApp, "name" | "executable" | "args">,
  localizedName?: string
): string[] {
  const out = new Set<string>();
  const add = (list: readonly string[] | undefined) => {
    if (!list) return;
    for (const item of list) out.add(item);
  };

  if (app.executable && !isSharedHostWithArgs(app)) {
    add(BY_EXE.get(app.executable.trim().toLowerCase()));
  }
  add(BY_NAME.get(normalizeTurkish(app.name).trim()));
  if (localizedName && localizedName !== app.name) {
    add(BY_NAME.get(normalizeTurkish(localizedName).trim()));
  }

  return Array.from(out);
}
