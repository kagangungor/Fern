export interface AppChoice {
  name: string;
  path: string;
}

export function resolveDefaultAppValue(choices: AppChoice[], value: string): string {
  const trimmed = value.trim();
  if (!trimmed || trimmed === "default") return "default";
  const matched = choices.find((choice) => choice.path.toLowerCase() === trimmed.toLowerCase());
  return matched ? matched.path : trimmed;
}

/** The programs to choose from: the installed ones, and the picked one when it isn't among them. */
export function defaultAppOptions(
  choices: AppChoice[],
  value: string,
  t: (key: string) => string,
): { value: string; label: string }[] {
  const resolved = resolveDefaultAppValue(choices, value);
  const options = choices.map(({ name, path }) => ({
    value: path,
    label: /\\cmd\.exe$/i.test(path) ? t("launcher.tool.cmd") : name,
  }));
  if (resolved !== "default" && !choices.some((choice) => choice.path.toLowerCase() === resolved.toLowerCase())) {
    options.push({ value: resolved, label: resolved.replace(/^.*[\\/]/, "").replace(/\.[^.]+$/, "") });
  }
  return options;
}
