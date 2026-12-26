import { CalendarSyncRecord, ExchangeRateSnapshot, JapanWorkSecretaryData, RecurringShift, Shift } from './data';
import { isDuplicateShift } from './reviewModal';
import type { JapanWorkSecretarySettings } from './settings';

/*
 * One data.json, several devices. A sync tool may put any device's file in place at any time, an old one included, so what
 * this device last read or wrote is not always what the other one started from. Everything changed since this version came
 * in therefore carries its own small history: `h` what it is now, `p` what it has been. A file that holds something out of
 * our `p` is behind; one whose `p` holds ours is ahead. Only when neither is the case did both sides change it.
 *
 * Versions up to 1.11.1 keep the histories as they found them. The sum tells that such a version wrote the file, and an
 * item that no longer fits its history was changed there. They keep the sum they found too: it names the file they started
 * from. What was in that file and is not in theirs was deleted; anything else they may never have seen, so it stays.
 */

/** `t`: when. `h`: its content now, GONE once deleted. `p`: earlier contents. `o`: came from a version without histories. */
export interface Change { t: number; h: string; p?: string[]; o?: 1 }
export type Changes = Record<string, Change>;

export interface SavedData {
	settings: Partial<JapanWorkSecretarySettings>;
	data: Partial<JapanWorkSecretaryData> & { changes?: Changes; sum?: string };
}
interface Content { settings: JapanWorkSecretarySettings; data: JapanWorkSecretaryData }
interface Item { value: unknown; h: string }
type Items = Map<string, Item>;
/** Contents by key, as last read or written here. */
export type Base = Map<string, string>;

const GONE = '-';
const DAY = 24 * 60 * 60 * 1000;
/** Histories are for devices that have not synced yet; after this long they are let go. */
const KEEP = 365 * DAY, KEEP_CALENDAR = 90 * DAY;

/** The same text for the same content, whatever the order of its fields. */
function canonical(value: unknown): string {
	if (Array.isArray(value)) return `[${value.map(canonical).join()}]`;
	if (value && typeof value === 'object') {
		const object = value as Record<string, unknown>;
		return `{${Object.keys(object).filter(key => object[key] !== undefined).sort().map(key => `${key}:${canonical(object[key])}`).join()}}`;
	}
	return JSON.stringify(value) ?? 'null';
}

function hash(text: string): string {
	let a = 5381, b = 52711;
	for (let i = 0; i < text.length; i++) {
		const code = text.charCodeAt(i);
		a = Math.imul(a, 33) ^ code;
		b = Math.imul(b, 31) + code | 0;
	}
	return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}

/** Of a file's content, its own sum left out. */
export function sumOf(file: Partial<SavedData>): string {
	return hash(JSON.stringify({ ...file, data: { ...file.data, sum: undefined } }));
}

/** Lists of dates, where each entry stands for itself. */
const LISTS = ['vacationPeriods', 'customHolidays'] as const;
/** Merged by their own rules, or not worth keeping apart. */
const NOT_ITEMS = new Set<string>(['storeConfigs', 'modelCache', 'holidayCache', 'holidayCacheUpdatedAt', ...LISTS]);

/** Everything that is merged on its own. Hours and pay are worked out again, so they are no change. */
export function itemsOf({ settings, data }: Content): Items {
	const items: Items = new Map();
	const add = (key: string, value: unknown, content = value) => items.set(key, { value, h: hash(canonical(content)) });
	for (const [key, value] of Object.entries(settings)) if (!NOT_ITEMS.has(key) && value !== undefined) add(`set:${key}`, value);
	for (const store of settings.storeConfigs) add(`store:${store.id}`, store);
	for (const list of LISTS) for (const day of settings[list] ?? []) add(`${list}:${day}`, day);
	for (const shift of data.shifts) add(`shift:${shift.id}`, shift, { ...shift, calculatedHours: undefined, calculatedWage: undefined, isSynced: undefined, replaces: undefined });
	for (const rule of data.recurringShifts) add(`rule:${rule.id}`, rule);
	for (const template of data.shiftTemplates) add(`template:${template.id}`, template);
	return items;
}

export const baseOf = (content: Content): Base => new Map([
	...[...itemsOf(content)].map(([key, item]) => [key, item.h] as const),
	...Object.keys(content.data.calendarSyncState).map(key => [`cal:${key}`, ''] as const)
]);

/** A text setting is saved at every key, so only the latest are kept; beyond those, the time of the change decides. */
const PAST = 60;
const together = (h: string, ...past: (string | undefined)[]) => [...new Set(past)].filter((old): old is string => !!old && old !== h).slice(-PAST);

