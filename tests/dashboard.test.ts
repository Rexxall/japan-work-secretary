import test, { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { Modal, locale } from './shims/obsidian';
import { DashboardView } from '../src/dashboardView';
import JapanWorkSecretaryPlugin from '../src/main';
import { ParsedShiftDraft } from '../src/aiParser';
import { ShiftReviewModal } from '../src/reviewModal';
import { JapanWorkSecretarySettingTab } from '../src/settings';
import { Shift } from '../src/data';
import { moment } from '../src/time';
import { MacCalendarSync } from '../src/macCalendarSync';

/** Only the elements used by the calendar, shift forms and time card. */
class Element {
    children: Element[] = [];
    classes = new Set<string>();
    text = '';
    value = '';
    type = '';
    click!: () => Promise<void>;
    oninput!: () => void;
    doubleClick!: () => void;

    createEl(_tag: string, options?: { cls?: string; text?: string; attr?: Record<string, string> }) {
        const el = new Element();
        el.addClass(...(options?.cls ?? '').split(' '));
        el.text = options?.text ?? '';
        el.type = options?.attr?.type ?? '';
        el.value = options?.attr?.value ?? '';
        this.children.push(el);
        return el;
    }
    createDiv = this.createEl.bind(this, 'div');
    createSpan = this.createEl.bind(this, 'span');
    addClass(...names: string[]) { names.forEach(name => this.classes.add(name)); }
    removeClass(...names: string[]) { names.forEach(name => this.classes.delete(name)); }
    toggleClass() {}
    setAttr() {}
    setAttribute() {}
    setText(text: string) { this.text = text; }
    appendText(text: string) { this.text += text; }
    empty() { this.children = []; this.text = ''; }
    onClickEvent(callback: () => Promise<void>) { this.click = callback; }
    addEventListener(name: string, callback: (event: unknown) => void) {
        if (name === 'dblclick') this.doubleClick = () => callback({ target: { closest: () => null }, stopPropagation() {} });
    }
    all(): Element[] { return [this, ...this.children.flatMap(child => child.all())]; }
    find(cls: string) { return this.all().find(el => el.classes.has(cls))!; }
    content() { return this.all().map(el => el.text).join(' '); }
}

const date = '2026-12-12';
const shift = (date: string, startTime: string, endTime: string): Shift => ({
    id: date + startTime, date, startTime, endTime, storeName: 'Store A', calculatedHours: 0, calculatedWage: 0
});

async function dashboard(shifts: Shift[]) {
    const plugin = new JapanWorkSecretaryPlugin({} as never, {} as never);
    plugin.loadData = async () => ({ settings: { vacationPeriods: ['2026-12-07~2026-12-13'] }, data: { shifts } });
    await plugin.loadDataStore();
    const view = new DashboardView({} as never, plugin);
    view.currentViewDate = view.selectedDate = moment(date);
    view.render = () => {};
    return view;
}

function openForm(t: TestContext, view: DashboardView, target: string) {
    const grid = new Element();
    const contentEl = new Element();
    t.mock.method(Modal.prototype, 'open', function (this: { onOpen(): void }) {
        Object.assign(this, { contentEl, modalEl: new Element(), titleEl: new Element() });
        this.onOpen();
    });
    view.renderCalendar(grid as never);
    grid.find(target).doubleClick();
    return contentEl;
}

test('editing a loaded 24:00–00:00 shift keeps zero hours and pay', async t => {
    const view = await dashboard([shift(date, '24:00', '00:00')]);
    const [loaded] = view.plugin.shiftData.shifts;
    assert.deepEqual([loaded.calculatedHours, loaded.calculatedWage], [0, 0]);
    let saved: Shift[] = [];
    view.plugin.saveData = async store => { saved = store.data.shifts; };
    const form = openForm(t, view, 'jws-shift');
    await form.find('mod-cta').click();
    assert.equal(saved.length, 1);
    assert.deepEqual([saved[0].calculatedHours, saved[0].calculatedWage], [0, 0]);
    assert.deepEqual([saved[0].date, saved[0].startTime, saved[0].endTime], ['2026-12-13', '00:00', '00:00']);
    assert.match(form.find('jws-preview').content(), /¥0.* 0 h/);
});

test('quick add shows the mixed week total alongside the overnight warning', async t => {
    const view = await dashboard([
        shift('2026-12-09', '09:00', '15:00'),
        shift('2026-12-10', '09:00', '15:00'),
        shift('2026-12-11', '09:00', '16:00')
    ]);
    const form = openForm(t, view, 'is-selected');
    const [start, end] = form.all().filter(el => el.type === 'time');
    start.value = '22:00';
    end.value = '07:00';
    const check = form.find('jws-peak-check');
    try {
        for (const [language, night, week, note] of [
            ['en', /9 h shift is over 8 h/, /Busiest 7 days with this shift: 28 h/, /Needs checking/],
            ['zh-CN', /这班工作 9 小时/, /最忙的 7 天.*共 28 小时/, /需核实/],
            ['ja', /この勤務は9時間/, /7日間.*合計は28:00/, /ご確認ください/]
        ] as const) {
            locale.language = language;
            end.oninput();
            assert.match(check.content(), night);
            assert.match(check.content(), week);
            assert.match(check.content(), note);
            assert.deepEqual([...check.classes].filter(c => c.startsWith('is-')), ['is-danger']);
        }
    } finally {
        locale.language = 'en';
    }

    // The first nine hours also put the calendar day over 8 h.
    view.plugin.shiftData.shifts = [];
    start.value = '15:00';
    end.value = '02:00';
    end.oninput();
    assert.match(check.content(), /9 h that day is over 8 h/);
    assert.match(check.content(), /11 h shift is over 8 h/);
    assert.match(check.content(), /Busiest 7 days with this shift: 11 h/);
    assert.match(check.content(), /Needs checking/);
});

test('time card distinguishes overnight shift excess from calendar day excess', async () => {
    const view = await dashboard([{ ...shift(date, '15:00', '02:00'), breakMinutes: 0, breakConfirmed: true }]);
    try {
        for (const [language, night, day] of [
            ['en', /Shift.*3:00/, /Daily total.*1:00/],
            ['zh-CN', /单班.*3:00/, /当天累计.*1:00/],
            ['ja', /この勤務.*3:00/, /12\/12の合計.*1:00/]
        ] as const) {
            locale.language = language;
            const card = new Element();
            view['renderTimeCard'](card as never, 0, view.plugin.shiftData.shifts);
            assert.match(card.find('jws-tc-stamp').content(), night);
            assert.match(card.find('jws-tc-answer').content(), day);
        }
    } finally {
        locale.language = 'en';
    }
});

// ─── Checks before a shift is saved ───────────────────────────────────────────

const day = (d: string, startTime: string, endTime: string, extra: Partial<Shift> = {}): Shift => ({ ...shift(d, startTime, endTime), breakMinutes: 0, breakConfirmed: true, ...extra });
const weekly = (dayOfWeek: number, startTime: string, endTime: string) => ({ id: `w${dayOfWeek}`, dayOfWeek, startTime, endTime, storeName: 'Store A' });
const timesOf = (view: DashboardView) => view.plugin.shiftData.shifts.map(s => `${s.date} ${s.startTime}-${s.endTime}`);

/** A dashboard with no long vacation and nothing written to disk, on the given day. */
async function termDashboard(shifts: Shift[], on = date) {
    const view = await dashboard(shifts);
    view.plugin.settings.vacationPeriods = [];
    view.plugin.saveData = async () => {};
    view.currentViewDate = view.selectedDate = moment(on);
    return view;
}

function quickAdd(t: TestContext, view: DashboardView, startTime: string, endTime: string) {
    const form = openForm(t, view, 'is-selected');
    const [start, end] = form.all().filter(el => el.type === 'time');
    start.value = startTime;
    end.value = endTime;
    end.oninput();
    return { check: form.find('jws-peak-check'), save: form.find('mod-cta') };
}

function review(view: DashboardView, drafts: ParsedShiftDraft[]) {
    const modal = new ShiftReviewModal({} as never, view.plugin, drafts, 'x', async () => {});
    const contentEl = new Element();
    Object.assign(modal, { contentEl, modalEl: new Element(), setTitle() {}, close() {} });
    modal.onOpen();
    return contentEl.all().filter(el => el.classes.has('jws-review-row')).map(row => ({ text: row.find('jws-review-info').content(), ticked: !row.classes.has('is-off') }));
}
const draft = (d: string, startTime: string, endTime: string, storeName = 'Store A'): ParsedShiftDraft => ({ date: d, startTime, endTime, storeName });

test('the roster check counts weekly shifts toward the 28 hours', async () => {
    const view = await termDashboard([]);
    view.plugin.shiftData.recurringShifts = [1, 2, 3, 4, 5].map(d => weekly(d, '17:00', '22:00'));
    assert.match(review(view, [draft('2026-11-14', '09:00', '15:00')])[0].text, /31 h in 7 days/);
    // A roster row that is the weekly shift itself is one shift, also with midnight written the other way.
    view.plugin.shiftData.recurringShifts = [1, 2, 3, 4].map(d => weekly(d, '17:00', '00:00'));
    const [same] = review(view, [draft('2026-11-12', '17:00', '24:00')]);
    assert.doesNotMatch(same.text, /in 7 days|Overlaps/);
    assert.equal(same.ticked, true);
});

test('the roster check splits a night shift at midnight', async () => {
    const view = await termDashboard([...['21', '22', '23', '24'].map(d => day(`2026-12-${d}`, '09:00', '15:00')), day('2026-12-26', '09:00', '12:00')]);
    assert.match(review(view, [draft('2026-12-19', '22:00', '02:00')])[0].text, /29 h in 7 days/);
    // In the long vacation the shift itself is over 8 h, though neither calendar day is.
    view.plugin.settings.vacationPeriods = ['2026-12-07~2026-12-13'];
    assert.match(review(view, [draft('2026-12-08', '18:00', '04:00')])[0].text, /Over 8 h/);
});

test('a roster row that overlaps a saved shift at the same store is flagged and left for the user to choose', async () => {
    const view = await termDashboard([day('2026-12-18', '17:00', '21:00')]);
    const [changed] = review(view, [draft('2026-12-18', '16:00', '22:00')]);
    assert.match(changed.text, /Overlaps 12\/18 17:00–21:00/);
    assert.equal(changed.ticked, false);
    assert.deepEqual(timesOf(view), ['2026-12-18 17:00-21:00'], 'nothing is deleted');
    // Back to back is no overlap.
    assert.deepEqual(review(view, [draft('2026-12-18', '21:00', '23:00')]).map(r => [r.ticked, /Overlaps/.test(r.text)]), [[true, false]]);
    // The night before runs into the morning; a weekly shift counts too.
    view.plugin.shiftData.shifts = [day('2026-12-17', '22:00', '06:00')];
    view.plugin.shiftData.recurringShifts = [weekly(6, '17:00', '22:00')];
    const rows = review(view, [draft('2026-12-18', '05:00', '09:00'), draft('2026-12-19', '18:00', '21:00')]);
    assert.match(rows[0].text, /Overlaps 12\/17 22:00–06:00/);
    assert.match(rows[1].text, /Overlaps 12\/19 17:00–22:00/);
});

test('a saved shift under an alias is still the same store', async () => {
    const view = await termDashboard([day('2026-12-18', '17:00', '21:00', { storeName: 'A' })]);
    assert.equal(review(view, [draft('2026-12-18', '18:00', '22:00')])[0].ticked, false);
    // Another store at the same time is a clash to see, not the same shift read twice.
    const [other] = review(view, [draft('2026-12-18', '18:00', '22:00', 'Store B')]);
    assert.match(other.text, /Overlaps/);
    assert.equal(other.ticked, true);
});

test('a roster row far from today asks to check the year', async () => {
    const view = await termDashboard([]);
    const far = moment().subtract(11, 'months').format('YYYY-MM-DD');
    const near = moment().add(10, 'days').format('YYYY-MM-DD');
    const rows = review(view, [draft(far, '17:00', '22:00'), draft(near, '17:00', '22:00')]);
    assert.match(rows[0].text, /Check the year/);
    assert.doesNotMatch(rows[1].text, /Check the year/);
});

test('opening a weekly shift and closing it changes nothing; saving replaces that one day', async t => {
    const view = await termDashboard([]);
    let writes = 0;
    view.plugin.saveData = async () => { writes++; };
    view.plugin.shiftData.recurringShifts = [weekly(6, '17:00', '21:00')];
    const form = openForm(t, view, 'is-recurring');
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.deepEqual([writes, timesOf(view), view.plugin.shiftData.recurringShifts[0].exceptions ?? []], [0, [], []]);
    form.all().filter(el => el.type === 'time')[1].value = '22:00';
    form.find('dropdown').value = 'Store A';
    await form.find('mod-cta').click();
    const [saved] = view.plugin.shiftData.shifts;
    assert.deepEqual([saved.startTime, saved.endTime, saved.calculatedHours], ['17:00', '22:00', 5]);
    assert.deepEqual(view.plugin.shiftData.recurringShifts[0].exceptions, [saved.date]);
    assert.equal(view.getShiftsInRange(moment(saved.date), moment(saved.date)).length, 1);
});

test('adding a night shift checks the 7 days that start the next morning', async t => {
    const view = await termDashboard([...['21', '22', '23', '24'].map(d => day(`2026-12-${d}`, '09:00', '15:00')), day('2026-12-26', '09:00', '12:00')], '2026-12-19');
    const { check } = quickAdd(t, view, '22:00', '02:00');
    assert.match(check.content(), /29 h in 12\/20–12\/26/);
    assert.ok(check.classes.has('is-danger'));
});

test('adding a night shift checks the 8 hours of a long-vacation next day', async t => {
    const view = await termDashboard([day('2026-12-20', '09:00', '16:00')], '2026-12-19');
    view.plugin.settings.vacationPeriods = ['2026-12-19~2027-01-06'];
    const { check } = quickAdd(t, view, '22:00', '02:00');
    assert.match(check.content(), /12\/20.*9 h/);
    assert.ok(check.classes.has('is-danger'));
});

test('six shifts of 4 h 40 are exactly 28 hours, not over; one more minute is', async t => {
    const view = await termDashboard(['21', '22', '23', '24', '25'].map(d => day(`2026-12-${d}`, '09:00', '13:40')), '2026-12-26');
    const exact = quickAdd(t, view, '09:00', '13:40');
    assert.doesNotMatch(exact.check.content(), /over 28 h/);
    assert.equal(exact.save.text, 'Save');
    const over = quickAdd(t, view, '09:00', '13:41');
    assert.match(over.check.content(), /over 28 h/);
});

test('a shift that overlaps a night shift or a weekly shift is not saved', async t => {
    for (const [saved, rules, start, end] of [
        [[day(date, '22:00', '06:00')], [], '23:00', '03:00'],
        [[day('2026-12-11', '22:00', '06:00')], [], '05:00', '09:00'],
        [[day('2026-12-13', '00:00', '05:00')], [], '22:00', '02:00'],
        [[], [weekly(6, '17:00', '22:00')], '18:00', '21:00']
    ] as [Shift[], ReturnType<typeof weekly>[], string, string][]) {
        const before = saved.length;
        const view = await termDashboard(saved);
        view.plugin.shiftData.recurringShifts = rules;
        const { save } = quickAdd(t, view, start, end);
        await save.click();
        assert.equal(view.plugin.shiftData.shifts.length, before, `${start}-${end}`);
    }
    const free = await termDashboard([day('2026-12-11', '22:00', '06:00')]);
    await quickAdd(t, free, '06:00', '10:00').save.click();
    assert.equal(free.plugin.shiftData.shifts.length, 2, 'starting as the night shift ends is fine');
});

// ─── Pay over a period ────────────────────────────────────────────────────────

/** Every hour at ¥1,200, so the overtime premium is ¥300 an hour. */
async function flatPay(shifts: Shift[], commutingAllowance = 0) {
    const view = await termDashboard([]);
    const flat = { baseWage: 1200, morningWage: 1200, eveningWage: 1200, nightWage: 1200, holidayBonus: 0, commutingAllowance };
    for (const store of view.plugin.settings.storeConfigs) { Object.assign(store, flat); store.wageBands?.forEach(band => Object.assign(band, flat)); }
    view.plugin.shiftData.shifts = shifts;
    return (start: string, end: string) => view['getMonthlyWage'](moment(start), moment(end));
}

test('a week across two months keeps its overtime, in the month the hours over 40 were worked', async () => {
    const pay = await flatPay(['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05'].map(d => day(d, '09:00', '17:00')));
    assert.equal(pay('2026-11-30', '2026-12-05'), 60000);
    assert.equal(pay('2026-11-01', '2026-11-30'), 9600);
    assert.equal(pay('2026-12-01', '2026-12-31'), 50400);
    assert.equal(pay('2026-12-01', '2026-12-04'), 38400, 'nothing over 40 yet');
});

test('paid leave is not worked time: it adds no overtime and is paid for the hours scheduled', async () => {
    const worked = ['22', '23', '24', '25', '26'].map(d => day(`2026-12-${d}`, '09:00', '17:00'));
    const pay = await flatPay([day('2026-12-21', '09:00', '17:00', { isPaidLeave: true }), ...worked]);
    assert.equal(pay('2026-12-21', '2026-12-27'), 57600);
    const short = await flatPay([day('2026-12-21', '10:00', '14:00', { isPaidLeave: true })]);
    assert.equal(short('2026-12-21', '2026-12-21'), 4800);
});

test('the daily commuting allowance is paid once a day per store', async () => {
    const split = [day('2026-12-25', '09:00', '12:00'), day('2026-12-25', '14:00', '17:00'), day('2026-12-26', '09:00', '12:00')];
    assert.equal((await flatPay(split, 500))('2026-12-25', '2026-12-26'), 9 * 1200 + 2 * 500);
});

test('editing the second shift of a day does not add the commuting allowance again', async t => {
    const view = await termDashboard([day(date, '09:00', '11:00'), day(date, '13:00', '15:00')]);
    for (const band of view.plugin.settings.storeConfigs[0].wageBands!) band.commutingAllowance = 500;
    const grid = new Element();
    const contentEl = new Element();
    t.mock.method(Modal.prototype, 'open', function (this: { onOpen(): void }) {
        Object.assign(this, { contentEl, modalEl: new Element(), titleEl: new Element() });
        this.onOpen();
    });
    view.renderCalendar(grid as never);
    grid.all().filter(el => el.classes.has('jws-shift') && el.doubleClick)[1].doubleClick();
    contentEl.all().filter(el => el.type === 'time')[1].value = '16:00';
    contentEl.find('dropdown').value = 'Store A';
    await contentEl.find('mod-cta').click();
    assert.deepEqual([view.plugin.shiftData.shifts[1].endTime, view.plugin.shiftData.shifts[1].calculatedWage], ['16:00', 3600]);
});

test('hours over 40 are paid at the rate of the day they are worked', async () => {
    const pay = await flatPay([...['23', '24', '25', '26', '27'].map(d => day(`2026-11-${d}`, '09:00', '17:00')), day('2026-11-28', '09:00', '11:00')]);
    assert.equal(pay('2026-11-23', '2026-11-29'), 50400 + 600);
    const view = await termDashboard([]);
    const flat = (wage: number) => ({ baseWage: wage, morningWage: wage, eveningWage: wage, nightWage: wage, holidayBonus: 0, commutingAllowance: 0 });
    view.plugin.settings.storeConfigs = [1600, 1200].map((wage, i) => ({ id: `s${i}`, name: `Store ${'AB'[i]}`, aliases: [], ...flat(wage), wageBands: [{ effectiveFrom: '0000-01-01', ...flat(wage) }] }));
    view.plugin.shiftData.shifts = [...['27', '28', '29', '30', '31'].map(d => day(`2026-07-${d}`, '09:00', '17:00')), day('2026-08-01', '09:00', '11:00', { storeName: 'Store B' })];
    assert.equal(view['getMonthlyWage'](moment('2026-08-01'), moment('2026-08-31')), 2 * 1200 + 2 * 300);
});

// ─── Settings ─────────────────────────────────────────────────────────────────

test('AI settings from before 1.9.0 survive the update', async () => {
    const plugin = new JapanWorkSecretaryPlugin({} as never, {} as never);
    plugin.loadData = async () => ({ settings: { aiProvider: 'deepseek', aiModel: 'deepseek-v4-pro', aiSecretName: 'my-deepseek' }, data: {} });
    assert.equal(await plugin.loadDataStore(), true);
    assert.deepEqual([plugin.settings.ai.provider, plugin.settings.ai.model, plugin.settings.ai.secretName], ['deepseek', 'deepseek-v4-pro', 'my-deepseek']);
    assert.equal('aiProvider' in plugin.settings, false);
    plugin.loadData = async () => null;
    await plugin.loadDataStore();
    assert.deepEqual([plugin.settings.ai.provider, plugin.settings.ai.model], ['openai', 'gpt-6-luna']);
});

test('a new wage band starts on the local date, also before 09:00 in Japan', async t => {
    const zone = process.env.TZ;
    process.env.TZ = 'Asia/Tokyo';
    t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-26T08:30:00+09:00') });
    try {
        const { plugin } = await termDashboard([]);
        Object.assign(plugin, { register() {} });
        const tab = new JapanWorkSecretarySettingTab({} as never, plugin);
        Object.assign(tab, { plugin, saveAndUpdate: async () => {}, watchGroups() {}, incomeSourcesDesc: () => '' });
        const add = (items: unknown): (() => void) | undefined => {
            if (!items || typeof items !== 'object') return undefined;
            const item = items as { addItem?: { name: string; action: () => void } };
            if (item.addItem?.name === 'Add wage band') return item.addItem.action;
            for (const value of Object.values(items)) { const found = add(value); if (found) return found; }
            return undefined;
        };
        add(tab.getSettingDefinitions())!();
        assert.equal(plugin.settings.storeConfigs[0].wageBands!.at(-1)!.effectiveFrom, '2026-12-26');
    } finally {
        if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone;
    }
});

test('editing a sample shift never promises or triggers a Calendar write', async t => {
    const view = await termDashboard([day(date, '13:00', '14:00', { isSample: true })]);
    view.plugin.calendarSyncOn = () => true;
    let calls = 0;
    view.plugin.syncShiftToCalendar = async () => { calls++; return 'created'; };
    const form = openForm(t, view, 'jws-shift');
    form.find('dropdown').value = 'Store A';
    await form.find('mod-cta').click();
    assert.equal(calls, 0);
    assert.doesNotMatch(form.content(), /Saving also updates the calendar event/);
});

test('smart sync remembers a custom title and notices changing it back to the default', async t => {
    const view = await termDashboard([day(date, '10:00', '11:00')]);
    const plugin = view.plugin;
    const [saved] = plugin.shiftData.shifts;
    const original = plugin.settings.eventTitlePrefix;
    const writes = t.mock.method(MacCalendarSync.prototype, 'syncShift', async () => 'updated');
    plugin.settings.eventTitlePrefix = 'Project';
    await plugin.syncShiftToCalendar(saved);
    assert.equal(plugin.isShiftCalendarSynced(saved), true);
    assert.equal((await plugin.smartSyncCalendar()).skipped, 1);
    assert.equal(writes.mock.callCount(), 1);
    plugin.settings.eventTitlePrefix = original;
    assert.equal(plugin.isShiftCalendarSynced(saved), false);
    assert.equal((await plugin.smartSyncCalendar()).updated, 1);
    assert.equal(writes.mock.callCount(), 2);
});

test('a calendar prefix cannot change while a write is in flight', async () => {
    const { plugin } = await termDashboard([]);
    Object.assign(plugin, { register() {}, saveSettings: async () => {}, refreshDashboards() {} });
    const tab = new JapanWorkSecretarySettingTab({} as never, plugin);
    Object.assign(tab, { plugin });
    const original = plugin.settings.eventTitlePrefix;
    plugin.ensureScheduleMutationAllowed = () => false;
    await tab.setControlValue('eventTitlePrefix', 'Test');
    assert.equal(plugin.settings.eventTitlePrefix, original);
    plugin.ensureScheduleMutationAllowed = () => true;
    await tab.setControlValue('eventTitlePrefix', 'Test');
    assert.equal(plugin.settings.eventTitlePrefix, 'Test');
});
