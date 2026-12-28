export interface Shift {
    id: string; // unique identifier
    date: string; // YYYY-MM-DD
    startTime: string; // HH:mm
    endTime: string; // HH:mm
    storeName: string; // e.g., "Store A"
    calculatedWage: number;
    calculatedHours: number; // Decimal hours
    isPaidLeave?: boolean;
    breakMinutes?: number; // Break in minutes: what was taken once confirmed, otherwise the planned break
    /** The break minutes are what was actually taken. Unconfirmed shifts count as scheduled toward the 28 hours. */
    breakConfirmed?: boolean;
    isSynced?: boolean; // Track if synced to calendar
    /** Sample shift loaded from the empty dashboard; never synced or exported, removed together. */
    isSample?: boolean;
    /** Until this shift is in Calendar: the weekly day it was made from, whose event it takes over with the user's notes. */
    replaces?: string;
}

export interface CalendarSyncRecord {
    fingerprint: string;
    syncedAt: string;
    /** 'kept': the shift is gone, but its event has the user's notes and was left in Calendar. */
    status?: 'synced' | 'failed' | 'kept';
    failedAt?: string;
    calendarName?: string;
    source?: 'manual' | 'recurring';
    shift?: {
        id: string;
        date: string;
        startTime: string;
        endTime: string;
        storeName: string;
    };
}

export interface WageBandConfig {
    baseWage: number;
    morningWage: number;
    eveningWage: number;
    nightWage: number;
    holidayBonus?: number;
    commutingAllowance?: number;
}

export interface EffectiveWageBandConfig extends WageBandConfig {
    effectiveFrom: string; // YYYY-MM-DD
}

export interface StoreConfig extends WageBandConfig {
    id: string;
    name: string;
    aliases: string[];
    shortName?: string;
    colorClass?: string;
    wageBands?: EffectiveWageBandConfig[];
}

export interface WageSettingsFallback extends WageBandConfig {
    storeConfigs?: StoreConfig[];
}

export const DEFAULT_STORE_CONFIGS: StoreConfig[] = [
    {
        id: 'store-a',
        name: 'Store A',
        aliases: ['Store A', 'A'],
        shortName: 'A',
        colorClass: 'store-0',
        baseWage: 1200,
        morningWage: 1300,
        eveningWage: 1250,
        nightWage: 1500,
        holidayBonus: 0,
        commutingAllowance: 0,
        wageBands: [
            {
                effectiveFrom: '0000-01-01',
                baseWage: 1200,
                morningWage: 1300,
                eveningWage: 1250,
                nightWage: 1500,
                holidayBonus: 0,
                commutingAllowance: 0
            }
        ]
    }
];

export function cloneDefaultStoreConfigs(): StoreConfig[] {
    return DEFAULT_STORE_CONFIGS.map(store => ({
        ...store,
        aliases: [...store.aliases],
        wageBands: store.wageBands?.map(band => ({ ...band }))
    }));
}

function normalizeWageBands(store: StoreConfig, fallback: StoreConfig): EffectiveWageBandConfig[] {
    // Without bands, the store's own rates come first; the default store's only fill what was never saved.
    const bands = store.wageBands && store.wageBands.length > 0 ? store.wageBands : [{ effectiveFrom: '0000-01-01' } as EffectiveWageBandConfig];

    return bands
        .map(band => ({
            effectiveFrom: band.effectiveFrom || '0000-01-01',
            baseWage: Number(band.baseWage ?? store.baseWage ?? fallback.baseWage),
            morningWage: Number(band.morningWage ?? store.morningWage ?? fallback.morningWage),
            eveningWage: Number(band.eveningWage ?? store.eveningWage ?? fallback.eveningWage),
            nightWage: Number(band.nightWage ?? store.nightWage ?? fallback.nightWage),
            holidayBonus: Number(band.holidayBonus ?? store.holidayBonus ?? fallback.holidayBonus ?? 0),
            commutingAllowance: Number(band.commutingAllowance ?? store.commutingAllowance ?? fallback.commutingAllowance ?? 0)
        }))
        .sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
}

