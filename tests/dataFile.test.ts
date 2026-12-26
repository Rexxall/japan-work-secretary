// data.json holds every shift. When it cannot be read, it is never written over without a copy, and Calendar is left alone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { App, PluginManifest } from 'obsidian';
import { Notice, Platform, net } from './shims/obsidian';
import JapanWorkSecretaryPlugin from '../src/main';
import { MacCalendarSync } from '../src/macCalendarSync';
import { DashboardView } from '../src/dashboardView';
import { RecurringShift, Shift } from '../src/data';
import { moment } from '../src/time';

// Nothing leaves these tests: every Calendar script is counted and refused, and a request fails the test it is made in.
let scripts = 0;
Object.assign(MacCalendarSync.prototype, { executeAppleScript: () => { scripts++; return Promise.reject(new Error('No Calendar in tests.')); } });
net.handler = () => { throw new Error('No network in tests.'); };
Object.assign(Platform, { isMacOS: true });
// Waiting for a sync tool takes no real time here, and the once-a-minute try is made by hand.
Object.assign(globalThis, { window: { setTimeout: (run: () => void) => setTimeout(run, 0), setInterval: () => 0 } });

const PATH = 'plugin/data.json';
const today = moment().format('YYYY-MM-DD');
const shift = (id: string, startTime = '09:00', endTime = '12:00'): Shift => ({ id, date: today, startTime, endTime, storeName: 'Cafe', calculatedHours: 3, calculatedWage: 3600 });
const rule: RecurringShift = { id: 'rule', dayOfWeek: moment().day(), startTime: '18:00', endTime: '20:00', storeName: 'Cafe' };
const store = (name: string) => ({ id: name, name, aliases: [], baseWage: 1200, morningWage: 1200, eveningWage: 1200, nightWage: 1500, holidayBonus: 0, commutingAllowance: 0 });
const record = (id: string) => ({ fingerprint: 'old', syncedAt: '2026-12-01T00:00:00Z', status: 'synced', calendarName: 'Work', source: 'manual', shift: { id, date: today, startTime: '09:00', endTime: '12:00', storeName: 'Cafe' } });
const fileOf = (...shifts: Shift[]) => JSON.stringify({
    settings: { ai: { provider: 'openai', model: 'm' }, calendarName: 'Work', syncToCalendar: true, storeConfigs: [store('Cafe')], vacationPeriods: ['2026-08-01~2026-08-31'] },
    data: { shifts, recurringShifts: [rule], calendarSyncState: { 'Work::a': record('a'), 'Work::gone': record('gone') } }
});

/** data.json as real bytes, read the way Obsidian does: null without a file, undefined when it cannot be parsed or read. */
async function start(files: Map<string, string>, locked = false) {
    const state = { locked, reads: 0, writes: 0, onRead: () => {} };
    const read = (file: string) => {
        if (state.locked) throw new Error('EACCES');
        return new TextEncoder().encode(files.get(file)).buffer;
    };
    const ready: (() => void)[] = [];
    const plugin = new JapanWorkSecretaryPlugin({
        workspace: { getLeavesOfType: () => [], onLayoutReady: (run: () => void) => ready.push(run) },
        vault: { adapter: {
            exists: async (file: string) => files.has(file),
            readBinary: async (file: string) => read(file),
            writeBinary: async (file: string, bytes: ArrayBuffer) => { files.set(file, new TextDecoder().decode(bytes)); }
        } }
    } as unknown as App, {} as PluginManifest);
    plugin.manifest = { dir: 'plugin' } as PluginManifest;
    plugin.loadData = async () => {
        state.reads++;
        state.onRead();
        if (!files.has(PATH)) return null;
        try { return JSON.parse(new TextDecoder().decode(read(PATH))) as unknown; } catch { return undefined; }
    };
    plugin.saveData = async (data: unknown) => { state.writes++; files.set(PATH, JSON.stringify(data)); };
    for (const name of ['register', 'registerInterval', 'addSettingTab', 'registerView', 'addCommand', 'registerBasesView']) Object.assign(plugin, { [name]: () => {} });
    await plugin.onload();
    ready.forEach(run => run());
    await new Promise(resolve => setTimeout(resolve, 5));
    const saved = () => JSON.parse(files.get(PATH)!) as { settings: { storeConfigs: { name: string }[]; vacationPeriods: string[]; calendarName: string }; data: { shifts: Shift[]; recurringShifts: RecurringShift[]; calendarSyncState: object } };
    const add = async (item: Shift) => { plugin.shiftData.shifts.push(item); await plugin.saveDataStore(); };
    return { plugin, state, saved, add, ids: () => saved().data.shifts.map(s => s.id).sort() };
}

