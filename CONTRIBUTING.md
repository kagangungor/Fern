# Contributing to Fern

Thanks for wanting to help. Bug reports, ideas, translations and pull requests are all welcome.

## Before you start

- **Found a bug?** Open an [issue](https://github.com/kagangungor/Fern/issues/new/choose) with the bug form. The version, your Windows build, and **Copy Diagnostics** from Settings > About make a big difference.
- **Have a question or an idea?** Start a [discussion](https://github.com/kagangungor/Fern/discussions) first, or a feature request if it is concrete.
- **Want to send a pull request for a new feature?** Please open an issue or discussion first so we can agree on it before you spend time on it. Bug fixes, translations and documentation fixes can go straight to a pull request.
- **Security problem?** Do not open an issue. Report it privately in the [Security tab](https://github.com/kagangungor/Fern?tab=security-ov-file#).

## Setting up

You need [Rust](https://rustup.rs/) and [Bun](https://bun.sh/), on Windows.

```bash
git clone https://github.com/kagangungor/Fern.git
cd Fern
bun install
bun run tauri dev
```

Useful checks before you push:

```bash
npx tsc --noEmit
cd src-tauri && cargo test --bin fern
```

To try a release build, run `bun run tauri build --no-bundle`. The exe is `src-tauri/target/release/fern.exe`.

To look into memory or CPU use, start a dev build with `FERN_WEBVIEW_STATS=1` set (PowerShell: `$env:FERN_WEBVIEW_STATS=1; bun run tauri dev`). Every 5 minutes the log then gets `webview-stats:` lines with each window's memory, CPU and most re-rendered components. Debug builds only.

## Pull requests

- Keep one change per pull request. A small, focused change is reviewed much faster.
- Say what changed and why, and which Windows version and monitor setup you tested on.
- Test on a real build. Many things, like the dock, the taskbar and the tray flyout, behave differently in a dev server than in the real app.
- If you add or change a `fern-*` setting, document it in [SETTINGS.md](SETTINGS.md) in the same pull request.
- User-facing text goes in `src/locales/en.json`. Add the same keys to the other languages if you can; missing keys fall back to English.
- Keep code comments to a minimum. Match the style of the code around your change.
- Do not commit generated files, build output or your own settings.

## Translations

Translations live in `src/locales/<code>.json`. To add a language, add the file, list it in `src/i18n.ts`, and add it to `LOCALES` in `src-tauri/src/i18n.rs` so the tray menu is translated too. A partial translation is fine.

## License

Fern is licensed under the [GPLv3](LICENSE). By sending a pull request you agree that your contribution is released under the same license. Fern is a fork of [Nectar](https://github.com/kua8/Nectar) by kua8, which began as a fork of [Bloom](https://github.com/SehajveerSingh2005/bloom) by Sehajveer Singh. Fern split from Nectar in 2026, has been modified since, and is distributed under the GPLv3. Some code is adapted from these projects.
