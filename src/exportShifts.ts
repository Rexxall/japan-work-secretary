import { Shift } from './data';

function cell(value: string): string {
    return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function yen(amount: number): string {
    return `¥${Math.round(amount).toLocaleString('en-US')}`;
}

function sortShifts(shifts: Shift[]): Shift[] {
    return [...shifts].sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime));
}

/**
 * A note to check against the payslip (給与明細): every shift, totals by store, and
 * the period total including overtime, which is worked out across the whole period.
 */
export function buildPayNote(shifts: Shift[], start: string, end: string, totalWithOvertime: number, now: Date, cssClasses: string[] = []): string {
    const sorted = sortShifts(shifts);
    const worked = sorted.filter(s => !s.isPaidLeave);
    const hours = worked.reduce((sum, s) => sum + (s.calculatedHours || 0), 0);
    const byStore = new Map<string, { hours: number; pay: number; shifts: number }>();
    for (const shift of sorted) {
        const row = byStore.get(shift.storeName) ?? { hours: 0, pay: 0, shifts: 0 };
        row.hours += shift.isPaidLeave ? 0 : shift.calculatedHours || 0;
        row.pay += shift.calculatedWage || 0;
        row.shifts += 1;
        byStore.set(shift.storeName, row);
    }
    const shiftSum = sorted.reduce((sum, s) => sum + (s.calculatedWage || 0), 0);
    const overtime = Math.max(0, totalWithOvertime - Math.floor(shiftSum));

    const lines = [
        '---',
        'type: japan-work-pay-summary',
        `period_start: ${start}`,
        `period_end: ${end}`,
        `hours: ${Math.round(hours * 100) / 100}`,
        `estimated_pay: ${totalWithOvertime}`,
        `updated: ${now.toISOString()}`,
        ...(cssClasses.length ? [`cssclasses: ${JSON.stringify(cssClasses)}`] : []),
        '---',
        '',
        `# Pay ${start} to ${end}`,
        '',
        `- **Hours:** ${Math.round(hours * 100) / 100} h over ${worked.length} shift${worked.length === 1 ? '' : 's'}`,
        `- **Estimated pay:** ${yen(totalWithOvertime)}${overtime > 0 ? ` (including ${yen(overtime)} overtime)` : ''}`,
        '- An estimate from your wage settings. Compare it with your payslip (給与明細); tax and insurance are not deducted.',
        '',
        '## By store',
        '',
        '| Store | Shifts | Hours | Pay |',
        '| --- | ---: | ---: | ---: |',
        ...[...byStore.entries()].map(([store, row]) => `| ${cell(store)} | ${row.shifts} | ${Math.round(row.hours * 100) / 100} | ${yen(row.pay)} |`),
        '',
        '## Shifts',
        '',
        '| Date | Store | Time | Hours | Pay |',
        '| --- | --- | --- | ---: | ---: |',
        ...sorted.map(s => `| ${s.date} | ${cell(s.storeName)} | ${s.isPaidLeave ? 'Paid leave' : `${s.startTime}–${s.endTime}`} | ${Math.round((s.calculatedHours || 0) * 100) / 100} | ${yen(s.calculatedWage || 0)} |`),
        ''
    ];
    if (sorted.length === 0) lines.splice(lines.indexOf('## By store'), Infinity, 'No shifts in this period.', '');
    lines.push(PAY_NOTE_NOTES_HEADING, '');
    return lines.join('\n');
}

/** Everything under this heading is the user's own and survives saving the note again. */
export const PAY_NOTE_NOTES_HEADING = '## Notes';

