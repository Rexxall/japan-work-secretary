---
name: japan-work-secretary
description: Track part-time shifts, estimated pay and calendar entries in Obsidian. Use when asked to read a roster from selected text or images, check recorded shifts, export a pay summary or sync shifts to macOS Calendar.
---

# Japan Work Secretary

Japan Work Secretary reads rosters into a review dialog and shows accepted shifts, working hours and estimated pay in its dashboard. Shifts can also be exported as a calendar file.

## Before you start

Use a running Obsidian desktop app with the 1.12.7+ installer. This plugin requires Obsidian 1.13.0 or later. Enable **Settings → General → Command line interface** and install and enable Japan Work Secretary in the target vault.

Run `obsidian commands filter=japan-work-secretary` first. Look for the full command ID in the output. A CLI error can still return exit code 0. With multiple vaults, put `vault="Workshop"` immediately after `obsidian` in each call, substituting the intended vault.

For a roster, run `obsidian open path="Examples/Roster.md"`. Text parsing needs an actual editor selection. Opening the note alone does not select the text. Check the configured AI service and store before sending a roster.

## Commands

| CLI command                                                           | Open first                                         | What happens                                                                             |
| --------------------------------------------------------------------- | -------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `obsidian command id=japan-work-secretary:parse-shift-text-selection` | Roster note in edit mode, with shift text selected | Sends the selection for parsing, then opens a shift review dialog if drafts were found.  |
| `obsidian command id=japan-work-secretary:parse-shift-image`          | Note embedding roster images                       | Reads the supported embedded images, sends them for parsing and opens a combined review. |
| `obsidian command id=japan-work-secretary:open-dashboard`             | Any view                                           | Opens the dashboard.                                                                     |
| `obsidian command id=japan-work-secretary:sync-smart-to-calendar`     | Any view                                           | Starts reconciling changed shifts with macOS Calendar directly.                          |
| `obsidian command id=japan-work-secretary:sync-all-to-calendar`       | Any view                                           | Starts forced reconciliation, including managed events that appear unchanged.            |
| `obsidian command id=japan-work-secretary:refresh-japanese-holidays`  | Any view                                           | Requests a holiday-cache refresh and shows a notice.                                     |

## Files and formats

An agent can prepare an ordinary Markdown note containing roster text, for example `2026-05-12 10:00–14:00, Paper Shop, break 0 minutes.` Select that line before running the text command. For an image, put an actual vault attachment in the note as `![[Rosters/week.png]]`. The image command reads every distinct supported embed it can resolve (PNG, JPG/JPEG, WebP, HEIC).

Shift records, store rates and sync state are plugin-managed data. Use the dashboard or roster review to enter shifts. The separate Bases deadline view (`japan-work-deadlines`) can read ordinary note properties. For example, write `due: 2026-05-15` and `done: false` in YAML frontmatter, then map those properties in the view options.

The dashboard writes exports into the configured export folder, initially `Japan Work Secretary/`. A pay note named `Pay 2026-05-01 to 2026-05-31.md` contains a shift table and frontmatter like this:

```yaml
type: japan-work-pay-summary
period_start: 2026-05-01
period_end: 2026-05-31
hours: 4
estimated_pay: 4800
updated: 2026-05-31T09:00:00.000Z
```

A configured note class can add `cssclasses`. The calendar export is `shifts.ics`, with one `VEVENT` per exported working shift, for example `UID:jws-demo-01` and `DTSTART;TZID=Asia/Tokyo:20260512T100000`. Paid leave is omitted. Overnight shifts end on the following date. These files are outputs; editing them does not update a recorded shift.

## Safety

Confirm roster contents and the selected model before sending text or images. Review dates, store, times and breaks before saving. Accepting new roster rows saves shifts and immediately attempts to sync them to the configured macOS calendar. Confirm that destination before accepting the review. Both calendar commands can create, update or remove managed events. Confirm the scope before syncing. Re-exporting replaces the same period’s pay note or the existing `shifts.ics`. Preserve user edits and keep API keys and plugin `data.json` outside agent reads and writes. Do not delete notes or calendar events to reconcile a mismatch.

## Check it worked

In the dashboard, compare the saved shift’s date, store, start, end and break against the reviewed roster. For a pay export, check the period, `hours`, `estimated_pay` and shift table. For a calendar export, inspect `UID`, `DTSTART` and `DTEND`. For a requested macOS sync, check the sync result for failures and verify the corresponding event in the chosen calendar.