for (const [name, content, locked] of [['half written', fileOf(shift('a')).slice(0, 90), false], ['empty', '', false], ['not readable', fileOf(shift('a')), true]] as const) {
    test(`starting while data.json is ${name} changes nothing, and the shifts come back`, async () => {
        const files = new Map([[PATH, content as string]]);
        const { plugin, state } = await start(files, locked);
        const view = new DashboardView({} as never, plugin);
        view.render = () => {};
        const rate = { rate: 0.05, provider: 'x', fetchedAt: '' };
        Object.assign(view, { fetchFrankfurterExchangeRate: async () => rate });
        view['ensurePaydayExchangeRate']('2026-12-25');
        await plugin.catchUp();
        await new Promise(resolve => setTimeout(resolve, 5));
        assert.deepEqual([[...files], state.writes], [[[PATH, content]], 0]);
        const settings = plugin.settings;
        files.set(PATH, fileOf(shift('a')));
        state.locked = false;
        await plugin.onExternalSettingsChange();
        assert.deepEqual(plugin.shiftData.shifts.map(s => s.id), ['a']);
        assert.equal(plugin.shiftData.recurringShifts.length, 1);
        assert.equal(plugin.settings, settings, 'an open settings tab keeps working');
        assert.deepEqual([settings.calendarName, settings.storeConfigs.map(s => s.name)], ['Work', ['Cafe']]);
        assert.deepEqual(plugin.shiftData.exchangeRates, { '2026-12-25': rate });
        assert.equal(state.writes, 0);
    });
}

test('nothing in Calendar is added, changed or deleted while data.json cannot be read', async () => {
    const files = new Map([[PATH, fileOf(shift('a'))]]);
    const { plugin, state, add } = await start(files, true);
    // Even with the switch on and a record of an event left in memory.
    const reach = async () => {
        scripts = 0;
        plugin.settings.syncToCalendar = true;
        plugin.settings.calendarName = 'Work';
        plugin.shiftData.calendarSyncState = { 'Work::a': record('a') } as never;
        await plugin.smartSyncCalendar();
        await plugin.syncAllShifts();
        await plugin.syncCalendarRange(today, today);
        await plugin.syncChangedRule('rule');
        await plugin.processRawShifts([shift('roster', '13:00', '14:00')]);
        await assert.rejects(plugin.syncShiftToCalendar(shift('b')), /data\.json/);
        await assert.rejects(plugin.deleteShiftFromCalendar(shift('a')), /data\.json/);
        return scripts;
    };
    assert.equal(await reach(), 0, 'not read since the start');
    await add(shift('c', '15:00', '16:00'));
    assert.equal(await reach(), 0, 'a save is waiting');
    assert.equal(files.get(PATH), fileOf(shift('a')));
    state.locked = false;
    await plugin.catchUp();
    // Readable again: only the event whose shift is gone is an old one.
    const deleted: string[] = [];
    const { syncShift, deleteShift } = MacCalendarSync.prototype;
    MacCalendarSync.prototype.syncShift = async () => 'updated';
    MacCalendarSync.prototype.deleteShift = async s => { deleted.push(s.id); return 'deleted'; };
    try {
        await plugin.smartSyncCalendar();
    } finally {
        Object.assign(MacCalendarSync.prototype, { syncShift, deleteShift });
    }
    assert.deepEqual(deleted, ['gone']);
});

