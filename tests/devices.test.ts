// Several devices on one data.json, with a sync tool that carries whole files between them and an earlier version among them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { App, PluginManifest } from 'obsidian';
import { Platform, net } from './shims/obsidian';
import JapanWorkSecretaryPlugin from '../src/main';
import { MacCalendarSync } from '../src/macCalendarSync';
import { RecurringShift, Shift } from '../src/data';
import { moment } from '../src/time';

// Nothing leaves these tests.
Object.assign(MacCalendarSync.prototype, { executeAppleScript: () => Promise.reject(new Error('No Calendar in tests.')) });
net.handler = () => { throw new Error('No network in tests.'); };
Object.assign(Platform, { isMacOS: true });
Object.assign(globalThis, { window: { setTimeout: (run: () => void) => setTimeout(run, 0), setInterval: () => 0 } });

type Data = { shifts: Shift[]; recurringShifts: RecurringShift[]; calendarSyncState: Record<string, unknown>; changes?: object; sum?: string };
type Saved = { settings: Record<string, unknown>; data: Data };
const today = moment().format('YYYY-MM-DD');
const store = { id: 'cafe', name: 'Cafe', aliases: [], baseWage: 1200, morningWage: 1200, eveningWage: 1200, nightWage: 1500, holidayBonus: 0, commutingAllowance: 0 };
const shift = (id: string, startTime = '09:00', endTime = '12:00', date = today): Shift => ({ id, date, startTime, endTime, storeName: 'Cafe', breakConfirmed: false, calculatedHours: 3, calculatedWage: 3600 });
const firstFile = (...shifts: Shift[]) => JSON.stringify({
    settings: { ai: { provider: 'openai', model: 'm' }, calendarName: 'Work', syncToCalendar: true, holidayCacheUpdatedAt: Date.now(), storeConfigs: [store], vacationPeriods: [] },
    data: { shifts, recurringShifts: [], calendarSyncState: {} }
});

/** What one device does, whichever version it runs. */
interface Device {
    file: string | null;
    writes: number;
    use(change: (saved: Saved) => void): Promise<void>;
    receive(file: string): Promise<void>;
    restart(): Promise<void>;
    memory(): Saved;
}

/** This version, on its own copy of the file. */
async function device(file: string | null) {
    const load = async () => {
        const plugin = new JapanWorkSecretaryPlugin({
            workspace: { getLeavesOfType: () => [], onLayoutReady: () => {} },
            vault: { adapter: { exists: async () => self.file !== null } }
        } as unknown as App, {} as PluginManifest);
        plugin.manifest = { dir: 'plugin' } as PluginManifest;
        plugin.loadData = async () => self.file === null ? null : JSON.parse(self.file) as unknown;
        plugin.saveData = async (data: unknown) => { self.writes++; self.file = JSON.stringify(data); };
        for (const name of ['register', 'registerInterval', 'addSettingTab', 'registerView', 'addCommand', 'registerBasesView']) Object.assign(plugin, { [name]: () => {} });
        await plugin.onload();
        return plugin;
    };
    const self = {
        file, writes: 0, plugin: null as unknown as JapanWorkSecretaryPlugin,
        memory: () => ({ settings: self.plugin.settings, data: self.plugin.shiftData }) as unknown as Saved,
        async use(change: (saved: Saved) => void) { change(self.memory()); await self.plugin.saveDataStore(); },
        async receive(next: string) { self.file = next; await self.plugin.onExternalSettingsChange(); },
        async restart() { self.plugin = await load(); }
    };
    await self.restart();
    return self;
}

/** 1.11.1: reads at the start only, and every save writes all it has in memory. */
function oldDevice(file: string): Device {
    let memory = JSON.parse(file) as Saved;
    const self: Device = {
        file, writes: 0,
        memory: () => memory,
        async use(change) { change(memory); self.writes++; self.file = JSON.stringify({ settings: memory.settings, data: memory.data }); },
        async receive(next) { self.file = next; },
        async restart() { memory = JSON.parse(self.file!) as Saved; }
    };
    return self;
}

const times = (saved: Saved) => Object.fromEntries(saved.data.shifts.map(s => [s.id, s.startTime]).sort());
const move = (id: string, startTime: string) => (saved: Saved) => { saved.data.shifts.find(s => s.id === id)!.startTime = startTime; };
const remove = (id: string) => (saved: Saved) => { saved.data.shifts = saved.data.shifts.filter(s => s.id !== id); };
const add = (item: Shift) => (saved: Saved) => { saved.data.shifts.push(item); };
const read = (file: string | null) => JSON.parse(file!) as Saved;