/** Notes in `changes` what differs from `base`: changed here since. `file`: histories it has to come after. */
export function noteChanges(content: Content, base: Base, changes: Changes, now: number, file: Changes = {}): void {
	const items = itemsOf(content);
	const note = (key: string, h: string) => {
		const old = changes[key];
		changes[key] = { t: Math.max(now, (old?.t ?? 0) + 1, (file[key]?.t ?? 0) + 1), h, p: together(h, ...(old?.p ?? []), old?.h, base.get(key)) };
	};
	for (const [key, item] of items) if (item.h !== base.get(key)) note(key, item.h);
	for (const key of base.keys()) {
		if (!key.startsWith('cal:')) {
			if (!items.has(key)) note(key, GONE);
		} else if (!(key.slice(4) in content.data.calendarSyncState)) changes[key] = { t: now, h: GONE };
	}
	for (const [key, change] of Object.entries(changes)) if (now - change.t > (key.startsWith('cal:') ? KEEP_CALENDAR : KEEP)) delete changes[key];
}

/** One item on one side. Without `h`, that side says nothing about it. `odd`: changed there by a version without histories. */
interface Side { h?: string; value?: unknown; change?: Change; odd?: boolean }

interface FileSide { items: Items; changes: Changes; old: boolean; at(key: string): Side }

/** `raw`: the file. `content`: the same, brought up to date. `takeAll`: what the file does not have either counts. */
function readSide(raw: Partial<SavedData>, content: Content, takeAll: boolean, now: number): FileSide {
	const items = itemsOf(content), changes = raw.data?.changes ?? {}, old = raw.data?.sum !== sumOf(raw);
	const saved = (raw.settings ?? {}) as Record<string, unknown>;
	const has = (key: string) => {
		const name = key.slice(4);
		if (key.startsWith('set:')) return takeAll || name in saved || (name === 'ai' && 'aiProvider' in saved) || (name === 'incomeAlerts' && 'taxWall88k' in saved);
		return hasList(raw, key);
	};
	return {
		items, changes, old,
		at: key => {
			if (!has(key)) return {};
			const item = items.get(key), change = changes[key];
			const h = item?.h ?? (change && GONE);
			if (!change || h === undefined || h === change.h) return { h, value: item?.value, change, odd: old && !change && h !== undefined };
			return { h, value: item?.value, odd: old, change: { t: old ? now : change.t, h, p: together(h, ...(change.p ?? []), change.h), ...(old && { o: 1 }) } };
		}
	};
}

/** The histories in a file as they are after what an earlier version changed in it. */
export function changesIn(raw: Partial<SavedData>, content: Content, now: number): Changes {
	const side = readSide(raw, content, false, now);
	const changes: Changes = {};
	for (const [key, change] of Object.entries(side.changes)) {
		const read = key.startsWith('cal:') ? undefined : side.at(key).change;
		changes[key] = read ?? change;
	}
	return changes;
}

const isRealShift = (key: string, side: Side) => key.startsWith('shift:') && !!side.value && !(side.value as Shift).isSample;

/** When a Calendar record was last written. */
const recordTime = (record: CalendarSyncRecord) => Math.max(Date.parse(record.syncedAt) || 0, Date.parse(record.failedAt ?? '') || 0);

/**
 * Joins what this device holds (its own changes noted) with a file from elsewhere.
 * `untouched`: the defaults; one nobody changed gives way. `fresh`: no file was ever read here.
 * `known`: contents of files read or written here lately, by their sum.
 * `write`: the file lacks something that is in the result.
 */