test('after a damaged file was set aside, a sync deletes no event of the shifts it held', async () => {
    const files = new Map([[PATH, fileOf(shift('a')).slice(0, -5)]]);
    const { plugin, add } = await start(files);
    await add(shift('new', '15:00', '16:00'));
    assert.equal(files.size, 2);
    const deleted: string[] = [];
    const { syncShift, deleteShift } = MacCalendarSync.prototype;
    MacCalendarSync.prototype.syncShift = async () => 'created';
    MacCalendarSync.prototype.deleteShift = async s => { deleted.push(s.id); return 'deleted'; };
    try {
        await plugin.syncAllShifts();
    } finally {
        Object.assign(MacCalendarSync.prototype, { syncShift, deleteShift });
    }
    assert.deepEqual(deleted, []);
});

test('what was entered while data.json could not be read is added to what it holds', async () => {
    const files = new Map([[PATH, fileOf(shift('a'))]]);
    const { plugin, state, add, saved, ids } = await start(files, true);
    plugin.settings.storeConfigs.push(store('Bakery') as never);
    plugin.settings.vacationPeriods = ['2026-12-20~2026-12-31'];
    await plugin.loadSampleWeek();
    await add(shift('b', '15:00', '17:00'));
    // The same shift as one in the file, entered again.
    await add(shift('again'));
    plugin.shiftData.recurringShifts.push({ ...rule, id: 'rule2' }, { ...rule, id: 'rule3', startTime: '19:00' });
    await plugin.saveSettings();
    assert.equal(files.get(PATH), fileOf(shift('a')));
    assert.equal(files.size, 1);
    state.locked = false;
    await plugin.catchUp();
    assert.deepEqual(ids(), ['a', 'b']);
    assert.deepEqual(saved().data.recurringShifts.map(r => r.id), ['rule', 'rule3']);
    assert.deepEqual(Object.keys(saved().data.calendarSyncState).sort(), ['Work::a', 'Work::gone']);
    const names = saved().settings.storeConfigs.map(s => s.name);
    assert.equal(names[0], 'Cafe');
    assert.ok(names.includes('Bakery'));
    assert.equal(names.length, 2, 'the default stores are not added');
    assert.deepEqual([saved().settings.vacationPeriods, saved().settings.calendarName], [['2026-08-01~2026-08-31', '2026-12-20~2026-12-31'], 'Work']);
});

test('a save while the file is half written waits for the rest of it', async () => {
    const files = new Map([[PATH, fileOf(shift('a')).slice(0, 90)]]);
    const { state, add, ids } = await start(files);
    state.reads = 0;
    state.onRead = () => { if (state.reads === 3) files.set(PATH, fileOf(shift('a'))); };
    await add(shift('b', '15:00', '17:00'));
    assert.deepEqual(ids(), ['a', 'b']);
    assert.equal(files.size, 1);
});

test('a file that stays broken is copied byte for byte before it is written over, once', async () => {
    const files = new Map([[PATH, fileOf(shift('a'))]]);
    const { plugin, add, ids } = await start(files);
    const broken = fileOf(shift('a'), shift('x')).slice(0, -7);
    files.set(PATH, broken);
    await add(shift('b', '15:00', '17:00'));
    assert.deepEqual(ids(), ['a', 'b']);
    const copies = [...files].filter(([path]) => path !== PATH);
    assert.equal(copies.length, 1);
    assert.match(copies[0][0], /^plugin\/data-unreadable-\d{4}-\d\d-\d\d\.json$/);
    assert.equal(copies[0][1], broken);
    await plugin.saveDataStore();
    assert.equal(files.size, 2);
    files.set(PATH, '{');
    await plugin.saveDataStore();
    assert.equal(files.size, 3);
    assert.equal(files.get(copies[0][0]), broken, 'the first copy stays');
    files.set(PATH, '');
    await plugin.saveDataStore();
    assert.equal(files.size, 3, 'an empty file holds nothing to copy');
    assert.deepEqual(ids(), ['a', 'b']);
});

test('a file that can be neither read nor copied is left alone, and the change is saved later', async () => {
    const files = new Map([[PATH, fileOf(shift('a'))]]);
    const { plugin, state, add, ids } = await start(files);
    state.locked = true;
    await add(shift('b', '15:00', '17:00'));
    await plugin.catchUp();
    assert.equal(files.get(PATH), fileOf(shift('a')));
    assert.equal(plugin.shiftData.shifts.length, 2);
    state.locked = false;
    await plugin.catchUp();
    assert.deepEqual(ids(), ['a', 'b']);
});