test('a file made elsewhere from an earlier save of this device does not undo what was changed here since', async () => {
    const a = await device(null);
    await a.use(add(shift('one')));
    const b = await device(a.file);
    await b.use(add(shift('two', '18:00', '20:00')));
    await a.use(move('one', '10:30'));
    await a.receive(b.file!);
    assert.deepEqual(times(a.memory()), { one: '10:30', two: '18:00' });
    assert.deepEqual(times(read(a.file)), { one: '10:30', two: '18:00' });
});

test('the same when the file is only found by the next save, or after a restart', async () => {
    const start = async () => {
        const a = await device(null);
        await a.use(add(shift('one')));
        const b = await device(a.file);
        await b.use(add(shift('two', '18:00', '20:00')));
        return { a, b };
    };
    const { a, b } = await start();
    await a.use(move('one', '10:30'));
    a.file = b.file;
    await a.use(add(shift('three', '21:00', '22:00')));
    assert.deepEqual(times(read(a.file)), { one: '10:30', three: '21:00', two: '18:00' });

    const second = await start();
    const early = second.a.file!;
    await second.a.use(move('one', '10:30'));
    await second.a.restart();
    await second.a.receive(early);
    assert.deepEqual(times(read(second.a.file)), { one: '10:30' });
});

test('a shift deleted and a setting changed elsewhere stay that way', async () => {
    const a = await device(null);
    await a.use(saved => { add(shift('one'))(saved); add(shift('two', '18:00', '20:00'))(saved); saved.settings.calendarName = 'Work'; });
    const b = await device(a.file);
    await b.use(saved => { remove('one')(saved); saved.settings.calendarName = 'Jobs'; });
    await a.use(add(shift('three', '21:00', '22:00')));
    const writes = a.writes;
    await a.receive(b.file!);
    assert.deepEqual([times(a.memory()), a.memory().settings.calendarName], [{ three: '21:00', two: '18:00' }, 'Jobs']);
    assert.equal(a.writes, writes + 1);
    // One that brings only news is not written again.
    await b.receive(a.file!);
    await b.use(remove('two'));
    await a.receive(b.file!);
    assert.equal(a.writes, writes + 1);
    assert.deepEqual(times(a.memory()), { three: '21:00' });
});

test('two open devices: the later save keeps the earlier one', async () => {
    const [a, b] = [await device(firstFile(shift('one'))), await device(firstFile(shift('one')))];
    await a.use(add(shift('two', '13:00', '14:00')));
    b.file = a.file;
    await b.use(saved => { saved.settings.rosterNames = 'Rex'; });
    assert.deepEqual([times(read(b.file)), read(b.file).settings.rosterNames], [{ one: '09:00', two: '13:00' }, 'Rex']);
});

test('changed on both: the later change stays, on both', async () => {
    const [a, b] = [await device(firstFile(shift('one'))), await device(firstFile(shift('one')))];
    await b.use(move('one', '08:00'));
    await new Promise(resolve => setTimeout(resolve, 5));
    await a.use(move('one', '10:30'));
    const [fromA, fromB] = [a.file!, b.file!];
    await a.receive(fromB);
    await b.receive(fromA);
    assert.deepEqual([times(a.memory()), times(b.memory())], [{ one: '10:30' }, { one: '10:30' }]);
});

test('changed here and deleted elsewhere earlier: the change stays', async () => {
    const [a, b] = [await device(firstFile(shift('one'))), await device(firstFile(shift('one')))];
    await b.use(remove('one'));
    await new Promise(resolve => setTimeout(resolve, 5));
    await a.use(move('one', '10:30'));
    await a.receive(b.file!);
    assert.deepEqual(times(read(a.file)), { one: '10:30' });
});

test('an earlier version deletes and edits what it knows, and does not take away what it never saw', async () => {
    const a = await device(firstFile(shift('one'), shift('two', '13:00', '14:00')));
    await a.use(saved => { saved.settings.rosterNames = 'Rex'; });
    const old = oldDevice(a.file!);
    await a.use(add(shift('new', '18:00', '20:00')));
    await old.use(saved => { remove('one')(saved); move('two', '13:30')(saved); });
    await a.receive(old.file!);
    assert.deepEqual(times(read(a.file)), { new: '18:00', two: '13:30' });
});

