<p align="right"><a href="README.zh.md">中文</a> · <a href="README.ja.md">日本語</a></p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/hero-dark.png">
  <img src="assets/readme/hero-light.png" width="100%" alt="Japan Work Secretary: stay under 28 hours in any 7 days, with pay worked out like your payslip. A time card for 11/23 to 11/29 shows 27 of 28 hours, the bar chart of those 7 days and a 1 h left stamp.">
</picture>

<p align="center"><a href="https://community.obsidian.md/plugins/japan-work-secretary"><b>Install from Obsidian</b></a> · <a href="https://rexxall.github.io/#japan-work-secretary">See how it works</a></p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/demo-dark.svg">
  <img src="assets/readme/demo-light.svg" width="100%" alt="Three steps in Japan Work Secretary: the busiest 7 days hold 27 of 28 hours; a 2-hour shift is flagged as 29 hours before it is saved; a 1-hour shift fits at exactly 28 hours.">
</picture>

## Start in three steps

1. Install **Japan Work Secretary** from *Settings → Community plugins → Browse*, enable it and run **Japan Work Secretary: Open dashboard** to open the dashboard.
2. Open **Settings → Japan Work Secretary** and set your stores and their hourly rates under **Stores and hourly rates**, at the top.
3. Double-click a day to add a shift.

Want to look first? Click **Load a sample week** on the empty dashboard.

**Needs** Obsidian <!-- DOCS-SYNC:START min -->1.13<!-- DOCS-SYNC:END --> or later on desktop; Calendar sync uses macOS Calendar. **Costs** The plugin is free. AI roster reading is optional, uses your own key and is billed by your provider.

## Everything else

<details>
<summary><b>Use it from your AI agent</b></summary>

[`skills/japan-work-secretary/`](skills/japan-work-secretary/) contains instructions for using this plugin from an agent.
Copy the whole folder into `~/.claude/skills/` for Claude Code or `~/.codex/skills/` for Codex.
In Obsidian desktop, enable **Settings → General → Command line interface**.

</details>

<details>
<summary><b>Something not working?</b></summary>

Something not working? [Copy a fix-it prompt](docs/troubleshooting.md) for your AI assistant.

</details>

<details>
<summary><b>Every feature</b></summary>

**Track part-time shifts in Japan: see your pay by time band and get warned before a week goes over the 28-hour student limit.**

<img src="docs/screenshots/hero.jpg" width="900" alt="December dashboard: hours and estimated wage, the busiest 7 days at 27 of 28 hours, income against the same days of last period, and the shift calendar">