export function mergeData(mine: Content & { changes: Changes }, raw: Partial<SavedData>, theirs: Content, untouched: Base, known: Map<string, Base>, fresh: boolean, now: number): Content & { changes: Changes; write: boolean } {
	const file = readSide(raw, theirs, fresh, now);
	const here = itemsOf(mine);
	const isDefault = (key: string, side: Side) => side.h !== undefined && !side.change && untouched.get(key) === side.h;
	const at = (key: string): Side => {
		const item = here.get(key), change = mine.changes[key];
		return { h: item?.h ?? (change && GONE), value: item?.value, change };
	};
	// The file an earlier version started from, when it is one of the last few read or written here.
	const seen = file.old && raw.data?.sum !== undefined;
	const origin = seen ? known.get(raw.data!.sum!) : undefined;

	const pick = (key: string): Side => {
		const a = at(key), b = file.at(key);
		const from = (side: Side, other: Side, more: Partial<Change> = {}): Side => {
			if (!side.change && !other.change && !more.h) return side;
			const h = side.h ?? GONE;
			return { ...side, change: { t: side.change?.t ?? now, h, ...(side.change?.o && { o: 1 }), ...more, p: together(h, ...(side.change?.p ?? []), ...(other.change?.p ?? []), other.h) } };
		};
		if (b.h === undefined) {
			const gone = !key.startsWith('set:') && a.h !== undefined && a.h !== GONE && origin?.get(key) === a.h && !isDefault(key, a) && hasList(raw, key);
			return gone ? from({ h: GONE }, a, { t: now, h: GONE, o: 1 }) : a;
		}
		// Marked as coming from an earlier version, so that its next change there counts too.
		if (a.h === undefined) return b.odd && !key.startsWith('set:') ? from(b, {}, { t: now, h: b.h, o: 1 }) : b;
		if (a.h === b.h) {
			if (!a.change || !b.change) return { ...a, change: a.change ?? b.change };
			const later = b.change.t > a.change.t ? b.change : a.change;
			return { ...a, change: { ...later, p: together(a.h, ...(a.change.p ?? []), ...(b.change.p ?? [])) } };
		}
		const behind = !!b.change?.p?.includes(a.h), ahead = !!a.change?.p?.includes(b.h);
		if (behind !== ahead) return behind ? from(b, a) : from(a, b);

		// Not touched by the earlier version, so changed here.
		if (b.odd && origin?.get(key) === b.h) return from(a, b);

		// Both changed it.
		let side: Side;
		if (b.odd) {
			// An earlier version does not see changes made elsewhere: only its own last one is replaced by its next.
			if (!a.change && isDefault(key, a) && !b.change) return b;
			side = (a.change ? a.change.o : seen) ? from(b, a, { t: now, h: b.h, o: 1 }) : from(a, b);
		} else if (!a.change && !b.change) {
			return isDefault(key, a) || (!isDefault(key, b) && b.h > a.h) ? b : a;
		} else {
			const [ta, tb] = [a.change?.t ?? 0, b.change?.t ?? 0];
			side = tb > ta || (tb === ta && b.h > a.h) ? from(b, a) : from(a, b);
		}
		// A day taken out of a weekly shift on either side stays out, or it would be there twice.
		if (!behind && key.startsWith('rule:') && a.value && b.value && side.change) {
			const rules = [a.value, b.value] as RecurringShift[];
			const exceptions = [...new Set(rules.flatMap(rule => rule.exceptions ?? []))].sort();
			if (exceptions.length > ((side.value as RecurringShift).exceptions?.length ?? 0)) {
				const value = { ...side.value as RecurringShift, exceptions };
				const h = hash(canonical(value));
				return { value, h, change: { ...side.change, h, p: together(h, ...(side.change.p ?? []), a.h, b.h) } };
			}
		}
		return side;
	};

	const result = new Map<string, Side>();
	const keys = [...file.items.keys(), ...here.keys(), ...Object.keys(file.changes), ...Object.keys(mine.changes)];
	for (const key of keys) if (!key.startsWith('cal:') && !result.has(key)) result.set(key, pick(key));

	// Known to one side only: a sample gives way to real shifts, a default store to the stores, and of two shifts entered
	// twice one stays.
	const drop = (key: string) => {
		const side = result.get(key)!;
		result.set(key, { h: GONE, change: { t: (side.change?.t ?? now) + 1, h: GONE, p: together(GONE, ...(side.change?.p ?? []), side.h) } });
	};
	const oneSided = (key: string) => (at(key).h === undefined) !== (file.at(key).h === undefined);
	const alone = [...result].filter(([key, side]) => side.value !== undefined && oneSided(key));
	const real = [...result].some(([key, side]) => isRealShift(key, side));
	for (const [key, side] of alone) {
		if (key.startsWith('store:') && isDefault(key, side) && Array.isArray(raw.settings?.storeConfigs)) result.delete(key);
		else if (key.startsWith('shift:') && !isRealShift(key, side) && real) drop(key);
	}
	const only = (kind: string, inFile: boolean) => alone.filter(([key]) => key.startsWith(kind) && result.get(key)?.value !== undefined && file.items.has(key) === inFile);
	const twice = (kind: string, equal: (a: unknown, b: unknown) => boolean) => {
		const others = only(kind, true);
		for (const [key, side] of only(kind, false)) {
			const other = others.find(([id, one]) => result.get(id)?.value !== undefined && equal(side.value, one.value));
			if (other) drop(key > other[0] ? key : other[0]);
		}
	};
	twice('shift:', (a, b) => isDuplicateShift([a as Shift], b as Shift));
	twice('rule:', (a, b) => canonical({ ...a as RecurringShift, id: '' }) === canonical({ ...b as RecurringShift, id: '' }));

	let write = false;
	const changes: Changes = {};
	const values: Record<string, unknown[]> = {};
	const settings = { ...mine.settings, ...theirs.settings } as Record<string, unknown>;
	for (const [key, side] of result) {
		if (side.change) changes[key] = side.change;
		const inFile = file.items.get(key)?.h;
		const lacks = side.value === undefined
			? inFile !== undefined || (side.h === GONE && file.changes[key]?.h !== GONE)
			: file.at(key).h === undefined ? !!side.change || !isDefault(key, side) && !key.startsWith('set:') : inFile !== side.h;
		if (lacks) write = true;
		if (side.value === undefined) continue;
		const [kind, name] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)];
		if (kind === 'set') settings[name] = side.value;
		else (values[kind] ??= []).push(adopt(here.get(key)?.value, side.value));
	}
	settings.storeConfigs = values.store ?? [];
	for (const list of LISTS) settings[list] = values[list] ?? [];
	settings.modelCache = mine.settings.modelCache ?? theirs.settings.modelCache;
	const holidays = mine.settings.holidayCacheUpdatedAt > theirs.settings.holidayCacheUpdatedAt ? mine.settings : theirs.settings;
	settings.holidayCache = holidays.holidayCache;
	settings.holidayCacheUpdatedAt = holidays.holidayCacheUpdatedAt;

	// A Calendar record says an event is there. One too many costs a look; one missing leaves an event behind for good.
	// So only a removal that was noted takes one out, and never one written later.
	const calendarSyncState: JapanWorkSecretaryData['calendarSyncState'] = {};
	const [ours, others] = [mine.data.calendarSyncState, theirs.data.calendarSyncState];
	for (const key of new Set([...Object.keys(others), ...Object.keys(ours)])) {
		const [a, b] = [ours[key], others[key]];
		const rank = (record: CalendarSyncRecord) => `${String(recordTime(record)).padStart(15, '0')}${record.status === 'kept' ? 1 : 0}${canonical(record)}`;
		const record = !a ? b : !b ? a : rank(b) > rank(a) ? b : a;
		if (Math.max(mine.changes[`cal:${key}`]?.t ?? 0, file.changes[`cal:${key}`]?.t ?? 0) < recordTime(record)) calendarSyncState[key] = record;
		if (!calendarSyncState[key] ? !!b : !b || canonical(b) !== canonical(record)) write = true;
	}
	for (const key of new Set([...Object.keys(mine.changes), ...Object.keys(file.changes)])) {
		if (!key.startsWith('cal:')) continue;
		changes[key] = { h: GONE, t: Math.max(mine.changes[key]?.t ?? 0, file.changes[key]?.t ?? 0) };
		if (!file.changes[key]) write = true;
	}

	const exchangeRates: Record<string, ExchangeRateSnapshot> = { ...mine.data.exchangeRates };
	for (const [day, rate] of Object.entries(theirs.data.exchangeRates)) if (!exchangeRates[day] || canonical(rate) < canonical(exchangeRates[day])) exchangeRates[day] = rate;
	const latest = (key: 'lastSyncTime' | 'lastSyncAttemptTime') => [mine.data[key], theirs.data[key]].filter(Boolean).sort().pop() ?? null;
	return {
		settings: settings as unknown as JapanWorkSecretarySettings,
		data: {
			...theirs.data,
			shifts: (values.shift ?? []) as Shift[],
			recurringShifts: (values.rule ?? []) as RecurringShift[],
			shiftTemplates: (values.template ?? []) as JapanWorkSecretaryData['shiftTemplates'],
			calendarSyncState, exchangeRates,
			lastSyncTime: latest('lastSyncTime'), lastSyncAttemptTime: latest('lastSyncAttemptTime')
		},
		changes, write
	};
}

/** Whether the file has the list this item belongs to. */
function hasList(raw: Partial<SavedData>, key: string): boolean {
	const lists: Record<string, unknown> = { shift: raw.data?.shifts, rule: raw.data?.recurringShifts, template: raw.data?.shiftTemplates, store: raw.settings?.storeConfigs, vacationPeriods: raw.settings?.vacationPeriods, customHolidays: raw.settings?.customHolidays };
	return Array.isArray(lists[key.slice(0, key.indexOf(':'))]);
}

/** An open form holds on to the object it edits, so that one takes over the new content. */
function adopt(mine: unknown, value: unknown): unknown {
	if (mine === value || !mine || typeof mine !== 'object') return value;
	for (const key of Object.keys(mine)) delete (mine as Record<string, unknown>)[key];
	return Object.assign(mine, value);
}