/** The Calendar all devices write to: the events, by calendar and shift id. Deleting one that is not there is harmless. */
function calendar(t: { mock: { method: typeof test.mock.method } }) {
    const events = new Map<string, string>();
    type Named = { calendarName: string };
    t.mock.method(MacCalendarSync.prototype, 'syncShift', async function (this: Named, s: Shift) {
        const key = `${this.calendarName}::${s.id}`, known = events.has(key);
        events.set(key, s.startTime);
        return known ? 'updated' : 'created';
    });
    t.mock.method(MacCalendarSync.prototype, 'deleteShift', async function (this: Named, s: Shift) {
        return events.delete(`${this.calendarName}::${s.id}`) ? 'deleted' : 'missing';
    });
    return events;
}

test('Calendar follows both devices: no event of a kept shift is deleted, none of a deleted one is left', async t => {
    const events = calendar(t);
    const [a, b] = [await device(firstFile(shift('one'), shift('two', '13:00', '14:00'))), await device(firstFile(shift('one'), shift('two', '13:00', '14:00')))];
    await a.plugin.smartSyncCalendar();
    assert.deepEqual([...events.keys()].sort(), ['Work::one', 'Work::two']);
    // The other device has not seen the records of the sync yet, deletes one shift and adds another.
    await b.use(saved => { remove('one')(saved); add(shift('three', '18:00', '20:00'))(saved); });
    await a.receive(b.file!);
    assert.ok(Object.keys(read(a.file).data.calendarSyncState).some(key => key.endsWith('::one')), 'the record outlives the shift');
    await a.plugin.smartSyncCalendar();
    assert.deepEqual([...events.keys()].sort(), ['Work::three', 'Work::two']);
    assert.ok(!Object.keys(read(a.file).data.calendarSyncState).some(key => key.endsWith('::one')), 'and goes with the event');
    // An earlier file with the record does not bring it back.
    const after = Object.keys(read(a.file).data.calendarSyncState).sort();
    await b.receive(a.file!);
    await b.use(add(shift('four', '21:00', '22:00')));
    await a.receive(b.file!);
    assert.deepEqual(Object.keys(read(a.file).data.calendarSyncState).sort(), after);
    // A synced shift put back after its deletion gets its event again.
    await b.use(add(shift('one')));
    await a.receive(b.file!);
    await a.plugin.smartSyncCalendar();
    assert.deepEqual([...events.keys()].sort(), ['Work::four', 'Work::one', 'Work::three', 'Work::two']);
});

test('a phone on 1.11.1 that never saw the latest shifts does not take them away, nor their events', async t => {
    const events = calendar(t);
    const start = firstFile(shift('x'));
    const [mac, phone] = [oldDevice(start), oldDevice(start)];
    await mac.use(saved => { add(shift('m1', '13:00', '14:00'))(saved); add(shift('m2', '15:00', '16:00'))(saved); move('x', '10:00')(saved); });
    const updated = await device(mac.file);
    await updated.plugin.smartSyncCalendar();
    await phone.use(add(shift('p1', '18:00', '20:00')));
    await updated.receive(phone.file!);
    assert.deepEqual(times(read(updated.file)), { m1: '13:00', m2: '15:00', p1: '18:00', x: '10:00' });
    await updated.plugin.smartSyncCalendar();
    assert.deepEqual([...events].sort(), [['Work::m1', '13:00'], ['Work::m2', '15:00'], ['Work::p1', '18:00'], ['Work::x', '10:00']]);
});

test('a shift from a phone on 1.11.1 follows every later change made there', async () => {
    const start = firstFile(shift('x'));
    const [mac, phone] = [await device(start), oldDevice(start)];
    await mac.use(saved => { saved.settings.rosterNames = 'Rex'; });
    await phone.use(add(shift('p1', '09:00', '20:00')));
    await mac.receive(phone.file!);
    for (const time of ['14:00', '15:00']) {
        await phone.use(move('p1', time));
        await mac.receive(phone.file!);
        assert.deepEqual([times(mac.memory()), times(read(mac.file))], [{ p1: time, x: '09:00' }, { p1: time, x: '09:00' }]);
    }
    await phone.receive(mac.file!);
    await phone.restart();
    assert.equal(times(phone.memory()).p1, '15:00');
    await phone.use(move('p1', '16:00'));
    await mac.receive(phone.file!);
    assert.deepEqual(times(read(mac.file)), { p1: '16:00', x: '09:00' });
});

