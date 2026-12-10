import { moment } from './time';
import { Shift, StoreConfig } from './data';
import { HoursTracker, VacationPeriod } from './hoursTracker';
import { ISA_STUDENT_WORK_URL } from './ruleNotes';

/**
 * A sheet for one employer listing the hours worked at the other workplaces, so the employer can
 * keep the combined week within the student work permission. Japanese, because it is handed to a
 * Japanese employer. It carries no wage or income.
 */

/** The day the rule wording below was read on the official pages. */
export const DECLARATION_RULE_CHECKED = '2026-12-10';
/** Immigration Services Agency, general page on the permission (the conditions printed on it). */
export const ISA_PERMISSION_URL = 'https://www.moj.go.jp/isa/applications/procedures/shikakugai_00001.html';
/** Ordinance for Enforcement of the Immigration Control Act, article 19 (e-Gov). */
export const EGOV_ORDINANCE_URL = 'https://laws.e-gov.go.jp/law/356M50000010054';
/** Class on every sheet; styles.css uses it only for printing. */
export const DECLARATION_CSS_CLASS = 'jws-hours-sheet';

export interface DeclarationInput {
    /** The store this sheet is for, as configured in settings. */
    employer: StoreConfig;
    start: string; // YYYY-MM-DD
    end: string;   // YYYY-MM-DD
    /** Shifts from six days before start to six days after end, so every 7-day window touching the period is complete. */
    shifts: Shift[];
    vacationPeriods: VacationPeriod[];
    /** Write the other workplaces' names instead of 他の勤務先1, 2, … */
    showOtherNames: boolean;
    /** Display names of configured stores, so aliases of one store count as one workplace. */
    displayName: (storeName: string) => string;
    now: Date;
    cssClasses?: string[];
}

export interface DeclarationSummary {
    otherWorkplaces: string[]; // labels in the order they first appear
    otherHours: number;
    peak: { start: string; end: string; total: number; other: number; here: number; mixesVacation: boolean } | null;
    vacationDays: number;
    vacationDaysOver: { date: string; hours: number }[];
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

export function isEmployerShift(employer: StoreConfig, storeName: string): boolean {
    const name = (storeName || '').trim();
    return name === employer.name || (employer.aliases || []).includes(name);
}

function counted(shift: Shift): boolean {
    return !shift.isPaidLeave && !shift.isSample;
}

/** Hours and windows behind the sheet. Exposed for tests. */
export function summarizeDeclaration(input: DeclarationInput): DeclarationSummary & { days: string[]; otherByDay: Map<string, Map<string, number>>; hereByDay: Map<string, Shift[]>; labelOf: (storeName: string) => string } {
    const tracker = new HoursTracker(input.vacationPeriods);
    const shifts = input.shifts.filter(counted);
    const inPeriod = (date: string) => date >= input.start && date <= input.end;

    // Other workplaces are numbered in the order they first appear in the period.
    const order: string[] = [];
    for (const shift of [...shifts].sort((a, b) => (a.date + a.startTime).localeCompare(b.date + b.startTime))) {
        if (isEmployerShift(input.employer, shift.storeName) || !inPeriod(shift.date)) continue;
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
        if (isEmployerShift(input.employer, shift.storeName)) {
            hereByDay.set(shift.date, [...(hereByDay.get(shift.date) ?? []), shift]);
            continue;
        }
        const row = otherByDay.get(shift.date) ?? new Map<string, number>();
        const label = labelOf(shift.storeName);
        row.set(label, (row.get(label) ?? 0) + (shift.calculatedHours || 0));
        otherByDay.set(shift.date, row);
        otherHours += shift.calculatedHours || 0;
    }

    // Every 7-day window that touches the period; a window made only of vacation days falls under the 8-hour daily rule.
    let peak: DeclarationSummary['peak'] = null;
    const first = moment(input.start, 'YYYY-MM-DD').subtract(6, 'days');
    for (let ws = first.clone(); ws.format('YYYY-MM-DD') <= input.end; ws.add(1, 'day')) {
        const start = ws.format('YYYY-MM-DD');
        const end = ws.clone().add(6, 'days').format('YYYY-MM-DD');
        let vacation = 0;
        for (let d = ws.clone(); d.format('YYYY-MM-DD') <= end; d.add(1, 'day')) if (tracker.isVacationDay(d.format('YYYY-MM-DD'))) vacation++;
        if (vacation === 7) continue;
        let other = 0;
        let here = 0;
        for (const shift of shifts) {
            if (shift.date < start || shift.date > end) continue;
            if (isEmployerShift(input.employer, shift.storeName)) here += shift.calculatedHours || 0;
            else other += shift.calculatedHours || 0;
        }
        const total = other + here;
        if (!peak || total > peak.total) peak = { start, end, total: round(total), other: round(other), here: round(here), mixesVacation: vacation > 0 };
    }

    const vacationDayList = days.filter(day => tracker.isVacationDay(day));
    const vacationDaysOver = tracker.findVacationDaysOverLimit(shifts.filter(s => inPeriod(s.date)));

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
        lines.push(`- **長期休業中（1日8時間以内）：** ${s.vacationDays}日、8時間を超えた日 ${s.vacationDaysOver.length === 0 ? 'なし' : s.vacationDaysOver.map(d => `${jpDate(d.date)} 計${h(d.hours)}時間`).join('、')}`);
    }