const GENERATED_LINE = /^(# Pay \d{4}-\d{2}-\d{2} to |## By store$|## Shifts$|- \*\*Hours:\*\*|- \*\*Estimated pay:\*\*|- An estimate from your wage settings|No shifts in this period\.$)/;

/**
 * The fresh pay note with the user's writing from the previous version kept under "Notes".
 * Notes saved before the heading existed keep every line the plugin did not write.
 */
export function mergePayNote(previous: string | null | undefined, fresh: string): string {
    if (!previous) return fresh;
    const text = previous.replace(/\r\n?/g, '\n');
    const fm = /^---\n([\s\S]*?)\n---\n?/.exec(text);
    const body = fm ? text.slice(fm[0].length) : text;
    const lines = body.split('\n');
    const marker = lines.indexOf(PAY_NOTE_NOTES_HEADING);
    // What the person wrote above "Notes" is kept too, moved under it, so nothing they wrote is lost.
    const above = ownLines(marker >= 0 ? lines.slice(0, marker) : lines).join('\n').trim();
    const below = marker >= 0 ? lines.slice(marker + 1).join('\n').trim() : '';
    const kept = [above, below].filter(Boolean).join('\n\n');
    // Properties the person added (tags, the actual pay) stay; the ones the plugin writes are fresh.
    const extra = fm ? ownPayProperties(fm[1]) : [];
    let out = fresh;
    if (extra.length) out = out.replace(/\n---\n/, () => `\n${extra.join('\n')}\n---\n`);
    if (!kept) return out;
    return `${out.replace(/\n+$/, '')}\n${kept}\n`;
}

const PAY_PROPERTIES = new Set(['type', 'period_start', 'period_end', 'hours', 'estimated_pay', 'updated', 'cssclasses', 'cssclass']);

function ownPayProperties(frontmatter: string): string[] {
    const kept: string[] = [];
    let keep = false;
    for (const line of frontmatter.split('\n')) {
        const key = line.match(/^([^\s:#][^:]*):/)?.[1];
        if (key !== undefined) keep = !PAY_PROPERTIES.has(key.trim());
        if (keep && line.trim()) kept.push(line);
    }
    return kept;
}

/** In a note saved before the Notes heading: the plugin's lines go, and so do only the tables right under its own headings. */
function ownLines(lines: string[]): string[] {
    const out: string[] = [];
    let generated: 'none' | 'heading' | 'table' = 'none';
    for (const line of lines) {
        const t = line.trim();
        if (/^## (By store|Shifts)$/.test(t)) { generated = 'heading'; continue; }
        if (generated !== 'none' && t.startsWith('|')) { generated = 'table'; continue; }
        if (generated === 'table' && t === '') { generated = 'none'; continue; }
        if (t === '') { if (generated === 'none' && out.length && out[out.length - 1] !== '') out.push(''); continue; }
        generated = 'none';
        if (GENERATED_LINE.test(t)) continue;
        out.push(line);
    }
    return out;
}

function icsEscape(value: string): string {
    return value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/** Local wall-clock time in Japan, `minutes` after the date starts, so 24:00 is 00:00 of the next day. Written with a TZID by the caller. */
function icsLocal(date: string, minutes: number): string {
    return new Date(Date.parse(`${date}T00:00:00Z`) + minutes * 60_000).toISOString().slice(0, 19).replace(/[-:]/g, '');
}

/**
 * Calendar file for apps other than macOS Calendar (Google Calendar, Outlook, phones).
 * Each event keeps the shift id as its UID, so importing again updates instead of duplicating.
 */
export function buildShiftsIcs(shifts: Shift[], titlePrefix: string, now: Date): string {
    const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
    const lines = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Japan Work Secretary//Obsidian//EN',
        'CALSCALE:GREGORIAN',
        'METHOD:PUBLISH',
        'BEGIN:VTIMEZONE',
        'TZID:Asia/Tokyo',
        'BEGIN:STANDARD',
        'DTSTART:19700101T000000',
        'TZOFFSETFROM:+0900',
        'TZOFFSETTO:+0900',
        'TZNAME:JST',
        'END:STANDARD',
        'END:VTIMEZONE'
    ];
    for (const shift of sortShifts(shifts)) {
        if (shift.isPaidLeave) continue;
        // A shift that ends before it starts runs past midnight, as pay counts it. One with no length gets no DTEND,
        // because RFC 5545 wants the end after the start.
        const start = minutesOf(shift.startTime);
        const end = minutesOf(shift.endTime) + (shift.endTime < shift.startTime ? 1440 : 0);
        const title = titlePrefix ? `${titlePrefix}: ${shift.storeName}` : shift.storeName;
        lines.push(
            'BEGIN:VEVENT',
            `UID:jws-${shift.id}`,
            `DTSTAMP:${stamp}`,
            `DTSTART;TZID=Asia/Tokyo:${icsLocal(shift.date, start)}`,
            ...(end > start ? [`DTEND;TZID=Asia/Tokyo:${icsLocal(shift.date, end)}`] : []),
            `SUMMARY:${icsEscape(title)}`,
            `DESCRIPTION:${icsEscape(`${Math.round((shift.calculatedHours || 0) * 100) / 100} h`)}`,
            'END:VEVENT'
        );
    }
    lines.push('END:VCALENDAR');
    return `${lines.join('\r\n')}\r\n`;
}