export function normalizeStoreConfigs(stores?: StoreConfig[]): StoreConfig[] {
    if (!stores || stores.length === 0) return cloneDefaultStoreConfigs();

    return stores.map((store, index) => {
        const fallback = DEFAULT_STORE_CONFIGS[index] || DEFAULT_STORE_CONFIGS[0];
        const name = store.name || fallback.name;
        const wageBands = normalizeWageBands(store, fallback);
        const latestBand = wageBands[wageBands.length - 1];
        return {
            ...fallback,
            ...store,
            id: store.id || name,
            name,
            aliases: store.aliases && store.aliases.length > 0 ? store.aliases : [name],
            shortName: store.shortName || name,
            colorClass: store.colorClass || `store-${index % 5}`,
            baseWage: latestBand.baseWage,
            morningWage: latestBand.morningWage,
            eveningWage: latestBand.eveningWage,
            nightWage: latestBand.nightWage,
            holidayBonus: latestBand.holidayBonus,
            commutingAllowance: latestBand.commutingAllowance,
            wageBands
        };
    });
}

/** Whether a store with this name or alias is still in settings. */
export function knowsStore(settings: WageSettingsFallback, storeName: string): boolean {
    const name = (storeName || '').trim();
    return normalizeStoreConfigs(settings.storeConfigs).some(store => store.name === name || store.aliases.includes(name));
}

export function findStoreConfig(settings: WageSettingsFallback, storeName: string): StoreConfig {
    const normalizedStores = normalizeStoreConfigs(settings.storeConfigs);
    const normalizedName = (storeName || '').trim();
    return normalizedStores.find(store =>
        store.name === normalizedName || store.aliases.some(alias => alias === normalizedName)
    ) || normalizedStores[0];
}

export function getStoreWageBand(settings: WageSettingsFallback, storeName: string, date: string = '9999-12-31'): WageBandConfig {
    const store = findStoreConfig(settings, storeName);
    const wageBands = normalizeWageBands(store, store);
    const matchedBand = wageBands
        .filter(band => band.effectiveFrom <= date)
        .pop() || wageBands[0];

    return {
        baseWage: Number(matchedBand.baseWage ?? store.baseWage ?? settings.baseWage),
        morningWage: Number(matchedBand.morningWage ?? store.morningWage ?? settings.morningWage),
        eveningWage: Number(matchedBand.eveningWage ?? store.eveningWage ?? settings.eveningWage),
        nightWage: Number(matchedBand.nightWage ?? store.nightWage ?? settings.nightWage),
        holidayBonus: Number(matchedBand.holidayBonus ?? store.holidayBonus ?? settings.holidayBonus ?? 0),
        commutingAllowance: Number(matchedBand.commutingAllowance ?? store.commutingAllowance ?? settings.commutingAllowance ?? 0)
    };
}

export function getStoreDisplayName(settings: WageSettingsFallback, storeName: string): string {
    return findStoreConfig(settings, storeName).name;
}

export function getStoreShortName(settings: WageSettingsFallback, storeName: string): string {
    const store = findStoreConfig(settings, storeName);
    return store.shortName || store.name;
}

export function getStoreColorClass(settings: WageSettingsFallback, storeName: string): string {
    const stores = normalizeStoreConfigs(settings.storeConfigs);
    const own = findStoreConfig(settings, storeName);
    const known = (store: StoreConfig) => /^store-[0-4]$/.test(store.colorClass ?? '');
    if (known(own)) return own.colorClass!;
    // Settings from early versions name colours that no longer exist: such stores take the ones no other store uses.
    const taken = new Set(stores.filter(known).map(store => store.colorClass));
    const free = [0, 1, 2, 3, 4].map(n => `store-${n}`).filter(name => !taken.has(name));
    const place = stores.filter(store => !known(store)).findIndex(store => store.id === own.id);
    return free.length ? free[place % free.length] : `store-${place % 5}`;
}

export interface RecurringInstanceIdParts {
    ruleId: string;
    date: string;
}

export function buildRecurringInstanceId(ruleId: string, date: string): string {
    return `recurring::${encodeURIComponent(ruleId)}::${date}`;
}

export function parseRecurringInstanceId(id: string): RecurringInstanceIdParts | null {
    const modernMatch = id.match(/^recurring::(.+)::(\d{4}-\d{2}-\d{2})$/);
    if (modernMatch) {
        return {
            ruleId: decodeURIComponent(modernMatch[1]),
            date: modernMatch[2]
        };
    }

    const legacyMatch = id.match(/^recurring-(.+)-(\d{4}-\d{2}-\d{2})$/);
    if (legacyMatch) {
        return {
            ruleId: legacyMatch[1],
            date: legacyMatch[2]
        };
    }

    return null;
}

