# Notes for coding agents

Read [CONTRIBUTING.md](.github/CONTRIBUTING.md) first for setup and the checks. This page lists the rules a change must keep that the code does not make obvious.

Keep the repository root to what a visitor or a tool needs there: source in `src/`, tests in `tests/`, scripts and tool configuration in `tools/`, documents in `docs/`.

## Before you call a change done

Run what CI runs (`.github/workflows/ci.yml`), in this order, and get exit code 0 from each:

```bash
npm ci
npm run lint                         # eslint (with and without dev typings) and stylelint, zero warnings allowed
npm test                             # tests/run-tests.mjs
node tools/docs-sync.mjs --check   # README version facts match manifest.json
npm run build                        # styles.css, tsc, main.js
git diff --exit-code -- styles.css manifest.json
```

Add or update a test in `tests/` for every behaviour change. `tests/run-tests.mjs` runs only the names in its `testNames` list: a new `tests/<name>.test.ts` must be added there or it never runs.

## Generated or shared files: do not edit by hand

- `styles.css` is built by `src/styles/build.mjs`. Edit `src/styles/plugin.css`, run `npm run styles`, commit both.
- `src/styles/apple-kit.css`, `src/styles/ap-helpers.css` and `src/styles/ap-signature.css` are the same file in several plugins. Put plugin rules in `src/styles/plugin.css`.
- `src/vendor/rex-ai-kit/` is generated from the upstream rex-ai-kit library ("Do not edit here"). Describe a needed change in an issue instead.
- Text between `<!-- DOCS-SYNC:START … -->` and `<!-- DOCS-SYNC:END -->` in the READMEs is written by `node tools/docs-sync.mjs`.
- `main.js` is a build output and is not committed.

## Releases belong to the maintainer

Do not change `version` in `manifest.json`, `package.json`, `package-lock.json` or `versions.json`, and do not create or push tags. A pushed tag starts `.github/workflows/release.yml`.

## Speed

- `onload` stays under 50 ms (see CONTRIBUTING). The only network call near startup, the Japanese holiday refresh, waits for `onLayoutReady`; the saved holidays are used until then. Anything new that reads many files, calls the network or renders does the same or runs on first use.
- Calendar sync runs only from a command or a button, never on startup or from a vault event.
- Register events, DOM listeners and intervals with `registerEvent`, `registerDomEvent` and `registerInterval`.
- No `:has()` on large containers; scope CSS to the plugin's own classes.

## User data

- Shifts, stores and settings live in the plugin's `data.json`. Data from every earlier version must still load: change `loadDataStore`, `migrateAiSettings` or `migrateIncomeAlerts` together with a case in `tests/migration.test.ts`.
- Notes the plugin writes (pay note, work-hours declaration, `.ics` export) go through `writeVaultFile` in `src/main.ts` (`vault.process` / `vault.create`). On rewrite, `mergePayNote` keeps the user's lines under *Notes*, and `mergeDeclarationNote` returns `null` when the user edited a line the plugin wrote, so a new note is saved instead. Keep both guarantees.
- macOS Calendar sync runs `/usr/bin/osascript` through `execFile` with an argument list (`src/shell.ts`), never a shell string; user text is passed as arguments, not spliced into the script. It touches only events whose description carries `JWS_SHIFT_ID:`.
- AI rosters are shown in a review step before shifts are saved. API keys live in Obsidian's Keychain (`app.secretStorage`); never write one to `data.json`, a note or a log.

## Interface

- Desktop only (`isDesktopOnly: true`). Colours, radii and spacing come from Obsidian's CSS variables. Respect `prefers-reduced-motion`.
- Do not open a modal or a welcome screen on startup or after an update. Put help in empty states, buttons, commands or settings.
- If you add an Enter-to-submit field, ignore Enter while an input method is composing (`event.isComposing`, Safari's `keyCode` 229); Japanese and Chinese input confirm with Enter.

## Languages

- The interface follows Obsidian's language through `tr('English', '中文', '日本語')` in `src/i18n.ts`: Chinese for Chinese, Japanese where a Japanese string is given, English otherwise. Give every new string English and Chinese, and Japanese where the surrounding strings have it. Strings of the shared AI layer live in `src/vendor/rex-ai-kit/i18n.ts`.
- The READMEs and `docs/troubleshooting*.md` exist in English, Chinese and Japanese. Change all three together.

## Never commit

`data.json`, real shift times, store names, wages or API keys. Use made-up data in tests and screenshots.
