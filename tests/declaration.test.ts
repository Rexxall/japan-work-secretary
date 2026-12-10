// The hours sheet for one employer, and the shared shift expansion the dashboard now uses.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { moment } from 'obsidian';
import { buildDeclarationNote, declarationFileName, declarationRange, summarizeDeclaration, DeclarationInput } from '../src/declaration';
import { expandShiftsInRange } from '../src/shiftRange';
import { Shift, StoreConfig, normalizeStoreConfigs } from '../src/data';

const stores: StoreConfig[] = normalizeStoreConfigs([
    { id: 'a', name: 'ローソン新宿', aliases: ['Lawson'], baseWage: 1200, morningWage: 1200, eveningWage: 1200, nightWage: 1500 },
    { id: 'b', name: '松屋高田馬場', aliases: [], baseWage: 1300, morningWage: 1300, eveningWage: 1300, nightWage: 1600 },
    { id: 'c', name: 'Cafe | Two', aliases: [], baseWage: 1250, morningWage: 1250, eveningWage: 1250, nightWage: 1500 }
] as StoreConfig[]);

const displayName = (storeName: string) => stores.find(s => s.name === storeName || s.aliases.includes(storeName))?.name ?? storeName;

function shift(date: string, storeName: string, hours: number, extra: Partial<Shift> = {}): Shift {
    return { id: `${date}-${storeName}-${hours}`, date, startTime: '17:00', endTime: '21:00', storeName, calculatedHours: hours, calculatedWage: 98765, ...extra };
}

function input(shifts: Shift[], extra: Partial<DeclarationInput> = {}): DeclarationInput {
    return {
        employer: stores[0], start: '2026-12-07', end: '2026-12-13', shifts, vacationPeriods: [],
        showOtherNames: false, displayName, now: new Date('2026-12-10T03:00:00Z'), ...extra
    };
}

test('other workplaces are numbered by first appearance and their names are hidden by default', () => {
    const note = buildDeclarationNote(input([
        shift('2026-12-08', '松屋高田馬場', 4),
        shift('2026-12-07', 'Cafe | Two', 3),
        shift('2026-12-09', 'ローソン新宿', 5)
    ]));
    assert.doesNotMatch(note, /松屋|Cafe/);
    assert.match(note, /\| 日付 \| 他の勤務先1 \| 他の勤務先2 \| 他の勤務先 計 \| 当店のシフト \| 備考 \|/);
    assert.match(note, /12\/7（月） \| 3 \|  \| 3 \|/);
    assert.match(note, /12\/8（火） \|  \| 4 \| 4 \|/);
    assert.match(note, /2か所（名称は伏せています）/);
    assert.match(note, /提出先：\*\* ローソン新宿 御中/);
});

test('names show only when asked, with table pipes escaped', () => {
    const note = buildDeclarationNote(input([shift('2026-12-07', 'Cafe | Two', 3)], { showOtherNames: true }));
    assert.match(note, /\| 日付 \| Cafe \\\| Two \| 他の勤務先 計 \|/);
    assert.doesNotMatch(note, /名称は伏せています/);
});

test('no wage, income or yen anywhere in the sheet', () => {
    const note = buildDeclarationNote(input([shift('2026-12-07', '松屋高田馬場', 4), shift('2026-12-08', 'ローソン新宿', 4)]));
    assert.doesNotMatch(note, /98765|¥|円|給与|時給|収入|wage|pay/i);
});

test('the sheet is one table and says it is a personal reference record with the rule source and date', () => {
    const note = buildDeclarationNote(input([shift('2026-12-07', '松屋高田馬場', 4)]));
    assert.equal(note.split('\n').filter(line => /^\| ---/.test(line)).length, 1);
    assert.match(note, /本人が自分の勤務記録から作成した参考記録です。公的な様式ではありません。/);
    assert.match(note, /１週について２８時間以内（教育機関の長期休業期間にあっては、１日について８時間以内）/);
    assert.match(note, /<https:\/\/www\.moj\.go\.jp\/isa\/applications\/procedures\/nyuukokukanri07_00003\.html>\u30002026-12-10閲覧/);
    assert.match(note, /^---\ntype: japan-work-hours-declaration\nemployer: "ローソン新宿"/);
    assert.match(note, /^cssclasses: \["jws-hours-sheet"\]$/m);
});

