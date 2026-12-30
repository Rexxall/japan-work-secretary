# Changelog

## 1.12.0

- **The overview starts with hours, pay and hours left**, in larger figures that grow with the sidebar. Stores saved by early versions each get a colour of their own again instead of grey.
- **Several devices keep one set of shifts.** What each device added, changed or deleted is merged when `data.json` syncs, also when the file arrives late. Update the plugin on every device.
- A data file that cannot be read is never overwritten, and Calendar is left alone until it can be read.
- Calendar sync leaves your personal events, custom titles and notes alone. An event with notes is no longer deleted with its shift; you are told which one. When the day of a weekly shift changes, its event moves and keeps the notes.
- Calendar dates near the end of a month are set correctly, and old events of a changed weekly shift are cleared.
- The roster review stays open while Calendar syncs, and a row whose times cannot be read cannot be ticked.
- A sample shift moved to a real store is a real shift: it syncs, and *Remove samples* leaves it.
- Recommended models are up to date: Claude Sonnet 5.6, Claude Opus 5.6 and GPT-6.2 Sol. When a service lists a newer version of a recommended model, that one is recommended instead. A model you already chose stays as it is.

## 1.11.1

- Fixed: the check list for AI-read rosters now counts weekly shifts and splits night shifts at midnight in the 28-hour check.
- Fixed: a roster row that overlaps a shift you already have is marked. At the same store it starts unticked, so you choose; nothing is deleted.
- Fixed: a roster without a year is read as the dates closest to today, so a January roster read in December lands in January next year. Dates more than half a year away ask you to check the year.
- Fixed: adding a night shift also checks the 7 days, and the 8-hour long-vacation limit, of the next day.
- Fixed: exactly 28 hours is no longer reported as over.
- Fixed: adding a shift now notices overlaps with night shifts from the day before and with weekly shifts.
- Fixed: opening one day of a weekly shift and closing the form no longer adds an extra shift.
- Changed: overtime in a week that runs across two months is no longer lost, and is paid at the rate of the day it was worked.
- Changed: paid leave is paid for the hours scheduled that day instead of a fixed 8, and no longer counts toward overtime.
- Changed: the daily commuting allowance is added once a day per store.
- Fixed: .ics files write a 24:00 end as midnight of the next day.
- Fixed: AI settings from before 1.9.0 are kept when updating, stores saved without wage bands keep their own rates, and a new wage band starts on today's local date.

## 1.10.1

- **A shift of zero hours at midnight stays zero.** Editing a saved 24:00–00:00 shift turned it into a 24-hour shift with pay. Such a shift no longer hides a full-day shift in the roster review either.
- **Long vacations: a night shift over 8 hours is flagged,** on the date it starts, in the add-shift check and on both time cards, also when each calendar day stays under 8 hours.
- That warning no longer hides the 7-day total and the note about a week that is only partly vacation. The time card shows how far over the shift is and how far over the day is.
- In a narrow pane the header buttons move under the title.
- **Errors from Claude Code, Codex and Antigravity (agy) no longer show keys or passwords** that the program printed. An agy run that ends without a full answer now fails with a clear message instead of being used.

## 1.10.0