export interface RecurringShift {
    id: string;
    dayOfWeek: number; // 0 (Sun) to 6 (Sat)
    startTime: string; // HH:mm
    endTime: string; // HH:mm
    storeName: string;
    startDate?: string; // YYYY-MM-DD
    endDate?: string;   // YYYY-MM-DD
    exceptions?: string[]; // Array of YYYY-MM-DD to skip
}

export interface ShiftTemplatePattern {
    dayOfWeek: number; // 0 (Sun) to 6 (Sat)
    startTime: string; // HH:mm
    endTime: string; // HH:mm
    storeName: string;
}

export interface ShiftTemplate {
    id: string;
    name: string;
    patterns: ShiftTemplatePattern[];
    createdAt: string;
    updatedAt: string;
}

export interface ExchangeRateSnapshot {
    date: string; // Payroll date used for this snapshot, YYYY-MM-DD
    rate: number; // 1 JPY to CNY
    provider: string;
    providerDate?: string; // Date returned by the provider, YYYY-MM-DD
    fetchedAt: string;
}

export interface JapanWorkSecretaryData {
    shifts: Shift[];
    recurringShifts: RecurringShift[];
    shiftTemplates: ShiftTemplate[];
    exchangeRates: { [payDate: string]: ExchangeRateSnapshot };
    calendarSyncState: { [calendarAndShiftId: string]: CalendarSyncRecord };
    lastSyncTime: string | null;
    lastSyncAttemptTime: string | null;
}

export const DEFAULT_DATA: JapanWorkSecretaryData = {
    shifts: [],
    recurringShifts: [],
    shiftTemplates: [],
    exchangeRates: {},
    calendarSyncState: {},
    lastSyncTime: null,
    lastSyncAttemptTime: null
};

/**
 * Whether shifts go to macOS Calendar as they are saved. Settings saved before the switch existed
 * keep doing what they did (sync); a new install starts with it off; a saved choice wins.
 */
export function calendarSyncFromSaved(saved: { syncToCalendar?: unknown } | null | undefined): boolean {
    if (!saved) return false;
    return typeof saved.syncToCalendar === 'boolean' ? saved.syncToCalendar : true;
}

/** A saved time as a time field can show it: 24:00 is 00:00 and 25:30 is 01:30 (the next morning, as the wage calculator reads an end before the start). */
export function timeForField(time: string | undefined): string | undefined {
    const m = /^(\d{1,2}):(\d{2})$/.exec(time ?? '');
    if (!m) return time;
    const h = Number(m[1]);
    return h >= 24 ? `${String(h - 24).padStart(2, '0')}:${m[2]}` : time;
}

/** What a shift form must have before it is saved: a real date and both times. Null when it is complete. */
export function shiftFormProblem(date: string, start: string, end: string): 'date' | 'time' | null {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(new Date(`${date}T00:00:00`).getTime())) return 'date';
    if (!/^\d{2}:\d{2}$/.test(start) || !/^\d{2}:\d{2}$/.test(end)) return 'time';
    return null;
}

/**
 * A saved shift as the form shows it, so what is on screen is what gets saved: a start of 24:00 or later is the next
 * date's early morning (24:00–08:00 on the 19th shows as 00:00–08:00 on the 20th), and every time fits a time field.
 */
export function shiftForFields(date: string, start: string, end: string): { date: string; start: string; end: string } {
    const hour = (time: string) => { const m = /^(\d{1,2}):\d{2}$/.exec(time); return m ? Number(m[1]) : NaN; };
    let shown = date;
    if (hour(start) >= 24 && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
        const next = new Date(`${date}T12:00:00Z`);
        next.setUTCDate(next.getUTCDate() + 1);
        shown = next.toISOString().slice(0, 10);
    }
    return { date: shown, start: timeForField(start) ?? start, end: timeForField(end) ?? end };
}

/** Two midnight fields mean a full day unless editing a saved zero-hour midnight shift. */
export function timesFromFields(start: string, end: string, saved?: Pick<Shift, 'startTime' | 'endTime'>): { start: string; end: string } {
    const wasZero = !!saved && timeForField(saved.startTime) === '00:00'
        && (saved.startTime === saved.endTime || (saved.startTime === '24:00' && saved.endTime === '00:00'));
    return start === '00:00' && end === '00:00' && !wasZero ? { start, end: '24:00' } : { start, end };
}