test('aliases count as this employer and appear as its scheduled shifts; paid leave and samples are left out', () => {
    const s = summarizeDeclaration(input([
        shift('2026-12-10', 'Lawson', 4, { startTime: '18:00', endTime: '22:00' }),
        shift('2026-12-11', '松屋高田馬場', 8, { isPaidLeave: true }),
        shift('2026-12-12', '松屋高田馬場', 5, { isSample: true })
    ]));
    assert.equal(s.otherHours, 0);
    assert.deepEqual(s.otherWorkplaces, []);
    const note = buildDeclarationNote(input([shift('2026-12-10', 'Lawson', 4, { startTime: '18:00', endTime: '22:00' })]));
    assert.match(note, /12\/10（木） \|  \| 18:00–22:00（4h） \|/);
    assert.match(note, /この期間はありません/);
});

test('a store removed from settings still counts as another workplace', () => {
    const s = summarizeDeclaration(input([shift('2026-12-08', '昔の店', 3)]));
    assert.deepEqual(s.otherWorkplaces, ['他の勤務先1']);
    assert.equal(s.otherHours, 3);
});

test('the busiest 7 days combine both sides and reach into the days just before the period', () => {
    // 6 h on each of Dec 3-6 at another shop, then 4 h here on Dec 7: Dec 1-7 holds 28 h, Dec 3-9 holds 32 h.
    const shifts = [
        ...['2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'].map(d => shift(d, '松屋高田馬場', 6)),
        shift('2026-12-07', 'ローソン新宿', 4),
        shift('2026-12-09', 'ローソン新宿', 4)
    ];
    const s = summarizeDeclaration(input(shifts));
    assert.deepEqual(s.peak, { start: '2026-12-03', end: '2026-12-09', total: 32, other: 24, here: 8, mixesVacation: false });
    // Only hours inside the period are listed as the other workplaces' total.
    assert.equal(s.otherHours, 0);
    assert.match(buildDeclarationNote(input(shifts)), /28時間を4時間超えています/);
});

test('exactly 28 hours is within the limit', () => {
    const shifts = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'].map(d => shift(d, '松屋高田馬場', 4));
    assert.match(buildDeclarationNote(input(shifts)), /計28時間（他の勤務先28時間・当店0時間）、28時間まで残り0時間/);
});

test('long vacation days follow the 8-hour day and a mixed week is flagged', () => {
    const shifts = [shift('2026-12-12', '松屋高田馬場', 5), shift('2026-12-12', 'ローソン新宿', 4), shift('2026-12-08', '松屋高田馬場', 3)];
    const note = buildDeclarationNote(input(shifts, { vacationPeriods: [{ start: '2026-12-12', end: '2027-01-05' }] }));
    assert.match(note, /長期休業中（1日8時間以内）：\*\* 2日、8時間を超えた日 12\/12（土） 計9時間/);
    assert.match(note, /12\/12（土） \| 5 \| 5 \| 17:00–21:00（4h） \| 長期休業・8時間超 \|/);
    assert.match(note, /12\/13（日） \|  \|  \|  \| 長期休業 \|/);
    assert.match(note, /長期休業が混ざる週の数え方は公式ページに書かれていないため/);
});

test('a period wholly inside the vacation has no 28-hour line', () => {
    const note = buildDeclarationNote(input([shift('2026-12-08', '松屋高田馬場', 7)], { vacationPeriods: [{ start: '2026-11-20', end: '2026-12-31' }] }));
    assert.doesNotMatch(note, /最も多い連続7日間/);
    assert.match(note, /8時間を超えた日 なし/);
});

test('week runs Monday to Sunday, month is the calendar month', () => {
    assert.deepEqual(declarationRange('week', '2026-12-10'), { start: '2026-12-07', end: '2026-12-13' });
    assert.deepEqual(declarationRange('week', '2026-12-13'), { start: '2026-12-07', end: '2026-12-13' });
    assert.deepEqual(declarationRange('month', '2027-02-14'), { start: '2027-02-01', end: '2027-02-28' });
});