test('a new install starts empty and saves as before', async () => {
    const files = new Map<string, string>();
    net.handler = () => ({ json: { '2027-01-01': '元日' } });
    try {
        const { add, ids } = await start(files);
        await add(shift('a'));
        assert.deepEqual(ids(), ['a']);
        assert.equal(files.size, 1);
        // Another start without a file does not see the first one's shifts.
        assert.equal((await start(new Map())).plugin.shiftData.shifts.length, 0);
    } finally {
        net.handler = () => { throw new Error('No network in tests.'); };
    }
});

/** Started on half a file, with one shift added before the rest arrived. */
async function halfStarted() {
    const files = new Map([[PATH, fileOf(shift('a')).slice(0, 90)]]);
    const device = await start(files);
    await device.add(shift('new', '15:00', '16:00'));
    assert.deepEqual([device.ids(), files.size], [['new'], 2]);
    return { files, ...device };
}

for (const how of ['the file change', 'the once-a-minute try', 'the next save'] as const) {
    test(`the whole file arriving after half of it was set aside is joined, seen at ${how}`, async () => {
        const { plugin, files, state, add, ids, saved } = await halfStarted();
        files.set(PATH, fileOf(shift('a'), shift('b', '13:00', '14:00')));
        state.writes = 0;
        if (how === 'the file change') await plugin.onExternalSettingsChange();
        else if (how === 'the once-a-minute try') await plugin.catchUp();
        else await add(shift('later', '20:30', '21:00'));
        assert.deepEqual(ids(), how === 'the next save' ? ['a', 'b', 'later', 'new'] : ['a', 'b', 'new']);
        assert.deepEqual(plugin.shiftData.shifts.map(s => s.id).sort(), ids());
        assert.deepEqual([saved().data.recurringShifts.length, saved().settings.calendarName, state.writes], [1, 'Work', 1]);
        await plugin.onExternalSettingsChange();
        await plugin.catchUp();
        assert.equal(state.writes, 1, 'written once');
        // From here on saving is as usual: a deleted shift does not come back.
        plugin.shiftData.shifts = plugin.shiftData.shifts.filter(s => s.id !== 'a');
        await plugin.saveDataStore();
        await plugin.catchUp();
        assert.ok(!ids().includes('a'));
    });
}

test('what was saved here is not taken for the missing file, also when a sync tool puts an earlier save back', async () => {
    const { plugin, files, state, add, ids } = await halfStarted();
    const first = files.get(PATH)!;
    plugin.shiftData.shifts = [];
    await add(shift('second', '17:00', '17:30'));
    state.writes = 0;
    await plugin.onExternalSettingsChange();
    await plugin.catchUp();
    files.set(PATH, first);
    await plugin.onExternalSettingsChange();
    files.set(PATH, '{}');
    await plugin.onExternalSettingsChange();
    assert.deepEqual([plugin.shiftData.shifts.map(s => s.id), state.writes], [['second'], 0]);
    await plugin.saveDataStore();
    assert.deepEqual(ids(), ['second']);
    // The real one is still recognised.
    files.set(PATH, fileOf(shift('a')));
    await plugin.onExternalSettingsChange();
    assert.deepEqual(ids(), ['a', 'second']);
});

test('shifts sent to Calendar before the whole file arrived keep their records', async () => {
    const { plugin, files, saved } = await halfStarted();
    const { syncShift } = MacCalendarSync.prototype;
    MacCalendarSync.prototype.syncShift = async () => 'created';
    try {
        await plugin.syncShiftToCalendar(plugin.shiftData.shifts[0]);
    } finally {
        Object.assign(MacCalendarSync.prototype, { syncShift });
    }
    files.set(PATH, fileOf(shift('a')));
    await plugin.onExternalSettingsChange();
    assert.deepEqual(Object.keys(saved().data.calendarSyncState).sort(), ['Work::a', 'Work::gone', 'Work::new']);
});

const holidays = () => ({ json: { '2027-01-01': '元日' } });

