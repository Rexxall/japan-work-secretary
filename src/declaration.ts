import { moment } from './time';
import { Shift, StoreConfig, WageSettingsFallback, getStoreDisplayName, knowsStore } from './data';
import { HoursTracker, VacationPeriod } from './hoursTracker';
import { ISA_STUDENT_WORK_URL } from './ruleNotes';

/**
 * A sheet for one employer listing the hours worked at the other workplaces, so the employer can
 * keep the combined week within the student work permission. Japanese, because it is handed to a
 * Japanese employer. It carries no wage or income.
 */

/** The day the rule wording below was read on the official pages. */
export const DECLARATION_RULE_CHECKED = '2026-12-10';
/** Ordinance for Enforcement of the Immigration Control Act, article 19 (e-Gov). */
export const EGOV_ORDINANCE_URL = 'https://laws.e-gov.go.jp/law/356M50000010054';
/** Class on every sheet; styles.css uses it only for printing. */
export const DECLARATION_CSS_CLASS = 'jws-hours-sheet';

export interface DeclarationInput {
    /** The store this sheet is for, as configured in settings. */
    employer: StoreConfig;
    start: string; // YYYY-MM-DD
    end: string;   // YYYY-MM-DD
    /** Shifts from at least three days before start to three days after end, so every 7-day window compared is complete. */
    shifts: Shift[];
    vacationPeriods: VacationPeriod[];
    /** Write the other workplaces' names instead of 他の勤務先1, 2, … */
    showOtherNames: boolean;
    /**
     * The workplace a shift belongs to, by name. Use storeNameResolver so the sheet agrees with pay:
     * aliases are one workplace, a removed store is its own, an empty name is the first store.
     */
    displayName: (storeName: string) => string;
    now: Date;
    cssClasses?: string[];
}

export interface DeclarationSummary {
    otherWorkplaces: string[]; // labels in the order they first appear
    otherHours: number;
    peak: { start: string; end: string; total: number; other: number; here: number; mixesVacation: boolean } | null;
    vacationDays: number;
    vacationDaysOver: { date: string; hours: number; overnightHours?: number; overnightOnly?: boolean }[];
}

const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];

function round(hours: number): number {
    return Math.round(hours * 100) / 100;
}

function h(hours: number): string {
    return String(round(hours));
}

