import test, { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { Modal, locale } from './shims/obsidian';
import { DashboardView } from '../src/dashboardView';
import JapanWorkSecretaryPlugin from '../src/main';
import { JapanWorkSecretarySettingTab } from '../src/settings';
import { Shift } from '../src/data';
import { moment } from '../src/time';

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