    lines.push('', `| 日付 | ${labels.map(cell).join(' | ')}${labels.length ? ' | ' : ''}他の勤務先 計 | 当店のシフト | 備考 |`);
    lines.push(`| --- | ${labels.map(() => '---: | ').join('')}---: | --- | --- |`);
    for (const day of s.days) {
        const other = s.otherByDay.get(day);
        const otherCells = labels.map(label => (other?.get(label) ? h(other.get(label) as number) : ''));
        const otherTotal = other ? [...other.values()].reduce((a, b) => a + b, 0) : 0;
        const here = (s.hereByDay.get(day) ?? []).sort((a, b) => a.startTime.localeCompare(b.startTime));
        const hereText = here.map(sh => `${sh.startTime}–${sh.endTime}（${h(sh.calculatedHours || 0)}h）`).join('、');
        const notes: string[] = [];
        if (tracker.isVacationDay(day)) notes.push(over.has(day) ? '長期休業・8時間超' : '長期休業');
        lines.push(`| ${jpDate(day)} | ${otherCells.join(' | ')}${labels.length ? ' | ' : ''}${otherTotal ? h(otherTotal) : ''} | ${cell(hereText)} | ${notes.join('、')} |`);
    }

    lines.push(
        '',
        [
            '数字の単位は時間で、休憩時間と有給休暇は含めていません。',
            s.peak ? '「最も多い連続7日間」は、対象期間の前後6日も含めて起点を1日ずつずらしながら7日間の合計を出し、最も多かった期間です。' : '',
            s.vacationDaysOver.length ? '長期休業中の「計」は他の勤務先と当店の合計です。' : ''
        ].join(''),
        '',
        `根拠：出入国在留管理庁「「留学」の在留資格に係る資格外活動許可について」の「１週について２８時間以内（教育機関の長期休業期間にあっては、１日について８時間以内）」（<${ISA_STUDENT_WORK_URL}>\u3000${DECLARATION_RULE_CHECKED}閲覧）。出入国管理及び難民認定法施行規則第19条第5項第1号（<${EGOV_ORDINANCE_URL}>）。`,
        '',
        `作成日：${created}\u3000\u3000氏名：＿＿＿＿＿＿＿＿＿＿`,
        ''
    );
    return lines.join('\n');
}

/** Characters that cannot appear in a file name on some systems. */
export function declarationFileName(employer: string, start: string, end: string): string {
    const safe = employer.replace(/[\\/:*?"<>|#^[\]]/g, '-').trim() || 'employer';
    return `勤務時間の申告 ${safe} ${start} to ${end}.md`;
}

export type DeclarationPeriod = 'week' | 'month';

/** Monday to Sunday around the date, or the calendar month. */
export function declarationRange(kind: DeclarationPeriod, date: string): { start: string; end: string } {
    const m = moment(date, 'YYYY-MM-DD');
    if (kind === 'month') return { start: m.clone().startOf('month').format('YYYY-MM-DD'), end: m.clone().endOf('month').format('YYYY-MM-DD') };
    return { start: m.clone().startOf('isoWeek').format('YYYY-MM-DD'), end: m.clone().endOf('isoWeek').format('YYYY-MM-DD') };
}