function cell(value: string): string {
    return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function jpDate(date: string, withYear = false): string {
    const m = moment(date, 'YYYY-MM-DD');
    const dow = WEEKDAYS[m.day()];
    return withYear ? `${m.format('YYYY年M月D日')}（${dow}）` : `${m.format('M/D')}（${dow}）`;
}

/**
 * Store names as pay uses them: a name or alias of a configured store is that store; a store since
 * removed from settings, whose shifts keep the pay they were saved with (knowsStore false, pay set),
 * is a workplace of its own under its saved name; anything else (an empty or unreadable name) is the
 * first store, as findStoreConfig does.
 */
export function storeNameResolver(settings: WageSettingsFallback, shifts: Shift[] = []): (storeName: string) => string {
    const removed = new Set(shifts
        .filter(shift => (shift.storeName || '').trim() && !knowsStore(settings, shift.storeName) && shift.calculatedWage > 0)
        .map(shift => shift.storeName.trim()));
    return storeName => {
        const name = (storeName || '').trim();
        return removed.has(name) ? name : getStoreDisplayName(settings, storeName);
    };
}

function counted(shift: Shift): boolean {
    return !shift.isPaidLeave && !shift.isSample;
}

const minutesOf = (time: string) => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(time);
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
const hhmm = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/**
 * A shift as the days it falls on: a night shift 22:00–06:00 is 22:00–24:00 on its date and 00:00–06:00 the next
 * day, its hours shared by the time on each side of midnight. Daily and weekly totals use these pieces.
 */
export function splitByDay(shift: Shift): Shift[] {
    const start = minutesOf(shift.startTime);
    let end = minutesOf(shift.endTime);
    if (start === null || end === null) return [shift];
    // The same start and end is no time at all, not a day: nothing to split.
    if (end === start) return [shift];
    if (end < start) end += 1440;
    const hours = shift.calculatedHours || 0;
    const pieces: Shift[] = [];
    for (let from = start; from < end;) {
        const dayIndex = Math.floor(from / 1440);
        const to = Math.min(end, (dayIndex + 1) * 1440);
        const share = (to - from) / (end - start);
        pieces.push({
            ...shift,
            date: moment(shift.date, 'YYYY-MM-DD').add(dayIndex, 'days').format('YYYY-MM-DD'),
            startTime: hhmm(from - dayIndex * 1440),
            endTime: hhmm(to - dayIndex * 1440),
            calculatedHours: Math.round(hours * share * 60) / 60
        });
        from = to;
    }
    // Rounding to the minute must not add or lose time: the last piece takes what is left.
    const rest = Math.round(hours * 60) / 60 - pieces.slice(0, -1).reduce((sum, piece) => sum + piece.calculatedHours, 0);
    if (pieces.length) pieces[pieces.length - 1].calculatedHours = Math.round(rest * 60) / 60;
    return pieces;
}

/** Check the unsplit shift. Its hours already exclude confirmed breaks. */
export function isOverlongVacationNight(shift: Shift, tracker: HoursTracker): boolean {
    return counted(shift) && shift.calculatedHours > HoursTracker.VACATION_DAILY_MAX
        && tracker.isVacationDay(shift.date) && splitByDay(shift).length > 1;
}

/** Hours and windows behind the sheet. Exposed for tests. */
export function summarizeDeclaration(input: DeclarationInput): DeclarationSummary & { days: string[]; otherByDay: Map<string, Map<string, number>>; hereByDay: Map<string, Shift[]>; labelOf: (storeName: string) => string } {
    const tracker = new HoursTracker(input.vacationPeriods);
    // Hours are stored to two places (4 h 40 min as 4.67); back to whole minutes so six of them make 28, not 28.02.
    const shifts = input.shifts.filter(counted)
        .map(shift => ({ ...shift, calculatedHours: Math.round((shift.calculatedHours || 0) * 60) / 60 }))
        .flatMap(splitByDay);
    const inPeriod = (date: string) => date >= input.start && date <= input.end;
    const isHere = (shift: Shift) => input.displayName(shift.storeName) === input.employer.name;

    // Other workplaces are numbered in the order they first appear in the period.
    const order: string[] = [];
    for (const shift of [...shifts].sort((a, b) => (a.date + a.startTime).localeCompare(b.date + b.startTime))) {
        if (isHere(shift) || !inPeriod(shift.date)) continue;
        const key = input.displayName(shift.storeName);
        if (!order.includes(key)) order.push(key);
    }
    const labelOf = (storeName: string) => {
        const key = input.displayName(storeName);
        if (input.showOtherNames) return key;
        const index = order.indexOf(key);
        return `他の勤務先${index >= 0 ? index + 1 : order.length + 1}`;
    };

    const days: string[] = [];
    for (let d = moment(input.start, 'YYYY-MM-DD'); d.format('YYYY-MM-DD') <= input.end; d.add(1, 'day')) days.push(d.format('YYYY-MM-DD'));

    const otherByDay = new Map<string, Map<string, number>>();
    const hereByDay = new Map<string, Shift[]>();
    let otherHours = 0;
    for (const shift of shifts) {
        if (!inPeriod(shift.date)) continue;
        if (isHere(shift)) {
            hereByDay.set(shift.date, [...(hereByDay.get(shift.date) ?? []), shift]);
            continue;
        }
        const row = otherByDay.get(shift.date) ?? new Map<string, number>();
        const label = labelOf(shift.storeName);
        row.set(label, (row.get(label) ?? 0) + (shift.calculatedHours || 0));
        otherByDay.set(shift.date, row);
        otherHours += shift.calculatedHours || 0;
    }

    // Every 7-day window that touches the period: a busy week that starts a few days before it still counts, so the
    // sheet never shows less than the worst week the employer's days are part of.
    // A window made only of vacation days falls under the 8-hour daily rule instead.
    let peak: DeclarationSummary['peak'] = null;
    const needInside = 1;
    const first = moment(input.start, 'YYYY-MM-DD').subtract(6, 'days');
    for (let ws = first.clone(); ws.format('YYYY-MM-DD') <= input.end; ws.add(1, 'day')) {
        const start = ws.format('YYYY-MM-DD');
        const end = ws.clone().add(6, 'days').format('YYYY-MM-DD');
        let vacation = 0;
        let inside = 0;
        let insideVacation = 0;
        for (let d = ws.clone(); d.format('YYYY-MM-DD') <= end; d.add(1, 'day')) {
            const day = d.format('YYYY-MM-DD');
            const off = tracker.isVacationDay(day);
            if (off) vacation++;
            if (inPeriod(day)) { if (off) insideVacation++; else inside++; }
        }
        if (vacation === 7 || inside + insideVacation < needInside) continue;
        let other = 0;
        let here = 0;
        for (const shift of shifts) {
            if (shift.date < start || shift.date > end) continue;
            if (isHere(shift)) here += shift.calculatedHours || 0;
            else other += shift.calculatedHours || 0;
        }
        // To the minute, so decimals adding up to a hair over 28 do not count as over.
        const total = Math.round((other + here) * 60) / 60;
        // A week that reaches this sheet only through its vacation days is shown when it is over 28 hours, never hidden.
        if (inside === 0 && total <= 28) continue;
        if (!peak || total > peak.total) peak = { start, end, total: round(total), other: round(other), here: round(here), mixesVacation: vacation > 0 };
    }
    // No hours at all: there is no busiest week to show.
    if (peak && peak.total === 0) peak = null;

    const vacationDayList = days.filter(day => tracker.isVacationDay(day));
    const vacationDaysOver: DeclarationSummary['vacationDaysOver'] = tracker.findVacationDaysOverLimit(shifts.filter(s => inPeriod(s.date)));
    for (const shift of input.shifts) {
        if (!inPeriod(shift.date) || !isOverlongVacationNight(shift, tracker)) continue;
        const day = vacationDaysOver.find(d => d.date === shift.date);
        if (day) day.overnightHours = shift.calculatedHours;
        else vacationDaysOver.push({ date: shift.date, hours: shift.calculatedHours, overnightHours: shift.calculatedHours, overnightOnly: true });
    }
    vacationDaysOver.sort((a, b) => a.date.localeCompare(b.date));

    return {
        otherWorkplaces: order.map((key, index) => (input.showOtherNames ? key : `他の勤務先${index + 1}`)),
        otherHours: round(otherHours),
        peak,
        vacationDays: vacationDayList.length,
        vacationDaysOver,
        days,
        otherByDay,
        hereByDay,
        labelOf
    };
}

/** The note itself: one table, black and white, nothing about pay. */
export function buildDeclarationNote(input: DeclarationInput): string {
    const s = summarizeDeclaration(input);
    const tracker = new HoursTracker(input.vacationPeriods);
    const created = moment(input.now).format('YYYY-MM-DD');
    const labels = s.otherWorkplaces;
    const over = new Set(s.vacationDaysOver.map(d => d.date));

    const lines: string[] = [
        '---',
        'type: japan-work-hours-declaration',
        `employer: ${JSON.stringify(input.employer.name)}`,
        `period_start: ${input.start}`,
        `period_end: ${input.end}`,
        `other_hours: ${s.otherHours}`,
        `updated: ${input.now.toISOString()}`,
        SHEET_HASH_PLACEHOLDER,
        // Its own class first, so the print rules in styles.css (black links, one compact table) reach it.
        `cssclasses: ${JSON.stringify([DECLARATION_CSS_CLASS, ...(input.cssClasses ?? []).filter(c => c !== DECLARATION_CSS_CLASS)])}`,
        '---',
        '',
        '# 他の勤務先での勤務時間（自己申告）',
        '',
        '本人が自分の勤務記録から作成した参考記録です。公的な様式ではありません。',
        '',
        `- **提出先：** ${input.employer.name} 御中`,
        `- **対象期間：** ${jpDate(input.start, true)} 〜 ${jpDate(input.end, true)}`,
        `- **他の勤務先：** ${labels.length === 0 ? 'この期間はありません' : `${labels.length}か所${input.showOtherNames ? '' : '（名称は伏せています）'}`}`,
        `- **他の勤務先での勤務時間：** 計${h(s.otherHours)}時間`
    ];

    if (s.peak) {
        const remaining = round(28 - s.peak.total);
        const status = s.peak.total > 28 ? `28時間を${h(-remaining)}時間超えています` : `28時間まで残り${h(remaining)}時間`;
        lines.push(`- **最も多い連続7日間：** ${jpDate(s.peak.start)}〜${jpDate(s.peak.end)}\u3000計${h(s.peak.total)}時間（他の勤務先${h(s.peak.other)}時間・当店${h(s.peak.here)}時間）、${status}`);
        if (s.peak.mixesVacation) lines.push('  - この7日間には長期休業日が含まれます。授業期間と長期休業が混ざる週の数え方は公式ページに書かれていないため、すべての時間を28時間の枠に入れています。');
    }
    if (s.vacationDays > 0) {
        // A long list would push the table onto a second page; past three days the table's 備考 column carries them.
        const overText = s.vacationDaysOver.length === 0 ? 'なし'
            : s.vacationDaysOver.length > 3 ? `${s.vacationDaysOver.length}日（表の備考欄に「8時間超」）`
                : s.vacationDaysOver.map(d => {
                    const total = d.overnightOnly ? '' : ` 計${h(d.hours)}時間`;
                    const night = d.overnightHours ? ` 日またぎ勤務${h(d.overnightHours)}時間` : '';
                    return jpDate(d.date) + total + night;
                }).join('、');
        lines.push(`- **長期休業中（1日8時間以内）：** ${s.vacationDays}日、8時間を超えた日 ${overText}`);
    }

    // The day's hours here have their own column, so the shift cell holds only times and stays on one line.
    lines.push('', `| 日付 | ${labels.map(cell).join(' | ')}${labels.length ? ' | ' : ''}他の勤務先 計 | 当店 計 | 当店のシフト | 備考 |`);
    lines.push(`| --- | ${labels.map(() => '---: | ').join('')}---: | ---: | --- | --- |`);
    for (const day of s.days) {
        const other = s.otherByDay.get(day);
        const otherCells = labels.map(label => (other?.get(label) ? h(other.get(label) as number) : ''));
        const otherTotal = other ? [...other.values()].reduce((a, b) => a + b, 0) : 0;
        const here = (s.hereByDay.get(day) ?? []).sort((a, b) => a.startTime.localeCompare(b.startTime));
        const hereTotal = here.reduce((sum, sh) => sum + (sh.calculatedHours || 0), 0);
        // Word joiners keep 17:00–21:00 whole; a third shift in a day may only wrap after 、.
        const hereText = here.map(sh => `${sh.startTime}\u2060–\u2060${sh.endTime}`).join('、');
        const notes: string[] = [];
        if (tracker.isVacationDay(day)) notes.push(over.has(day) ? '長期休業・8時間超' : '長期休業');
        lines.push(`| ${jpDate(day)} | ${otherCells.join(' | ')}${labels.length ? ' | ' : ''}${otherTotal ? h(otherTotal) : ''} | ${hereTotal ? h(hereTotal) : ''} | ${cell(hereText)} | ${notes.join('、')} |`);
    }

    const combinedHoursNote = '長期休業中の「計」は他の勤務先と当店の合計です。';
    lines.push(
        '',
        [
            '数字の単位は時間で、有給休暇は含めていません。休憩時間は、確認済みの日は差し引き、未確認の日はシフトどおりの時間で数えています。',
            s.peak ? '「最も多い連続7日間」は、対象期間の授業期間の日を1日でも含む7日間を、起点を1日ずつずらしてすべて合計し、最も多かった期間です。長期休業の日だけで対象期間に入る7日間は、28時間を超える場合に示します。' : '',
            s.vacationDaysOver.some(d => d.overnightHours)
                ? combinedHoursNote + '「8時間超」は1日の合計または1回の勤務で判断します。日をまたぐ勤務は開始日に計上し、表の時間は日付ごとに分けています。'
                : s.vacationDaysOver.length === 0 ? '' : s.vacationDaysOver.length > 3 ? '備考の「8時間超」は他の勤務先と当店の合計で判断しています。' : combinedHoursNote
        ].join(''),
        '',
        `根拠：出入国在留管理庁「「留学」の在留資格に係る資格外活動許可について」の「１週について２８時間以内（教育機関の長期休業期間にあっては、１日について８時間以内）」（<${ISA_STUDENT_WORK_URL}>\u3000${DECLARATION_RULE_CHECKED}閲覧）。出入国管理及び難民認定法施行規則第19条第5項第1号（<${EGOV_ORDINANCE_URL}>）。`,
        '',
        `作成日：${created}\u3000\u3000氏名：${NAME_BLANK}`,
        ''
    );
    const end = lines.indexOf('---', 1);
    const body = lines.slice(end + 1).join('\n');
    const hash = sheetHash(body, lines.slice(1, end).join('\n'));
    return lines.join('\n').replace(SHEET_HASH_PLACEHOLDER, () => `sheet_hash: "${hash}"`);
}

const SHEET_HASH_PLACEHOLDER = 'sheet_hash: PLACEHOLDER';
const NAME_BLANK = '＿＿＿＿＿＿＿＿＿＿';

/** Lines the plugin writes into the body; everything else in a saved sheet is the person's own. */
const GENERATED_LINE = /^(# 他の勤務先での勤務時間（自己申告）$|本人が自分の勤務記録から作成した参考記録です。|- \*\*(提出先|対象期間|他の勤務先|他の勤務先での勤務時間|最も多い連続7日間|長期休業中（1日8時間以内）)：\*\*|- この7日間には長期休業日が含まれます。|\||数字の単位は時間で|根拠：出入国在留管理庁|作成日：)/;

function isGenerated(line: string): boolean {
    return GENERATED_LINE.test(line.trim());
}

/** Properties the plugin writes whose value the person may correct; a change to one keeps the sheet. */
const CHECKED_PROPERTIES = /^(type|employer|period_start|period_end|other_hours):/;

/** FNV-1a over the generated lines and the hours properties, with the name the person wrote in left out. */
function sheetHash(body: string, frontmatter = ''): string {
    const props = frontmatter.replace(/\r\n/g, '\n').split('\n').map(line => line.trim()).filter(line => CHECKED_PROPERTIES.test(line));
    const text = [...props, ...body.replace(/\r\n/g, '\n').split('\n').filter(isGenerated)
        .map(line => line.trim().replace(/氏名：.*$/, '氏名：'))].join('\n');
    let hash = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
        hash ^= text.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash.toString(16).padStart(8, '0');
}

/**
 * The fresh sheet with what the person added to the saved one: the name on the 氏名 line and any
 * line the plugin did not write (kept, in order, after the sheet). Returns null when a line the
 * plugin wrote was changed, or the saved note is not one this version wrote; the caller then
 * saves a new note instead, so a correction typed into the table is never overwritten.
 */
export function mergeDeclarationNote(previous: string, fresh: string): string | null {
    const text = previous.replace(/\r\n/g, '\n');
    const fm = text.match(/^---\n([\s\S]*?)\n---\n?/);
    const stored = fm?.[1].match(/^sheet_hash: "?([0-9a-f]{8})"?$/m)?.[1];
    const body = fm ? text.slice(fm[0].length) : text;
    if (!stored || sheetHash(body, fm?.[1] ?? '') !== stored) return null;

    const lines = body.split('\n');
    const name = lines.find(line => line.trim().startsWith('作成日：'))?.match(/氏名：(.*)$/)?.[1].trim() ?? '';
    let out = fresh;
    if (name.replace(/[＿_\s\u3000]/g, '')) out = out.replace(/(作成日：.*氏名：).*$/m, (_, head: string) => `${head}${name}`);

    // Properties the person added (tags, a status) stay; the ones the plugin writes are fresh.
    const extra = fm ? ownProperties(fm[1]) : [];
    // A function, so a "$$" in a property stays "$$".
    if (extra.length) out = out.replace(/\n---\n/, () => `\n${extra.join('\n')}\n---\n`);

    const own = lines.filter(line => !isGenerated(line)).join('\n').replace(/\n{3,}/g, '\n\n').trim();
    return own ? `${out.replace(/\n+$/, '')}\n\n${own}\n` : out;
}

const SHEET_PROPERTIES = new Set(['type', 'employer', 'period_start', 'period_end', 'other_hours', 'updated', 'sheet_hash', 'cssclasses', 'cssclass']);

/** Frontmatter lines under keys the plugin does not write, with their indented or list continuation lines. */
function ownProperties(frontmatter: string): string[] {
    const kept: string[] = [];
    let keep = false;
    for (const line of frontmatter.split('\n')) {
        const key = line.match(/^([^\s:#][^:]*):/)?.[1];
        if (key !== undefined) keep = !SHEET_PROPERTIES.has(key.trim());
        if (keep && line.trim()) kept.push(line);
    }
    return kept;
}

/**
 * Where saving a sheet again goes. An untouched note is merged in place. When the person corrected
 * it, the newest numbered copy is merged instead if that one is untouched, so saving again does not
 * add (3), (4), …; otherwise the fresh sheet becomes the next numbered note.
 */
export function resaveTarget(name: string, read: (path: string) => string | null, fresh: string): { path: string; content: string; created: boolean } {
    const existing = read(name);
    if (existing === null) return { path: name, content: fresh, created: true };
    const merged = mergeDeclarationNote(existing, fresh);
    if (merged !== null) return { path: name, content: merged, created: false };
    let n = 2;
    while (read(numberedFileName(name, n)) !== null) n++;
    const newest = n > 2 ? read(numberedFileName(name, n - 1)) : null;
    const mergedNewest = newest === null ? null : mergeDeclarationNote(newest, fresh);
    if (mergedNewest !== null) return { path: numberedFileName(name, n - 1), content: mergedNewest, created: false };
    return { path: numberedFileName(name, n), content: fresh, created: true };
}

/** Another file name for the same sheet, when the saved one has the person's corrections. */
export function numberedFileName(name: string, n: number): string {
    return name.replace(/\.md$/, ` (${n}).md`);
}

/** Characters that cannot appear in a file name on some systems. */
export function declarationFileName(employer: string, start: string, end: string): string {
    const safe = employer.replace(/[\\/:*?"<>|#^[\]]/g, '-').trim() || 'employer';
    // When the name had to change ("A/B" and "A-B" would both be "A-B"), a short fingerprint of the real name keeps
    // two stores from writing into one sheet.
    if (safe === employer.trim()) return `勤務時間の申告 ${safe} ${start} to ${end}.md`;
    let hash = 2166136261;
    for (const ch of employer) hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619) >>> 0;
    return `勤務時間の申告 ${safe} ${hash.toString(36).slice(0, 4)} ${start} to ${end}.md`;
}

export type DeclarationPeriod = 'week' | 'month';

/** Monday to Sunday around the date, or the calendar month. */
export function declarationRange(kind: DeclarationPeriod, date: string): { start: string; end: string } {
    const m = moment(date, 'YYYY-MM-DD');
    if (kind === 'month') return { start: m.clone().startOf('month').format('YYYY-MM-DD'), end: m.clone().endOf('month').format('YYYY-MM-DD') };
    return { start: m.clone().startOf('isoWeek').format('YYYY-MM-DD'), end: m.clone().endOf('isoWeek').format('YYYY-MM-DD') };
}