test('file name keeps the store name but drops characters a file system or link cannot hold', () => {
    assert.equal(declarationFileName('A/B: 店 #1', '2026-12-01', '2026-12-31'), '勤務時間の申告 A-B- 店 -1 2026-12-01 to 2026-12-31.md');
});

// Existing users: the dashboard's shift list comes from the shared function and must not change.
const wageSettings = {
    baseWage: 1200, morningWage: 1300, eveningWage: 1440, nightWage: 1500, holidayBonus: 0, commutingAllowance: 0,
    overtimeRate: 1.25, customHolidays: [], storeConfigs: stores
} as never;

test('shared expansion: one-off shifts, recurring days, exceptions, date bounds and duplicates as before', () => {
    const data = {
        shifts: [
            { id: 'm1', date: '2026-12-08', startTime: '17:00', endTime: '21:00', storeName: 'ローソン新宿', calculatedHours: 0, calculatedWage: 0, breakConfirmed: true },
            { id: 'gone', date: '2026-12-09', startTime: '10:00', endTime: '12:00', storeName: '昔の店', calculatedHours: 2, calculatedWage: 2400 }
        ] as Shift[],
        recurringShifts: [
            { id: 'r-tue', dayOfWeek: 2, startTime: '17:00', endTime: '21:00', storeName: 'ローソン新宿' },
            { id: 'r-thu', dayOfWeek: 4, startTime: '09:00', endTime: '13:00', storeName: '松屋高田馬場', exceptions: ['2026-12-10'] },
            { id: 'r-sat', dayOfWeek: 6, startTime: '10:00', endTime: '14:00', storeName: '松屋高田馬場', startDate: '2026-12-13' }
        ]
    };
    const out = expandShiftsInRange(data, wageSettings, moment('2026-12-07'), moment('2026-12-13'));
    assert.deepEqual(out.map(s => `${s.id}|${s.date}|${s.calculatedHours}`), [
        'm1|2026-12-08|4',
        'gone|2026-12-09|2'
    ]);
    assert.equal(out[1].calculatedWage, 2400, 'a removed store keeps its saved pay');
    const next = expandShiftsInRange(data, wageSettings, moment('2026-12-14'), moment('2026-12-20'));
    assert.deepEqual(next.map(s => s.id), ['recurring::r-tue::2026-12-15', 'recurring::r-thu::2026-12-17', 'recurring::r-sat::2026-12-19']);
});

test('no new setting: the command keeps its choices in the dialog only', () => {
    const settingsSource = readFileSync('src/settings.ts', 'utf8');
    assert.doesNotMatch(settingsSource, /declaration|showOtherNames/i);
    const dashboardSource = readFileSync('src/dashboardView.ts', 'utf8');
    assert.match(dashboardSource, /expandShiftsInRange\(this\.plugin\.shiftData, this\.plugin\.settings, start, end\)/);
});

test('URLs are angle-bracket links, so the Japanese punctuation after them is not swallowed into the link', () => {
    const note = buildDeclarationNote(input([shift('2026-12-07', '松屋高田馬場', 4)]));
    for (const url of note.match(/https?:\/\/[^\s<>]+/g) ?? []) assert.match(url, /^https:\/\/[\x21-\x7e]+$/, url);
    assert.match(note, /<https:\/\/laws\.e-gov\.go\.jp\/law\/356M50000010054>/);
});

test('the sheet keeps its own print class first and adds the note class from settings once', () => {
    const note = buildDeclarationNote(input([], { cssClasses: ['jws-hours-sheet', 'jws-note'] }));
    assert.match(note, /^cssclasses: \["jws-hours-sheet","jws-note"\]$/m);
});

test('the sheet styles reach only the sheet and its dialog, so other notes and dialogs look the same', () => {
    const css = readFileSync('styles/plugin.css', 'utf8');
    const block = css.slice(css.indexOf('/* Hours at other workplaces'));
    const selectors = block.replace(/\/\*[\s\S]*?\*\//g, '').match(/[^{}]+(?=\{)/g) ?? [];
    for (const selector of selectors.map(s => s.trim()).filter(s => !s.startsWith('@media'))) {
        for (const part of selector.replace(/\([^)]*\)/g, '()').split(',')) assert.match(part, /jws-hours-sheet|jws-declaration-(dialog|date)/, part);
    }
});