- **Works out your pay the way a Japanese payslip does:** morning, day, evening and late-night rates per store, overtime, holiday bonus and breaks you actually took.
- **Checks every 7-day window as you add shifts,** and tells you before you save if a shift pushes a week over 28 hours (8 hours a day during your school's long vacation).
- **Keeps the schedule in your vault,** syncs it to macOS Calendar or exports .ics, and can read a roster from a message or a photo.

**Adding a shift**

<img src="docs/screenshots/quick-add.jpg" width="900" alt="Add-shift dialog: four usual-shift chips, a date field, estimated pay, break confirmation and the busiest 7-day total before saving">

Double-click a day or press **Add shift**. Your usual shifts sit above the form as chips: one tap fills store, times and break, and the form already starts from the shift you usually work on that weekday. The date field takes any day. Before saving, the dialog shows pay, break confirmation and the busiest 7-day total including this shift.

**Time card overview**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/timecard-dark.jpg">
  <img src="assets/readme/timecard-light.jpg" width="600" alt="Time card for 12/3 to 12/9: 27:00 of 28 h, stamped 1:00 left, today can still take 1 h, the five shifts of those days, and this month's ¥64,890 split into worked and ahead">
</picture>

*Settings → Japan Work Secretary → Overview look → Time card.* The busiest 7 days in h:mm out of 28 h, a stamp with what is left, how long the selected day can still take, each shift of those days, and this month's pay split into worked and still ahead. Pick a day in the calendar and the card answers for that day. The cards stay the default.

**Schedule, pay and limits**

- **Month and week views,** one colour per store; recurring shifts and weekly templates. In a sidebar 380 px wide or less, each shift shows its start hour in the store colour, under short weekday names.
- **Wage bands with start dates:** when your rate goes up, add a band from that date; earlier shifts keep the old rate.
- **Breaks you actually took.** Each shift's break is *Not confirmed* or *Confirmed*. Until you confirm it, nothing is deducted: the shift counts as scheduled toward the 28 hours, and the hours and pay with the break deducted are shown beside it (your planned break, or the legal minimum). The law says the employer must give a 45-minute break for work over 6 hours and a 60-minute break for work over 8 hours ([Labour Standards Act art. 34](https://laws.e-gov.go.jp/law/322AC0000000049#Mp-Ch_4-At_34)); that is not proof you had one.
- **Late night is 22:00–05:00** ([art. 37](https://laws.e-gov.go.jp/law/322AC0000000049#Mp-Ch_4-At_37-Pr_4)), counted minute by minute, so a 21:00–06:00 shift splits into evening, late-night and morning rates.
- **Overtime** over 8 hours a day or 40 a week, the store's Sunday and holiday bonus by calendar day, the statutory rest day premium (off until you name the day), commuting allowance once a day per store, and a payroll month starting on any day. A week that runs across two months keeps its overtime, paid in the month the hours over 40 were worked. Paid leave is paid at the base rate for the hours scheduled that day and never counts as overtime; your workplace may calculate it another way.
- **28 hours in any 7 days,** with the busiest window marked on the calendar. **Long vacations** from your school's calendar are checked at 8 hours a day; a week mixing term and vacation days is marked *Needs checking* and held to 28 hours with all its hours, because the official page does not say how such a week is counted.
- **Income alert lines,** monthly or yearly. New installs get three for 2026, all off, for a student aged 19–22 whose parent claims them: health insurance dependant (under ¥1.5M a year), parent's tax deduction (¥1.59M) and own income tax (¥1.78M). Settings link the National Tax Agency and Japan Pension Service pages; alerts you saved are never changed, and untouched pre-2026 defaults get a *Use current amounts* button. The plugin does not decide tax.
- **Income against last period:** while a period is under way, it is compared with the same number of days of the previous one.

<img src="docs/screenshots/settings-limits.jpg" width="900" alt="Settings: the three 2026 income alerts with links to the official pages, and the long-vacation dates">

**Calendar and pay notes**

- **Sync to macOS Calendar** from the ⋯ menu (*Sync new and changed shifts*, *Sync the period shown*): smart sync writes only changed shifts, events carry a hidden marker and are updated in place, and events for deleted shifts are removed. To have each shift go to Calendar as you save it, turn on **Settings → macOS Calendar → Add shifts to macOS Calendar**; it is off for a new install and stays on if you used it before.
- **Export .ics** for Google Calendar, Outlook or a phone, one file per period (`Shifts <start> to <end>.ics`).
- **Deadline view for Bases.** In a base of application notes (entry sheets, interviews, a residence card renewal), switch the view to *Deadlines*: overdue, today, this week, next week and later, each with the working days left, skipping weekends and Japanese public holidays. Pick a checkbox property such as `submitted` to hide what is done. With Bases turned off nothing changes.
- **Save pay note:** a Markdown note with every shift, totals by store and overtime, to check against your payslip (給与明細). Saving it again rewrites the tables and keeps what you wrote under `## Notes`.
- **Hours at other workplaces for one employer:** run *Save hours at other workplaces for one employer*, pick the store and a week or a month. The note is a Japanese sheet (他の勤務先での勤務時間) with this store's shifts, the hours at every other workplace day by day, the busiest 7 days against 28 hours and long-vacation days over 8 hours, and no pay. It fits on one A4 page when printed. Saving it again keeps the name and notes you added; if you corrected a line the plugin wrote, the sheet goes into a numbered copy instead.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/bases-dark.png">
  <img src="assets/readme/bases-light.png" width="100%" alt="The Deadlines view in a base: an internship report one day late, a web test due tonight, an entry sheet due on Sunday with only days off left, and later deadlines with the working days left.">
</picture>

**Start here, step by step**

1. Install and enable **Japan Work Secretary** and run **Japan Work Secretary: Open dashboard** to open the dashboard.
2. On an empty dashboard, click **Load a sample week** to add five made-up shifts at *Sample store*. They show hours, estimated pay and the 28-hour check. They are never synced or exported, and **Remove samples** deletes them.
3. Open **Settings → Japan Work Secretary** and set your stores and their hourly rates, then double-click a day to add a real shift.
4. Optional: to read rosters from text or photos, open **AI for reading schedules → AI service**, pick a provider and a key, and click **Check**.

</details>

<details>
<summary><b>Reading a roster with AI</b></summary>

<img src="docs/screenshots/read-shifts.jpg" width="900" alt="Check list of three shifts read from selected text: hours and pay on each row, one row with its hours after the break, and two rows that would go over 28 hours in 7 days">

*Shifts the AI found open in a check list. Fix a date or time, untick a row, see which rows would break the 28-hour rule, weekly shifts included. A row that overlaps a shift you already have at the same store starts unticked, so you choose; nothing is deleted. Nothing is saved until you press Save.*

- **Progress, Cancel and Retry.** While a roster is read, a notice shows the step; *Cancel* drops the reply. On failure it says why (no key, key rejected, out of balance, model not found, no reply in time) and offers *Retry*, or *Open settings* when the key is missing or rejected.
- With several images, the ones that worked still reach the check list; the notice names the ones that did not.

<img src="docs/screenshots/ai-settings.jpg" width="900" alt="AI service settings: OpenAI as provider, an API key row with Link and Check buttons, and the model picker on gpt-6-luna with recommended models first">

- **Providers:** OpenAI (default, `gpt-6-luna`), Anthropic, Gemini, DeepSeek, OpenRouter, Qwen, Kimi, Zhipu, SiliconFlow, Ollama, LM Studio, any OpenAI-compatible server, and Claude Code, Codex or Gemini through Antigravity (agy) on this computer. These three read text only; for roster photos, pick an API provider and a model that reads images.
- **One key for every plugin:** the key is picked from *Settings → Keychain* under a shared name, so a key saved once serves every plugin that uses this provider.
- **Check** asks the provider which models the key can use (free) and shows the balance where the provider reports one. The model menu puts recommended picks first.

</details>

<details>
<summary><b>What it needs, where your data goes, what the plugin touches</b></summary>

| | |
|---|---|
| Obsidian | 1.13 or later, desktop only |
| Calendar sync | macOS Calendar. The .ics export works anywhere. |
| The plugin | Free, MIT licence. No account, no server of ours. |
| AI for rosters | Optional. Your own key; you pay your AI provider for what you send. A roster photo can use a few thousand tokens; usage depends on the model and image size. Everything else works without it. |

| What | Sent to | When |
|---|---|---|
| The selected text or the images in the open note | The AI service you chose | Only when you run *Read shifts from selected text* or *Read shifts from images in the current note* |
| The names in *My name on the roster*, if set | The AI service you chose, with the text or images | Each time a roster is read. A photo of a whole-store roster carries your coworkers' names too, set or not |
| A model list request, and a balance request where the provider has one | The AI service | Only when you click **Check** or refresh the model list |
| Shift events | Your local macOS Calendar (AppleScript) | When you sync |
| Public holiday download | `holidays-jp.github.io` | After startup when the weekly cache is due for refresh |
| Yen-to-yuan rate request | `frankfurter.dev`, with `exchangerate-api.com` as fallback for the live rate | On dashboard open, limited to once an hour per view; once payday arrives, the rate for that day is fetched and cached |

- **The API key** lives in Obsidian's Keychain on this device. The plugin's settings keep only its name, so the key does not sync: on a new device, choose it again.
- **Shifts, stores, wages and settings** stay in the plugin's `data.json` in your vault.

#### What the plugin touches

- **Programs** (the directory's "Shell Execution" note): `osascript` on macOS, only to add, update and remove your shift events in Calendar: when you add, edit or delete a shift with **Add shifts to macOS Calendar** on, and when you sync from the ⋯ menu. The AppleScript is fixed in the plugin; shift details are passed to it as arguments, never built into a command. If you choose Claude Code, Codex or Antigravity as the AI service, the `claude`, `codex` or `agy` program on this computer runs only when you read a roster; **Check** just looks for it. agy saves each conversation in `~/.gemini/antigravity-cli`; the plugin deletes the one a roster made (only that one, by its id) as soon as the answer is in, and agy uses an empty folder `rex-ai-kit-agy` in the system temporary folder as its working folder. No program other than these is started.
- **Clipboard: write only.** **Copy text** in the export window copies the schedule text. It never reads the clipboard.
- **Network: three kinds of request, nothing else.** The AI service at the address in your settings, only when you read a roster, click **Check** or refresh the model list; `holidays-jp.github.io` for public holidays; `frankfurter.dev`, or `exchangerate-api.com` if that fails, for the exchange rate. No analytics, no server of ours. *Report a problem* and *Suggest a feature* at the end of settings open a GitHub issue form in your browser with the plugin version, Obsidian version and system filled in.

</details>

<details>
<summary><b>Install by hand, and upgrading</b></summary>

**From Obsidian:** Settings → Community plugins → Browse, search for **Japan Work Secretary** and enable it. [PKMer](https://pkmer.cn/Pkmer-Docs/00-%E5%85%B3%E4%BA%8E/pkmer%E7%A4%BE%E5%8C%BAfaq/) also automatically syncs plugins listed in the official directory.

**Manually:** download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/Rexxall/japan-work-secretary/releases/latest) into `<vault>/.obsidian/plugins/japan-work-secretary/`, reload Obsidian and enable the plugin.

**Checking a download:** from 1.7.1 on, GitHub Actions builds the release files and signs where they came from. Check one with `gh attestation verify main.js --repo Rexxall/japan-work-secretary`.

**From 1.4.x:** your Gemini key and settings carry over; Gemini is now one of the services under *AI for reading schedules*. A key kept in the macOS Keychain by versions before 1.4.0 is no longer read: choose or enter it again under *AI for reading schedules*, then delete the Keychain entry (service `obsidian-japan-work-secretary`).

</details>

<details>
<summary><b>How it works</b></summary>

- **28-hour check:** the Immigration Services Agency's page on work permission for students says "１週について２８時間以内（教育機関の長期休業期間にあっては、１日について８時間以内）" ([source](https://www.moj.go.jp/isa/applications/procedures/nyuukokukanri07_00003.html), checked 2 November 2026). It does not say which day a week starts, so for the selected day the plugin looks at all seven 7-day windows that include it and reports the largest. Paid leave is not counted.
- **Wage bands:** each store keeps rate tables with an `effectiveFrom` date; a shift uses the newest one that started on or before its date.
- **Calendar sync:** a shift's fingerprint covers only what appears in the event, so changing a wage does not rewrite your calendar. AppleScript receives values as arguments, so store names with quotes are safe.
- **AI requests** to an API provider go through Obsidian's `requestUrl`, with the key in a header, never in the URL. Claude Code, Codex and Antigravity run on this computer with your own sign-in; no key is involved.

</details>

<details>
<summary><b>Limits</b></summary>

- The interface uses Chinese when Obsidian is set to Chinese, and English otherwise.
- Rules about hours and income are for reference only. Check your school and the official pages linked in the dashboard (ⓘ).
- Calendar sync works with the macOS Calendar app only; on Windows and Linux shifts are saved without trying to sync.

</details>

<details>
<summary><b>Development and changelog</b></summary>

```bash
npm install
npm run build
npm test      # 28-hour windows, vacations, wages, calendar sync planning, pay notes, .ics, AI replies, migration
```

`styles.css` is generated: edit `src/styles/plugin.css` and run `npm run styles`.

**1.9.1–1.9.2:** *Report a problem* and *Suggest a feature* at the end of settings; modals keep readable text in dark themes; the interface styles 1.9.1 dropped are back.

**1.9.0:** twelve AI providers built in, with the key picked from Obsidian's Keychain and shared by every plugin; **Check** lists the models the key can use.

**1.8.0:** a *Deadlines* view for Bases with working days left, skipping weekends and Japanese holidays; the holiday list is refreshed after Obsidian has started.

**1.7.0:** every shift has a break status; until it is confirmed, hours and pay are shown both with and without the break, and mixed vacation weeks are marked *Needs checking*.

**1.6.0:** no findings left in the community directory's review: typed moment and shell calls, no `!important`, `all` or `:has()` in the styles, the same look.

**1.5.0:** AI for reading rosters with Chinese and other service presets, a model list and a test that names the problem; progress with Cancel and Retry; a sample week for an empty dashboard; pay figures stay inside their card at any width. Full history in [CHANGELOG.md](CHANGELOG.md).

</details>

Issues: [Open an issue](https://github.com/Rexxall/japan-work-secretary/issues/new/choose). Build and maintenance: [CONTRIBUTING.md](.github/CONTRIBUTING.md). MIT licence.
