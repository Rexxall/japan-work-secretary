import { JapanWorkSecretaryData, StoreConfig } from './data';
import { isDuplicateShift } from './reviewModal';
import type { JapanWorkSecretarySettings } from './settings';

export interface SavedData {
	settings: Partial<JapanWorkSecretarySettings>;
	data: Partial<JapanWorkSecretaryData>;
	/** The day an unreadable data.json was replaced by this one; removed once the whole file has arrived. Earlier versions ignore it. */
	awaitingSince?: string;
}

/** A short key for saved content, to recognise it when it is read again. */
export function contentKey(saved: unknown): string {
	const text = JSON.stringify(saved);
	let hash = 0;
	for (let i = 0; i < text.length; i++) hash = (Math.imul(hash, 31) + text.charCodeAt(i)) | 0;
	return `${text.length}:${hash}`;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * data.json could not be read at the start and now it can: everything in it, plus what was entered in the meantime.
 * Events already written to Calendar keep their records, so a shift left out here also leaves Calendar at the next sync.
 * `start` is the settings in use before anything was entered. Where both have something, the file's stays.
 */
export function joinEntered(file: Partial<SavedData>, now: { settings: JapanWorkSecretarySettings; data: JapanWorkSecretaryData }, start: Partial<JapanWorkSecretarySettings>): { joined: SavedData; added: boolean } {
	const settings: Record<string, unknown> = { ...file.settings };
	const before = start as Record<string, unknown>;
	for (const [key, value] of Object.entries(now.settings)) {
		// Model lists are fetched again when needed.
		if (key === 'modelCache' || value === undefined || same(value, before[key])) continue;
		const saved = settings[key];
		if (!Array.isArray(value) || !Array.isArray(saved)) {
			settings[key] = value;
			continue;
		}
		const old = (before[key] ?? []) as unknown[];
		const known = (item: unknown) => key === 'storeConfigs'
			? (saved as StoreConfig[]).some(store => store.name === (item as StoreConfig).name || store.aliases?.includes((item as StoreConfig).name))
			: saved.some(other => same(other, item));
		settings[key] = [...(saved as unknown[]), ...(value as unknown[]).filter(item => !old.some(other => same(other, item)) && !known(item))];
	}

	const data = file.data ?? {};
	const shifts = data.shifts ?? [], rules = data.recurringShifts ?? [], templates = data.shiftTemplates ?? [];
	const newShifts = now.data.shifts.filter(shift => !shift.isSample && !shifts.some(other => other.id === shift.id) && !isDuplicateShift(shifts, shift));
	const newRules = now.data.recurringShifts.filter(rule => !rules.some(other => other.id === rule.id || same({ ...other, id: '' }, { ...rule, id: '' })));
	const newTemplates = now.data.shiftTemplates.filter(template => !templates.some(other => other.id === template.id));
	const joined: SavedData = {
		settings,
		data: {
			...data,
			shifts: [...shifts, ...newShifts],
			recurringShifts: [...rules, ...newRules],
			shiftTemplates: [...templates, ...newTemplates],
			calendarSyncState: { ...now.data.calendarSyncState, ...data.calendarSyncState },
			exchangeRates: { ...now.data.exchangeRates, ...data.exchangeRates }
		}
	};
	return { joined, added: newShifts.length + newRules.length + newTemplates.length > 0 || !same(settings, { ...file.settings }) };
}