for (const how of ['the file change', 'the next save'] as const) {
    test(`a new device: data.json arriving after a shift was added is joined, seen at ${how}`, async t => {
        net.handler = holidays;
        t.after(() => { net.handler = () => { throw new Error('No network in tests.'); }; });
        const files = new Map<string, string>();
        const { plugin, state, add, ids, saved } = await start(files);
        assert.equal(files.size, 0, 'starting writes nothing that could compete with the file on its way');
        await add(shift('new', '15:00', '16:00'));
        files.set(PATH, fileOf(shift('a'), shift('b', '13:00', '14:00')));
        state.writes = 0;
        if (how === 'the file change') await plugin.onExternalSettingsChange();
        else await add(shift('later', '20:30', '21:00'));
        assert.deepEqual(ids(), how === 'the next save' ? ['a', 'b', 'later', 'new'] : ['a', 'b', 'new']);
        assert.deepEqual([saved().settings.calendarName, saved().settings.storeConfigs.map(s => s.name), state.writes], ['Work', ['Cafe'], 1]);
        await plugin.onExternalSettingsChange();
        assert.equal(state.writes, 1);
        plugin.shiftData.shifts = plugin.shiftData.shifts.filter(s => s.id !== 'a');
        await plugin.saveDataStore();
        assert.ok(!ids().includes('a'), 'saving is as usual from here on');
    });
}

test('a new install: one read and one write per change, no check every minute, no notice, no marker', async t => {
    net.handler = holidays;
    const shown = t.mock.method(Notice, 'show', () => {});
    t.after(() => { net.handler = () => { throw new Error('No network in tests.'); }; });
    const files = new Map<string, string>();
    const { plugin, state, add, ids } = await start(files);
    assert.deepEqual([state.reads, state.writes], [1, 0]);
    await add(shift('one'));
    await add(shift('two', '13:00', '14:00'));
    assert.deepEqual([state.reads, state.writes], [3, 2]);
    for (let minute = 0; minute < 5; minute++) await plugin.catchUp();
    assert.deepEqual([state.reads, state.writes], [3, 2]);
    // Obsidian may report the plugin's own save.
    await plugin.onExternalSettingsChange();
    assert.deepEqual([state.reads, state.writes, ids()], [4, 2, ['one', 'two']]);
    assert.equal(shown.mock.callCount(), 0);
    assert.deepEqual(Object.keys(JSON.parse(files.get(PATH)!) as object), ['settings', 'data']);
});

test('after a restart the whole file is still waited for, and the marker goes when it has arrived', async () => {
    const { plugin: first, files, add } = await halfStarted();
    first.settings.vacationPeriods = ['2026-12-20~2026-12-31'];
    await add(shift('more', '17:00', '17:30'));
    const marker = () => (JSON.parse(files.get(PATH)!) as { awaitingSince?: string }).awaitingSince;
    assert.equal(marker(), today);
    const { plugin, state, ids, saved } = await start(files);
    assert.deepEqual(plugin.shiftData.shifts.map(s => s.id), ['new', 'more']);
    await plugin.catchUp();
    assert.equal(marker(), today);
    files.set(PATH, fileOf(shift('a')));
    state.writes = 0;
    await plugin.catchUp();
    assert.deepEqual([ids(), marker(), state.writes], [['a', 'more', 'new'], undefined, 1]);
    assert.deepEqual([saved().settings.vacationPeriods, saved().settings.storeConfigs.map(s => s.name)], [['2026-08-01~2026-08-31', '2026-12-20~2026-12-31'], ['Cafe']]);
});

test('a marker older than a week is dropped with the next save', async () => {
    const old = { ...JSON.parse(fileOf(shift('a'))) as object, awaitingSince: moment().subtract(8, 'days').format('YYYY-MM-DD') };
    const files = new Map([[PATH, JSON.stringify(old)]]);
    const { plugin, state, saved } = await start(files);
    state.reads = 0;
    await plugin.catchUp();
    assert.equal(state.reads, 0);
    await plugin.saveDataStore();
    assert.equal('awaitingSince' in saved(), false);
    assert.deepEqual(plugin.shiftData.shifts.map(s => s.id), ['a']);
});