- Weekly overtime over 40 h is counted for a week that runs across New Year (it was split into two half-weeks and lost).
- With pay months starting on the 1st, the previous month compared on the income card and the *Next work month* of a saved template run to the real end of their month (29–31 days were cut to 28 or 30).
- Saving a pay note again keeps properties you added (`actual_pay`, tags) and anything you wrote above *Notes* (moved under it); with sample shifts still shown, the note's estimated pay keeps the real shifts' overtime.
- The time card, the 7-day card and the add-shift check count a night shift that started the day before their earliest week, on the days it was worked; on a long-vacation day the add-shift check counts the whole day, with the shifts already there.
- On the hours sheet, weekly shifts at a store you removed count as that store's, not as the first store's or this employer's.
- A shift at a store you removed from settings keeps the pay it was saved with: editing its date, times or break, or marking it as paid leave, asks you to add the store back first instead of working the pay out from another store's rate.
- Settings say plainly that the names under *My name on the roster* are sent to the AI service with the roster, to find your rows.
- An hours sheet is not overwritten when you corrected one of its hours properties (`other_hours`, the period); a `$$` in a property you added stays `$$`; a numbered copy saved again keeps its own classes. The sheet says how breaks were counted: confirmed breaks are taken off, days with an unconfirmed break count as scheduled.
- Weekly shifts saved by 1.9.2 past midnight (22:00–25:00) are read as 22:00–01:00, like one-off shifts, so their days are paid.
- **The hours sheet counts hours on the day they were worked.** A night shift 22:00–06:00 is 2 h on its date and 6 h the next day (also into the next month's sheet), so a long-vacation day with a night shift before it shows its real total and *over 8 h* when it is. The busiest 7 days are taken from every week that touches the sheet's term days, so a busy week that started a few days before the sheet is never left out; a week that reaches the sheet only through its vacation days is shown when it is over 28 h. The note at the bottom of the sheet says this. The dashboard's time card counts a night shift on its days the same way.
- **The shift forms show what they save.** A shift starting at `24:00` opens as `00:00` on the next date (the same moment), `00:00–00:00` is saved as the whole day `00:00–24:00`, and the add dialog's pay and 7-day check count the same times it saves. On a long-vacation day in a week that is not all vacation, the time card answers with whichever is smaller: the 8-hour day or what is left of the 28 hours; a week over 28 h shows that first.
- **Antigravity (agy) answers come back whole, and leftovers are shown.** The full answer from agy's final line is used instead of the pieces streamed before it; an answer that arrives just before the time limit is kept even if cleanup runs past it; and when agy keeps a copy of a request (no conversation id came back, or deleting it failed), a notice says so with the command to remove it, instead of only the developer console.
- **Night shifts saved by 1.9.2 as `22:00–25:00` are paid again.** They are read as `22:00–01:00` on load, so their hours and pay are counted instead of showing NaN; reading the same roster again finds them instead of adding a second one.
- A usual-shift chip or an edited shift with `24:00` or `25:00` shows `00:00` or `01:00` in the time field instead of an empty one, and a shift is never saved with an empty date or time (the dialogs and the records page ask for it). The hours sheet does not reuse the last period when its date field is emptied.
- A roster row with both times past midnight and the end first (`26:00–25:00`) is flagged and starts unticked, instead of becoming a 23-hour shift.
- Two stores whose names only differ in characters a file name cannot hold (`A/B`, `A-B`) get separate hours sheets.
- The hours sheet adds hours to the minute: six shifts of 4 h 40 min make 28 h, not 28.02 h over the limit.
- Saving a pay note again keeps a table you wrote in it, also in notes from 1.9.2 and notes saved with Windows line endings.
- The Deadlines view takes a note property as the deadline only when it is clear: the only date there, or one named like a deadline (`due`, 締切, 截止…); otherwise it asks, as before.
- **Antigravity (agy) on this computer, safer:** only agy's own cleanup command removes the conversation a request made, so the plans and other files agy keeps are no longer deleted; pressing Cancel while that cleanup runs now cancels; and a run that stops early (an error exit, or no final answer) is reported as a failure instead of being used as a complete answer. Picking a listed model also closes the box of a model typed earlier, so typing there can no longer change it.
- **macOS Calendar has a switch.** *Settings → macOS Calendar → Add shifts to macOS Calendar* decides whether saving, changing or deleting a shift also changes Calendar. It is off for a new install, so the first shift no longer asks for Calendar access or writes into a calendar named “Work” without being asked; if you have used the plugin before, it stays on and nothing changes. The add-shift dialog says which way it is set. Syncing from the ⋯ menu and exporting .ics from the share window work either way.
- **Stores and hourly rates come first in settings,** under that name (it was *Wage bands by store*, halfway down the page).
- The Deadlines view for Bases finds the deadline property in the notes themselves, so a new base with only the file name column shows the deadlines instead of asking you to choose the property.
- **Hours at other workplaces, for one employer.** Run *Save hours at other workplaces for one employer*, pick the store, a week or a month, and whether to write the other workplaces' names: the note is a Japanese sheet with this store's shifts, the hours at every other workplace day by day, the busiest 7 days against 28 hours and long-vacation days over 8 hours, with no pay anywhere. It is laid out to fit one A4 page; notes you add below it can run onto a second. Shifts that kept their pay at a store not in your settings (a store you removed, or a name read from a roster that matches none of yours) count as another workplace, as they do for pay; a shift with no store name counts for your first store. Saving again updates the hours and keeps the name and notes you added; if you corrected a line the plugin wrote, the sheet goes into a numbered copy instead, and saving again updates that copy.
- **AI model picker.** A model you pick from the list is saved, so requests use the model the menu shows (*Check* asks the provider which models the key can use, or looks for the program on this computer; it does not try the model). With no model chosen the menu says *Choose a model*; for Claude Code, Codex and Antigravity on this computer it says *Use the CLI's default*, and the program keeps choosing its own model as before. Opening settings never changes a saved model. Gemini through Antigravity (agy) on this computer is now one of the services that need no key (desktop only); agy saves each conversation in `~/.gemini/antigravity-cli`, and the plugin deletes the one a roster made as soon as the answer is in.
- **Only your shifts from a whole-store roster (optional).** Settings → AI for reading schedules → *My name on the roster*: with one or more names (comma separated: 漢字, カタカナ, romaji), reading a roster asks for that person's shifts only, shows the name read for each row in the review, and leaves rows with any other name unticked. Empty, as it starts, reads every shift as before.
- Times written past midnight, such as 22:00–25:00 or 23:00–26:30, become next-day times. Before, the review showed NaN hours and ¥0, and those shifts were missed by the 28-hour and 8-hour checks. Times that already worked, 24:00 included, are read as before. A row whose times cannot be a real shift (12:60, 47:00, start and end the same) is shown as read, marked, and starts unticked. A 22:00–25:00 shift saved earlier counts as already saved when the same roster is read again.
- **Time card overview (optional).** Settings → Overview look → Time card: the busiest 7 days in h:mm out of 28 h with a stamp saying how long is left, how long the selected day can still take, each shift of those days, and this month's pay split into worked and still ahead. Pick a day in the calendar and the card answers for that day. The original cards stay the default.
- **Adding a shift is quicker.** The dialog has a date field, so any day can be entered from it, and up to four usual shifts as chips above the form: one tap fills store, times and break. The form starts from the shift usually worked on that weekday. In Chinese the button now reads 记一班 instead of 加班次, which read as overtime.
- **Calendar capsules show the start hour.** In a sidebar 380 px wide or less, each capsule shows the shift's start hour in the store colour instead of a store name cut in half, and weekdays use one character. Hover still shows the whole shift.
- **Income compared fairly mid-month.** While a period is under way, the income card compares it with the same number of days of the previous one, not with the whole of it.
- **Income alerts follow the 2026 lines.** New installs get three alerts, all off, for a student aged 19–22 whose parent claims them: health insurance dependant (under ¥1.5M a year), parent's tax deduction (¥1.59M) and own income tax (¥1.78M). Settings say which year's rules they follow and link the National Tax Agency and Japan Pension Service pages. Saved alerts are never changed; when untouched old defaults (¥88,000 a month, ¥1.03M, ¥1.3M) are found, settings offer *Use current amounts*. The over / close / ok marks follow the interface language.
- Saving the same pay note again keeps what you wrote under `## Notes`; in older notes, every line the plugin did not write is kept.
- Shifts saved with pay at a store that is not in settings keep the pay and hours they were saved with instead of taking the first store's rates: shifts of a store you removed, and shifts read by AI from a roster whose store name matches none of yours. Changing your hourly rates later does not recalculate them; to have such a shift follow the rates, set its store to one of yours, or add the name as an alias of that store.
- `.ics` exports are named by period (`Shifts <start> to <end>.ics`), so a second export no longer overwrites the first.
- Calendar sync runs only on macOS; on Windows and Linux shifts are saved without a failed-sync notice each time. The dialog says the shift will be written to Calendar when saved, not that it already was.
- An income alert list you emptied stays empty after a restart.

## 1.9.2

- **The plugin looks right again.** 1.9.1 lost most of its interface styles when the feedback links were added, so panels, cards and buttons showed up unstyled. They are back.

## 1.9.1

- Settings end with two links, *Report a problem* and *Suggest a feature*. They open the GitHub issue form with the plugin version, Obsidian version and system filled in; nothing from your vault or settings is sent.
- Modals set their own text colour so dark themes keep them readable.

## 1.9.0

- **Twelve AI providers built in, one key for every plugin.** OpenAI, Anthropic and Gemini come first, then DeepSeek, OpenRouter, Qwen, Kimi, Zhipu, SiliconFlow, Ollama, LM Studio, Claude Code and Codex on this computer, and any OpenAI-compatible server. The key is picked from Obsidian's Keychain under a shared name, so a key saved once serves every plugin. **Check** lists the models it can use; the model menu puts recommended picks first. The default is OpenAI `gpt-6-luna`.
- Errors name the service and the next step. Photos sent to Claude Code or Codex, which read text only, are refused before the program runs.
- Your service, model and Keychain name are kept; a setup that never had a key starts on the new default.
- Provider names follow the interface language.
- Segmented controls show the chosen segment clearly in dark themes, and themes that ring every button no longer make the other segment look chosen.
- **Serif numbers** (on by default): this month's hours and wage on the dashboard are set in Didot italic, Georgia where Didot is not installed. Turn it off in settings.
- Settings groups: the rows' rounded ends are marked at most once per frame, and the watcher stops when the settings tab closes.

## 1.8.0

- **Deadline view for Bases.** A base can show its notes by deadline: overdue, today, this week (weeks start on Monday), next week and later, with the working days left after skipping weekends and Japanese public holidays, and the holiday's name when a deadline falls on one. A checkbox property can mark notes done; they are hidden unless *Show done* is on. Registered only where Bases exists and is on; when Bases is turned on later, the view appears within a few seconds.
- Newer Japanese holidays are fetched after Obsidian has finished starting instead of during it; the saved ones are used meanwhile.
- `CONTRIBUTING.md`: check startup time before a release.

## 1.7.2

- The plugin no longer runs `/usr/bin/security`. The one-time move of a Gemini key that versions before 1.4.0 kept in the macOS Keychain is gone, along with its two settings fields; such a key has to be chosen or entered again. `osascript` for Calendar is now the only program the plugin starts.
- README (English and Chinese): *What the plugin touches*, covering the one program, the clipboard and every network request.
- `CONTRIBUTING.md` with the build, test and lint commands and how to report an issue.
- esbuild 0.25.5 (from 0.17.3); its install script is skipped through `allowScripts`, so a strict npm install no longer stops on it. A patched picomatch, and moment 2.31.0 for the lint plugin's copy of the Obsidian API. The remaining `npm audit` notes are all minimatch inside ESLint and the Obsidian lint plugin, which have no fixed release; none of it is in `main.js`.

## 1.7.1

- Releases are built by GitHub Actions from the tag, with a build provenance attestation for `main.js`, `manifest.json` and `styles.css` (`gh attestation verify`). The release stops if the tag, `manifest.json`, `package.json`, the lockfile and `versions.json` disagree.
- CI runs lint, tests and the build on Node 20 and 22 for every push and pull request.

## 1.7.0

- **Break status on every shift: not confirmed or confirmed.** Until you confirm it, the shift counts as scheduled toward the 28 hours, and the hours and pay with the break deducted are shown beside it: your planned break, or the legal minimum (45 min over 6 h, 60 min over 8 h). The add and edit dialogs have the field; shifts read from a roster start unconfirmed. Breaks entered in earlier versions count as confirmed.
- The 7-day card lists the days whose break is not confirmed and the window's hours if every such break was taken.
- A window that mixes term days and the long vacation is marked *Needs checking*; all its hours still count toward 28 h until there is an official basis to do otherwise.
- Pay is summed per minute and divided once, so floating-point error no longer loses a yen at the floor (a 21:00–06:00 shift came out 1 yen short).
- Editing a shift whose store is no longer in settings, or a sample shift, keeps its store instead of switching to the first one.
- README: break status, late night as 22:00–05:00 with the Labour Standards Act articles, and the 7-day rule checked again on 2 November 2026.

## 1.6.0

- **Passes the community directory's review with no findings.** Every call into moment and Node is typed through two small modules (`src/time.ts`, `src/shell.ts`) that fail the build if the real APIs stop matching, and the TypeScript library is set to ES2021 instead of borrowing it from Node's typings. The scanner, which does not install dev dependencies, read 874 of those calls as untyped.
- Styles use no `!important`, `all` or `:has()`: buttons and the search field reset Obsidian's look property by property, reduced motion zeroes the kit's timing variables, the last row of a settings group is marked by the plugin, and the reference dialog gets its width from its own class. Nothing looks different.
- `npm run lint` now runs the directory's rules twice, once with full types and once without the dev typings, plus stylelint for those three CSS rules; any warning fails it.
- README: why the plugin runs `osascript` and `security`, and what it copies to the clipboard.

## 1.5.0

- **AI for reading schedules.** Choose the service, address, model and key separately, with presets for DeepSeek (default), Qwen, SiliconFlow, Kimi, Zhipu GLM, Gemini, OpenAI and any OpenAI-compatible or local server. A Gemini key from 1.4.x carries over.
- **Model list and test connection.** Fetch the models your key can use (free). The test checks the model list, then sends one tiny request, and names the problem: no key, key rejected, out of balance or quota, model not found, rate limited, no reply in time, or the service could not be reached. A copy button gives diagnostics without the key or any shift content.
- **Progress, Cancel and Retry** while a roster is read; *Open settings* when the key is missing or rejected. With several images, those that worked still reach the check list.
- **A sample week** for an empty dashboard: five shifts at *Sample store*, never synced or exported, removable in one click.
- The interface follows Obsidian's language through `getLanguage()`; a few remaining English-only labels are translated.
- Pay figures shrink to stay inside their card in narrow panes.
- README in English and Chinese, with what is sent where and what it costs.
- Settings rows, group titles, list chevrons and separators share one left and one right edge, on store and income-alert pages too. Section titles outside cards line up with the text inside them; *Add a single shift* opens with a chevron on the right.
- Toggles are sized through Obsidian's own toggle variables, so the knob sits 2px from every edge when off and on. Pressed, it stretches inside the track (off to the right, on to the left) instead of growing past it; with reduced motion it neither stretches nor slides.

## 1.4.0

- New look in the style of current Apple apps: solid cards and grouped lists, a glass header bar and glass dialogs, settings drawn as grouped lists. Follows your theme and accent colour; glass turns solid when the system asks for reduced transparency. The paper style option is gone.
- Breaks are no longer deducted automatically. A shift without an entered break counts as scheduled and is marked *No break entered*; the add-shift dialog has a break field.
- A 7-day window that mixes term days and the long vacation is now held to 28 hours with all its hours (previously vacation days were left out), and is marked with a link to the official page.
- Shifts read by the AI open in a check list before anything is saved: edit or untick rows, see duplicates and rows that would break the 28-hour or 8-hour rule.
- *Save pay note*: a Markdown note with every shift, totals by store and overtime, to check against your payslip.
- *Export .ics* for Google Calendar, Outlook and phones.
- The Gemini key moves to Obsidian's secret storage and can be shared with other plugins.
- Requires Obsidian 1.13: settings use Obsidian's own pages and lists (stores, wage bands and income alerts can be added and removed there) and show up in settings search.
- Late-night hours are named as what they are, 22:00–05:00, and the store's Sunday and holiday bonus goes by the calendar day of each hour, so a Saturday night shift gets it only after midnight.
- The statutory rest day (法定休日) premium is a separate setting, off until you name the day; the legal minimum rate is 1.35.
- Income alerts switched on in 1.1.x stay on after the upgrade (they were reset before). Stored hours and pay are recalculated with the current rules on start.
- Gemini is called through Obsidian's `requestUrl` instead of Google's SDK; the plugin file is about 170 KB instead of 960 KB. Images are read from the vault instead of the file system.
- The AI prompt no longer assumes a particular store or the year 2026.
- Deleting a recurring shift or a template takes a second click instead of a browser dialog. Settings and commands use sentence case and Obsidian's own section headings.

## 1.3.0

- Dashboard redesigned: four numbers at the top (hours, estimated wage, busiest 7 days, income), and the busiest 7 days are marked on the calendar. Shift chips show the store and the time.
- The 7-day card shows the hours of each day in that window.
- Adding a shift shows what it does to the busiest 7 days before you save; above 28 hours the button reads "Save anyway".
- Settings show the default wage bands as one strip across the day.
- Chinese interface when Obsidian is set to Chinese; English otherwise. Dates follow the same language.
- A quieter dashboard: only Overview and Manage at the top, month or week beside the calendar, hours and pay in one card, shifts as thin capsules. Counting by calendar or work month and the three calendar sync modes moved to the ⋯ menu.
- Styles rewritten from scratch on a small shared style kit; the dashboard no longer uses inline styles.

## 1.2.0

- Long vacation periods with the 8-hour daily check.
- Income alert lines you set yourself, replacing the fixed 8.8万 / 103万 / 130万 toggles (old settings are migrated).
- Configurable calendar event title.
- Policy notes rewritten to stable rules with links to the official pages.
- Breaks can no longer exceed the shift length.
- Store colours cycle through five colours, so any number of stores works; the default store is now a neutral example.

## 1.1.0

- Smart, range and full calendar sync with change detection.