for (const restarted of [false, true]) {
    test(`a shift from one 1.11.1 device is not taken away by another that never saw it${restarted ? ', also after a restart' : ''}`, async t => {
        const events = calendar(t);
        const n = await device(firstFile(shift('one')));
        await n.use(saved => { saved.settings.rosterNames = 'Rex'; });
        const [c, d] = [oldDevice(n.file!), oldDevice(n.file!)];
        await c.use(add(shift('c1', '18:00', '20:00')));
        if (restarted) { n.file = c.file; await n.restart(); } else await n.receive(c.file!);
        await n.plugin.smartSyncCalendar();
        await d.use(saved => { saved.settings.calendarName = 'Work'; saved.settings.eventTitlePrefix = 'Job'; });
        await n.receive(d.file!);
        assert.deepEqual([times(read(n.file)), read(n.file).settings.eventTitlePrefix], [{ c1: '18:00', one: '09:00' }, 'Job']);
        await c.use(() => {});
        await n.receive(c.file!);
        await n.plugin.smartSyncCalendar();
        assert.deepEqual([times(read(n.file)), [...events.keys()].sort()], [{ c1: '18:00', one: '09:00' }, ['Work::c1', 'Work::one']]);
    });
}

/** The same numbers every time, so that a failure can be repeated. */
function dice(seed: number) {
    return (sides: number) => {
        seed = Math.imul(seed ^ seed >>> 15, 0x2c1b3c6d) + 0x9e3779b9 | 0;
        const mixed = Math.imul(seed ^ seed >>> 13, 0x297a2d39);
        return ((mixed ^ mixed >>> 16) >>> 0) % sides;
    };
}

/** What is compared: everything but what each device works out or fetches by itself. */
function content(saved: Saved) {
    const { shifts, recurringShifts, calendarSyncState } = saved.data;
    const byId = (list: { id: string }[]) => [...list].sort((a, b) => a.id < b.id ? -1 : 1);
    return { shifts: byId(shifts).map(s => [s.id, (s as Shift).startTime]), rules: byId(recurringShifts).map(r => [r.id, (r as RecurringShift).startTime, (r as RecurringShift).exceptions]), records: Object.keys(calendarSyncState).sort(), name: saved.settings.calendarName, roster: saved.settings.rosterNames, holidays: saved.settings.customHolidays, stores: (saved.settings.storeConfigs as { id: string; shortName?: string }[]).map(s => [s.id, s.shortName ?? 'Cafe']).sort() };
}

for (const [name, kinds] of [['two devices', 'nn'], ['this version and 1.11.1', 'no'], ['three devices, one on 1.11.1', 'nno'], ['three devices, two on 1.11.1', 'noo']] as const) {
    test(`${name}: whatever is done and however the files travel, they end up the same and are left alone`, async t => {
        const events = calendar(t);
        for (let seed = 1; seed <= 25; seed++) {
            const roll = dice(seed);
            events.clear();
            const start = firstFile(shift('s0'), shift('s1', '13:00', '14:00'));
            const devices: Device[] = [];
            for (const kind of kinds) devices.push(kind === 'n' ? await device(start) : oldDevice(start));
            let made = 0;
            const deleted = new Set<string>();
            const own = new Map<Device, string[]>(devices.map(d => [d, []]));
            const clock = () => `${String(8 + roll(12)).padStart(2, '0')}:${String(roll(60)).padStart(2, '0')}`;
            // The sync tool holds the latest file; each device gets it some time later.
            let latest = start;
            const due = new Set<Device>();
            const upload = (from: Device) => {
                if (from.file === latest) return;
                latest = from.file!;
                devices.forEach(d => d === from ? due.delete(d) : due.add(d));
            };
            const deliver = async (to: Device) => {
                due.delete(to);
                await to.receive(latest);
                upload(to);
            };
            for (let step = 0; step < 25; step++) {
                const at = devices[roll(devices.length)];
                const what = roll(12);
                if (what < 4) { if (due.size) await deliver([...due][roll(due.size)]); continue; }
                if (what === 4) {
                    // Left out, as nothing can help there: what 1.11.1 saved was replaced by the sync tool before anyone
                    // saw it, and that device then forgets it by restarting.
                    const file = times(read(at.file));
                    if ('plugin' in at || own.get(at)!.every(id => id in file || deleted.has(id))) await at.restart();
                    continue;
                }
                if (what === 5 && 'plugin' in at) await (at as Awaited<ReturnType<typeof device>>).plugin.smartSyncCalendar();
                else await at.use(saved => {
                    const { shifts, recurringShifts } = saved.data;
                    if (what < 7) own.get(at)!.push(`n${seed}-${made}`);
                    if (what < 7) shifts.push(shift(`n${seed}-${made++}`, clock(), '23:30', moment().add(1 + made, 'days').format('YYYY-MM-DD')));
                    else if (what === 7 && shifts.length) shifts[roll(shifts.length)].startTime = clock();
                    else if (what === 8 && shifts.length) deleted.add(shifts.splice(roll(shifts.length), 1)[0].id);
                    else if (what === 9) recurringShifts.push({ id: `r${seed}-${made++}`, dayOfWeek: roll(7), startTime: clock(), endTime: '23:00', storeName: 'Cafe' });
                    else if (what === 10 && recurringShifts.length) recurringShifts[roll(recurringShifts.length)].exceptions = [moment().add(roll(30), 'days').format('YYYY-MM-DD')];
                    else if (roll(2)) saved.settings.calendarName = `Work ${roll(3)}`;
                    else (saved.settings.storeConfigs as { shortName?: string }[])[0].shortName = `Cafe ${roll(3)}`;
                });
                upload(at);
            }
            const before = devices.reduce((sum, d) => sum + d.writes, 0);
            let rounds = 0;
            while (due.size) {
                assert.ok(++rounds < 40, `seed ${seed}: still writing`);
                await deliver([...due][roll(due.size)]);
            }
            assert.ok(devices.reduce((sum, d) => sum + d.writes, 0) - before <= 2 * devices.length, `seed ${seed}: ${devices.reduce((sum, d) => sum + d.writes, 0) - before} writes after the last change`);
            for (const d of devices) assert.equal(d.file, latest, `seed ${seed}: the files differ`);
            for (const [i, d] of devices.entries()) if (kinds[i] === 'n') assert.deepEqual(content(d.memory()), content(read(latest)), `seed ${seed}: device ${i} shows something else`);
            // Nothing goes missing that nobody deleted, once 1.11.1 has written again what it has in memory.
            for (const [i, d] of devices.entries()) if (kinds[i] === 'o') {
                await d.use(() => {});
                upload(d);
                for (let left = 40; due.size && left; left--) await deliver([...due][roll(due.size)]);
            }
            const there = times(read(latest));
            for (const id of ['s0', 's1', ...[...own.values()].flat()]) assert.ok(id in there || deleted.has(id), `seed ${seed}: ${id} is gone, and nobody deleted it`);
            // One more sync, and Calendar has exactly what the shifts say: nothing left over, nothing missing.
            const mac = devices[0] as Awaited<ReturnType<typeof device>>;
            await mac.plugin.smartSyncCalendar();
            const { data, settings } = mac.memory();
            const here = `${settings.calendarName as string}::`;
            const single = [...events].filter(([key]) => key.startsWith(here) && !key.includes('recurring')).map(([key, time]) => [key.slice(here.length), time]).sort();
            assert.deepEqual(single, data.shifts.map(s => [s.id, s.startTime]).sort(), `seed ${seed}: Calendar`);
            const rules = new Set([...events.keys()].filter(key => key.startsWith(here) && key.includes('recurring')).map(key => key.split('::')[2]));
            for (const id of rules) assert.ok(data.recurringShifts.some(r => r.id === id), `seed ${seed}: events of a weekly shift that is gone`);
            for (const rule of data.recurringShifts) for (const day of rule.exceptions ?? []) assert.ok(!events.has(`${here}recurring::${rule.id}::${day}`), `seed ${seed}: an event on a day taken out`);
        }
    });
}

test('two devices, each with its own shifts: nothing entered, changed or deleted is lost', async () => {
    for (let seed = 1; seed <= 25; seed++) {
        const roll = dice(seed);
        const pair = [await device(firstFile()), await device(firstFile())];
        const expected: Record<string, string> = {};
        let latest = pair[0].file!;
        for (let step = 0; step < 25; step++) {
            const i = roll(2), at = pair[i];
            if (roll(4) === 0) await at.receive(latest);
            else {
                const own = Object.keys(expected).filter(id => id.startsWith(`${i}-`));
                const time = `${String(8 + roll(12)).padStart(2, '0')}:00`;
                const id = own.length && roll(2) ? own[roll(own.length)] : `${i}-${step}`;
                if (!(id in expected)) await at.use(add(shift(id, time, '23:00', moment().add(step + 1, 'days').format('YYYY-MM-DD'))));
                else if (roll(3) === 0) { await at.use(remove(id)); delete expected[id]; latest = at.file!; continue; }
                else await at.use(move(id, time));
                expected[id] = time;
            }
            latest = at.file!;
        }
        for (const at of [...pair, ...pair]) { await at.receive(latest); latest = at.file!; }
        assert.deepEqual(times(read(latest)), Object.fromEntries(Object.entries(expected).sort()), `seed ${seed}`);
    }
});
