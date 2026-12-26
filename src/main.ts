import { Platform, Plugin, Notice, Editor, TFile, arrayBufferToBase64, normalizePath, requestUrl } from 'obsidian';
import { moment } from './time';
import { tr } from './i18n';
import { registerBasesViewWhenReady } from './basesSupport';
import { DEADLINE_VIEW_ID, deadlineViewRegistration } from './deadlineView';
import { JapanWorkSecretarySettingTab, DEFAULT_SETTINGS, JapanWorkSecretarySettings, migrateIncomeAlerts } from './settings';
import { JapanWorkSecretaryData, DEFAULT_DATA, RecurringShift, Shift, calendarSyncFromSaved, knowsStore, normalizeStoreConfigs, parseRecurringInstanceId } from './data';
import { DashboardView, DASHBOARD_VIEW_TYPE } from './dashboardView';
import { AIParser, ParsedShiftDraft, draftToShift, normalizeOvernight, splitRosterNames } from './aiParser';
import { ShiftReviewModal, isDuplicateShift, noShiftsMessage } from './reviewModal';
import { buildPayNote, buildShiftsIcs, mergePayNote } from './exportShifts';
import { mergeCssClasses } from './noteClass';
import { buildDeclarationNote, declarationFileName, mergeDeclarationNote, numberedFileName, resaveTarget, storeNameResolver } from './declaration';
import { DeclarationModal } from './declarationModal';
import { expandShiftsInRange, payCommutingOncePerDay } from './shiftRange';
import { parseVacationPeriods } from './hoursTracker';
import { WageCalculator } from './wageCalculator';
import { CalendarSyncAction, MacCalendarSync } from './macCalendarSync';
import {
    CalendarSyncMode,
    buildCalendarSyncFingerprint,
    buildCalendarSyncStateKey,
    collectCalendarSyncShifts,
    createRecurringCalendarShift,
    findCalendarSyncOrphans,
    getCalendarSyncRecord,
    invalidateCalendarSyncRecord,
    planCalendarSync
} from './calendarSyncPlanner';
import { HolidayUtility } from './holidayUtility';
import { AiError, createAiClient, describeAiError } from './ai/kit';
import { migrateAiSettings, preferReadableKey } from './ai/migrate';
import type { AiClient, AiSlot } from './vendor/rex-ai-kit/index';
import { TaskProgress } from './ai/progress';
import { DiskRead, readDataFile, setAside } from './dataFile';
import { Base, Changes, SavedData, baseOf, changesIn, mergeData, noteChanges, sumOf } from './mergeData';

export interface JapanWorkSecretaryPluginData {
    settings: JapanWorkSecretarySettings;
    data: JapanWorkSecretaryData;
}

export interface CalendarSyncSummary {
    created: number;
    updated: number;
    deleted: number;
    skipped: number;
    failed: number;
    total: number;
}

interface CalendarSyncOptions {
    mode: CalendarSyncMode;
    startDate?: string;
    endDate?: string;
    label?: string;
}

/** Files whose contents are kept in memory to compare with. */
const KNOWN_FILES = 20;
const IMAGE_TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', heic: 'image/heic' };

export function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

export default class JapanWorkSecretaryPlugin extends Plugin {
	settings: JapanWorkSecretarySettings;
    shiftData: JapanWorkSecretaryData;
    /** Shared AI layer: providers, Keychain keys, model lists. Nothing is requested at load. */
    ai: AiClient;
    private readonly holidayCacheTtlMs = 7 * 24 * 60 * 60 * 1000;
    private calendarSyncInProgress: boolean = false;
    private lastWrite: Promise<void> = Promise.resolve();
    private nextSave: Promise<void> | null = null;
    /** data.json was there when last read or written, so finding none is likely a sync tool replacing it. */
    private onDisk = false;
    /** data.json could not be read at the start: the shifts and settings in use lack what the file holds. */
    private unread = false;
    /** What was changed, here or elsewhere, with its history: see mergeData.ts. Saved with the data. */
    private changes: Changes = {};
    /** What data.json held when it was last read or written here: what differs from it now was changed here. */
    private base: Base = new Map();
    /** The sum of that file: as long as it is there, nothing came from elsewhere. */
    private baseSum = '';
    /** What the last files read or written here held, by sum: tells what an earlier version deleted from what it never saw. */
    private known = new Map<string, Base>();
    /** The defaults of a new install. */
    private untouched: Base = new Map();
    /** No data.json was read yet. */
    private fresh = true;
    /** An unreadable data.json was replaced since the start; the whole one may still arrive. */
    private waiting = false;
    /** A save is waiting, because data.json could neither be read nor copied. */
    private held = false;

	async onload() {
		const migrated = await this.loadDataStore();
        this.ai = createAiClient(this.app.secretStorage, this.settings.modelCache);
        if (migrated) await this.saveSettings();
        this.registerInterval(window.setInterval(() => void this.catchUp().catch(error => console.error('Saving failed.', error)), 60_000));
        if (this.unread) {
            this.app.workspace.onLayoutReady(() => new Notice(tr(
                'Japan Work Secretary: data.json could not be read, so your shifts are not shown. The file has not been changed. They come back as soon as it can be read, for example when your sync tool has finished. Until then nothing goes to Calendar.',
                'Japan Work Secretary：读不出 data.json，所以没有显示你的班次。文件没有被改动；等它能读了（比如同步完成后），内容会自动回来。在那之前不会改动日历。'
            ), 0));
        }
        // The saved holidays are already in use; fetching newer ones waits until Obsidian has finished starting.
        this.app.workspace.onLayoutReady(() => {
            // Fetching saves them, and starting must not write over a file that could not be read.
            if (this.unread) return;
            this.refreshHolidayCache().catch(error => {
                console.warn('Failed to refresh Japanese holiday cache.', error);
            });
        });

		registerBasesViewWhenReady(this, DEADLINE_VIEW_ID, () => deadlineViewRegistration(this));

		// Add Settings Tab
		this.addSettingTab(new JapanWorkSecretarySettingTab(this.app, this));

        // Register Dashboard View
		this.registerView(
			DASHBOARD_VIEW_TYPE,
			(leaf) => new DashboardView(leaf, this)
		);

        // Command: Parse Shift from Selection
        this.addCommand({
            id: 'parse-shift-text-selection',
            name: tr('Read shifts from selected text', '从选中的文字读取班次'),
            editorCallback: (editor: Editor) => {
                const selection = editor.getSelection();
                if (!selection) {
                    new Notice(tr('Select the text that contains your shifts first.', '请先选中含有班次的文字。'));
                    return;
                }
                void this.parseShiftSelection(selection);
            }
        });

        this.addCommand({
            id: 'parse-shift-image',
            name: tr('Read shifts from images in the current note', '从当前笔记的图片读取班次'),
            callback: () => void this.parseShiftImage()
        });

        this.addCommand({
            id: 'open-dashboard',
            name: tr('Open dashboard', '打开面板'),
            callback: () => void this.openDashboard()
        });

        this.addCommand({
            id: 'sync-smart-to-calendar',
            name: tr('Sync changed shifts to macOS Calendar', '把改动的班次同步到 macOS 日历'),
            callback: () => void this.smartSyncCalendar()
        });

        this.addCommand({
            id: 'sync-all-to-calendar',
            name: tr('Rewrite all shifts in macOS Calendar', '在 macOS 日历里重写全部班次'),
            callback: () => void this.syncAllShifts()
        });

        this.addCommand({
            id: 'create-hours-declaration',
            name: tr('Save hours at other workplaces for one employer', '为一家店生成其他打工地点的工时申报'),
            callback: () => new DeclarationModal(this.app, this).open()
        });

        this.addCommand({
            id: 'refresh-japanese-holidays',
            name: tr('Refresh Japanese holiday cache', '刷新日本假日缓存'),
            callback: async () => {
                await this.refreshHolidayCache(true);
                new Notice(tr('Japanese holiday cache refreshed.', '已刷新日本假日缓存。'));
            }
        });

	}

	/** Returns true when settings from an older version were brought up to date and should be saved. */
	async loadDataStore(): Promise<boolean> {
        const disk = await readDataFile(() => this.loadData(), false);
        this.onDisk = disk.state !== 'missing';
        this.unread = disk.state === 'unreadable';
        this.useData(null);
        this.untouched = this.base = baseOf(this.content());
        this.changes = {};
        this.baseSum = '';
        this.fresh = disk.state !== 'ok';
        if (disk.state !== 'ok') return false;
        // A copy: the file as it was read is still needed to compare with.
        const migrated = this.useData(structuredClone(disk.data));
        this.changes = changesIn(disk.data, this.content(), Date.now());
        this.base = baseOf(this.content());
        this.baseSum = sumOf(disk.data);
        this.remember(this.baseSum, this.base);
        return migrated;
    }

    private remember(sum: string, held: Base) {
        this.known.delete(sum);
        this.known.set(sum, held);
        for (const old of this.known.keys()) if (this.known.size > KNOWN_FILES) this.known.delete(old);
    }

    private content() {
        return { settings: this.getSerializableSettings(), data: this.shiftData };
    }

    /** Brings saved data up to date, in place, and uses it; without `pay`, wages are left for later; parts that are missing get their defaults. */
    private useData(loadedData: Partial<SavedData> | null, pay = true): boolean {
        const oldAi = !!loadedData?.settings && !('ai' in loadedData.settings);
		this.settings = Object.assign({}, structuredClone(DEFAULT_SETTINGS), loadedData?.settings);
        this.settings.syncToCalendar = calendarSyncFromSaved(loadedData?.settings);
        // Service, address, model and key name before 1.9.0 become one slot; an old key name is kept while it holds a key.
        // The default slot is left out first, or it would stand in front of the old fields.
        if (oldAi) delete (this.settings as { ai?: AiSlot }).ai;
        this.settings.ai = migrateAiSettings(this.settings);
        preferReadableKey(this.settings.ai, this.app.secretStorage);
        // Fields of the Gemini key before 1.4.0, which 1.7.2 no longer moves.
        const retired = this.settings as { geminiApiKey?: string; useMacKeychainForGeminiApiKey?: boolean };
        delete retired.geminiApiKey;
        delete retired.useMacKeychainForGeminiApiKey;
        this.settings.storeConfigs = normalizeStoreConfigs(this.settings.storeConfigs);
        // Read the saved settings, not the merged ones: the defaults already carry a list of alerts,
        // which would hide the on/off switches saved by 1.1.x.
        this.settings.incomeAlerts = migrateIncomeAlerts(loadedData?.settings ?? {});
        delete this.settings.taxWall88k;
        delete this.settings.taxWall103k;
        delete this.settings.taxWall130k;
        if (!Array.isArray(this.settings.vacationPeriods)) this.settings.vacationPeriods = [];
        if (typeof this.settings.eventTitlePrefix !== 'string') this.settings.eventTitlePrefix = DEFAULT_SETTINGS.eventTitlePrefix;
        if (typeof this.settings.rosterNames !== 'string') this.settings.rosterNames = DEFAULT_SETTINGS.rosterNames;
        this.settings.holidayCache = this.settings.holidayCache || {};
        this.settings.holidayCacheUpdatedAt = this.settings.holidayCacheUpdatedAt || 0;
        HolidayUtility.setHolidayCache(this.settings.holidayCache);
        this.shiftData = Object.assign({}, structuredClone(DEFAULT_DATA), loadedData?.data);
        // These two are kept in `changes` and written with the data.
        delete (this.shiftData as SavedData['data']).changes;
        delete (this.shiftData as SavedData['data']).sum;
        this.shiftData.shifts = this.shiftData.shifts || [];
        this.shiftData.recurringShifts = this.shiftData.recurringShifts || [];
        this.shiftData.shiftTemplates = this.shiftData.shiftTemplates || [];
        this.shiftData.exchangeRates = this.shiftData.exchangeRates || {};
        this.shiftData.calendarSyncState = this.shiftData.calendarSyncState || {};
        this.shiftData.lastSyncTime = this.shiftData.lastSyncTime || null;
        this.shiftData.lastSyncAttemptTime = this.shiftData.lastSyncAttemptTime || null;
        if (!Number.isInteger(this.settings.statutoryRestDay) || this.settings.statutoryRestDay < -1 || this.settings.statutoryRestDay > 6) this.settings.statutoryRestDay = -1;
        if (!(Number(this.settings.restDayWorkRate) >= 1)) this.settings.restDayWorkRate = DEFAULT_SETTINGS.restDayWorkRate;
        // Stored hours and pay follow the current rules (unentered breaks, late-night hours, holiday by calendar day),
        // including shifts saved by older versions.
        const calculator = new WageCalculator(this.settings);
        // A weekly shift saved by 1.9.2 as 22:00–25:00 is read the same way, so its days are paid too; one that would
        // move to the next weekday (a 25:00 start) is left as it is.
        for (const rs of this.shiftData.recurringShifts ?? []) {
            const read = normalizeOvernight({ date: '2000-01-03', startTime: rs.startTime, endTime: rs.endTime });
            if (read.date === '2000-01-03') { rs.startTime = read.startTime; rs.endTime = read.endTime; }
        }
        for (const shift of this.shiftData.shifts) {
            // Samples are made at a store that is not in settings; one the user moved to a real store is a real shift.
            if (shift.isSample && knowsStore(this.settings, shift.storeName)) delete shift.isSample;
            // 1.9.2 saved roster times past midnight as they were written (22:00–25:00), which no calculation reads;
            // they become the times it does (22:00–01:00), the same as a roster read now.
            Object.assign(shift, normalizeOvernight(shift));
            // Shifts saved before breaks had a status came from a form that asked for the break taken, so an entered break is a confirmed one.
            shift.breakConfirmed ??= shift.breakMinutes !== undefined;
            if (!pay) continue;
            // A store removed from settings keeps the pay it was saved with instead of taking the first store's rates.
            if (!knowsStore(this.settings, shift.storeName) && shift.calculatedWage > 0) continue;
            const result = calculator.calculateShiftWage(shift.date, shift.startTime, shift.endTime, shift.isPaidLeave || false, shift.breakMinutes, shift.storeName, shift.breakConfirmed);
            shift.calculatedHours = result.totalHours;
            shift.calculatedWage = result.wageAmount;
        }
        if (pay) payCommutingOncePerDay(this.shiftData.shifts, this.settings, calculator);
        return oldAi;
	}

    /** Re-render open dashboards after a setting changes. */
    refreshDashboards() {
        for (const leaf of this.app.workspace.getLeavesOfType(DASHBOARD_VIEW_TYPE)) {
            if (leaf.view instanceof DashboardView) leaf.view.render();
        }
    }

    async saveSettings() {
        if (this.ai) this.settings.modelCache = this.ai.cache.toJSON();
        await this.saveDataStore();
	}

    /** Saves run one after another; changes made while one is waiting go with it. */
    async saveDataStore() {
        this.nextSave ??= this.inTurn(async () => {
            this.nextSave = null;
            const disk = await this.readToReplace();
            if (!disk) return;
            // Set aside: the whole file may still arrive.
            if (this.unread && disk.state !== 'ok') this.waiting = true;
            if (disk.state === 'ok') this.takeIn(disk.data);
            await this.write();
        });
        await this.nextSave;
    }

    /** For what the plugin fetched by itself: kept in memory while data.json is not there or cannot be read, and saved with the next change. */
    async saveFetched() {
        if (!this.unread && this.onDisk) await this.saveDataStore();
    }

    /** data.json changed outside this window, for example by a sync tool. */
    async onExternalSettingsChange() {
        if (this.held) await this.saveDataStore();
        else await this.takeArrival();
    }

    /** Once a minute: a save that had to wait, or a file that could not be read at the start, gets another try. */
    async catchUp() {
        if (this.held) await this.saveDataStore();
        // Otherwise a file from elsewhere is noticed when it changes or at the next save.
        else if (this.unread || this.waiting) await this.takeArrival();
    }

    private async takeArrival() {
        // A running Calendar sync saves when it ends, which looks at the file too.
        if (this.calendarSyncInProgress) return;
        await this.inTurn(async () => {
            const disk = await readDataFile(() => this.loadData(), this.onDisk);
            // Missing, empty or broken: likely still arriving.
            if (disk.state === 'ok' && this.takeIn(disk.data)) await this.write();
        });
    }

    /**
     * data.json as it is just before it is written over. A file that stays unreadable is copied beside it first, so
     * nothing in it is lost. Null when even that fails: the file is left alone and the save waits.
     */
    private async readToReplace(): Promise<Exclude<DiskRead, { state: 'unreadable' }> | null> {
        const read = await readDataFile(() => this.loadData(), this.onDisk);
        if (read.state !== 'unreadable') return read;
        const dir = this.manifest.dir;
        const kept = dir ? await setAside(this.app.vault.adapter, dir, moment().format('YYYY-MM-DD')) : read;
        if (kept.state === 'unreadable') {
            if (!this.held) new Notice(tr(
                'Japan Work Secretary: data.json cannot be read right now, so your change is not saved yet. It is kept while Obsidian stays open, and saving is tried again every minute. Until then nothing goes to Calendar.',
                'Japan Work Secretary：现在读不出 data.json，刚才的改动还没存进去。只要 Obsidian 开着，改动就还在，每分钟会再试一次。在那之前不会改动日历。'
            ), 0);
            this.held = true;
            return null;
        }
        if (kept.state !== 'aside') return kept;
        if (kept.backup) new Notice(tr(
            `Japan Work Secretary: data.json was damaged. A copy is in ${kept.backup}, and what is shown here was saved.`,
            `Japan Work Secretary：data.json 已损坏。原文件另存为 ${kept.backup}，并保存了现在显示的数据。`
        ), 0);
        return { state: 'missing' };
    }

    private inTurn(work: () => Promise<void>): Promise<void> {
        const run = this.lastWrite.then(work);
        this.lastWrite = run.catch(() => undefined);
        return run;
    }

    /** Joins a data.json from elsewhere with what is in use. True when the file lacks something and should be written. */
    private takeIn(file: Partial<SavedData>): boolean {
        const sum = sumOf(file);
        if (sum === this.baseSum || (!file.data && !file.settings)) return false;
        const now = Date.now();
        const mine = this.content();
        noteChanges(mine, this.base, this.changes, now, file.data?.changes);
        // An open settings tab holds on to the settings object, so it stays the same one.
        const inUse = this.settings;
        this.useData(structuredClone(file), false);
        const theirs = this.content();
        const merged = mergeData({ ...mine, changes: this.changes }, file, theirs, this.untouched, this.known, this.fresh, now);
        this.remember(sum, baseOf(theirs));
        this.useData(merged);
        for (const key of Object.keys(inUse)) delete (inUse as unknown as Record<string, unknown>)[key];
        this.settings = Object.assign(inUse, this.settings);
        if (this.fresh) this.ai = createAiClient(this.app.secretStorage, this.settings.modelCache);
        this.changes = merged.changes;
        this.base = baseOf(this.content());
        this.baseSum = sum;
        this.fresh = this.unread = this.waiting = false;
        this.onDisk = true;
        this.refreshDashboards();
        return merged.write;
    }

    private async write() {
        const content = this.content();
        noteChanges(content, this.base, this.changes, Date.now());
        const saved: SavedData = { settings: content.settings, data: { ...content.data, ...(Object.keys(this.changes).length > 0 && { changes: this.changes }) } };
        saved.data.sum = sumOf(saved);
        // Noted before writing: the change is announced while it is being written.
        this.base = baseOf(content);
        this.baseSum = saved.data.sum;
        this.remember(this.baseSum, this.base);
        await this.saveData(saved);
        this.onDisk = true;
        this.unread = false;
        this.held = false;
    }

    /** While data.json cannot be read, what is in use may lack shifts, so nothing in Calendar is added, changed or deleted. */
    private calendarHeld(): string | null {
        return this.unread || this.held
            ? tr('data.json cannot be read right now, so Calendar is left as it is.', '现在读不出 data.json，日历先不改动。')
            : null;
    }

    private getSerializableSettings(): JapanWorkSecretarySettings {
        return {
            ...this.settings,
            storeConfigs: normalizeStoreConfigs(this.settings.storeConfigs)
        };
    }

    /** The name shown while waiting for a reply. */
    private aiLabel(): string {
        return this.ai.provider(this.settings.ai).name;
    }

    openSettings() {
        const setting = (this.app as typeof this.app & { setting?: { open(): void; openTabById(id: string): void } }).setting;
        setting?.open();
        setting?.openTabById(this.manifest.id);
    }

    /** Shows why reading failed, with one next step: settings when nothing is set up, otherwise Retry. */
    private failAi(progress: TaskProgress, error: unknown, retry: () => void) {
        if (progress.cancelled || (error instanceof AiError && error.kind === 'aborted')) return;
        const setup = error instanceof AiError && (error.kind === 'no-key' || error.kind === 'auth' || error.kind === 'model' || error.detail === 'images');
        if (setup) progress.fail(describeAiError(error), () => this.openSettings(), tr('Open settings', '打开设置'));
        else progress.fail(describeAiError(error), retry);
    }

    async refreshHolidayCache(force: boolean = false) {
        const cacheAge = Date.now() - (this.settings.holidayCacheUpdatedAt || 0);
        const hasCache = Object.keys(this.settings.holidayCache || {}).length > 0;
        if (!force && hasCache && cacheAge < this.holidayCacheTtlMs) {
            HolidayUtility.setHolidayCache(this.settings.holidayCache);
            return;
        }

        const response = await requestUrl({ url: HolidayUtility.HOLIDAY_API_URL });
        const holidayData = response.json as unknown;

        if (!holidayData || typeof holidayData !== 'object' || Array.isArray(holidayData)) {
            throw new Error('Unexpected holiday API response.');
        }

        const normalized: { [date: string]: string } = {};
        Object.entries(holidayData as Record<string, unknown>).forEach(([date, name]) => {
            if (/^\d{4}-\d{2}-\d{2}$/.test(date) && typeof name === 'string') {
                normalized[date] = name;
            }
        });

        this.settings.holidayCache = normalized;
        this.settings.holidayCacheUpdatedAt = Date.now();
        HolidayUtility.setHolidayCache(normalized);
        if (force) await this.saveSettings();
        else await this.saveFetched();
    }
	
    /**
     * Helper to process raw shift data (calc wage, de-duplicate, save, sync)
     */
    /** A made-up week this week, so a new dashboard shows hours, pay and the 28-hour check at once. */
    async loadSampleWeek() {
        const monday = moment().startOf('isoWeek');
        const store = tr('Sample store', '示例店');
        const plan: [number, string, string][] = [[0, '17:00', '22:00'], [2, '17:00', '22:00'], [4, '18:00', '23:00'], [5, '09:00', '15:00'], [6, '10:00', '16:00']];
        const calculator = new WageCalculator(this.settings);
        for (const [offset, startTime, endTime] of plan) {
            const date = monday.clone().add(offset, 'day').format('YYYY-MM-DD');
            const wage = calculator.calculateShiftWage(date, startTime, endTime, false, undefined, store);
            this.shiftData.shifts.push({ id: `sample-${date}`, date, startTime, endTime, storeName: store, calculatedHours: wage.totalHours, calculatedWage: wage.wageAmount, isSample: true });
        }
        await this.saveDataStore();
        this.refreshDashboards();
    }

    async removeSamples() {
        this.shiftData.shifts = this.shiftData.shifts.filter(shift => !shift.isSample);
        await this.saveDataStore();
        this.refreshDashboards();
        new Notice(tr('Sample shifts removed.', '示例班次已删除。'));
    }

    async processRawShifts(rawShifts: Shift[]) {
        if (!this.ensureScheduleMutationAllowed()) return;
        if (rawShifts.length === 0) {
            new Notice(tr('No shifts found to process.', '没有找到要处理的班次。'));
            return;
        }

        const calculator = new WageCalculator(this.settings);
        const processedShifts = rawShifts.map(shift => {
            // A roster gives the planned shift; the break is confirmed later, once it is known.
            const breakConfirmed = shift.breakConfirmed ?? false;
            const wageResult = calculator.calculateShiftWage(shift.date, shift.startTime, shift.endTime, shift.isPaidLeave || false, shift.breakMinutes, shift.storeName, breakConfirmed);
            return {
                ...shift,
                breakConfirmed,
                calculatedHours: wageResult.totalHours,
                calculatedWage: wageResult.wageAmount
            }
        });

        const newlyAddedShifts: Shift[] = [];
        for (const newShift of processedShifts) {
            // The same check as the review: 24:00 and 00:00, 25:00 and 01:00 are the same moment.
            const isDuplicate = isDuplicateShift(this.shiftData.shifts, newShift);

            if (!isDuplicate) {
                this.shiftData.shifts.push(newShift);
                newlyAddedShifts.push(newShift);
            }
        }

        if (newlyAddedShifts.length > 0) {
            payCommutingOncePerDay(this.shiftData.shifts, this.settings, calculator);
            await this.saveDataStore();
            new Notice(tr(`Added ${newlyAddedShifts.length} new shifts.`, `新增 ${newlyAddedShifts.length} 个班次。`));
            if (!this.calendarSyncOn()) return;
            const heldBack = this.calendarHeld();
            if (heldBack) {
                new Notice(heldBack);
                return;
            }

            if (this.calendarSyncInProgress) {
                new Notice(tr('Calendar sync is busy; new shifts were saved and will go out with the next sync.', '日历正在同步。新班次已保存，下次同步时一起写入。'));
                return;
            }
            this.calendarSyncInProgress = true;
            
            try {
                const syncService = new MacCalendarSync(this.settings.calendarName, this.settings.eventTitlePrefix);
                const batch = await syncService.syncMultipleShifts(newlyAddedShifts);
                const syncedAt = new Date().toISOString();

                batch.items.forEach(item => {
                    const shift = newlyAddedShifts.find(candidate => candidate.id === item.shiftId);
                    if (!shift) return;
                    if (item.action) this.recordCalendarSyncSuccess(shift, syncedAt);
                    else this.recordCalendarSyncFailure(shift, syncedAt);
                });
                this.shiftData.lastSyncAttemptTime = syncedAt;
                if (batch.failed === 0) {
                    this.shiftData.lastSyncTime = syncedAt;
                }
                await this.saveDataStore();

                new Notice(this.formatCalendarSyncSummary({
                    created: batch.created,
                    updated: batch.updated,
                    deleted: 0,
                    skipped: 0,
                    failed: batch.failed,
                    total: newlyAddedShifts.length
                }));
            } catch (e) {
                new Notice(tr(`Calendar sync failed: ${errorMessage(e)}`, `日历同步失败：${errorMessage(e)}`));
            } finally {
                this.calendarSyncInProgress = false;
            }
        } else {
            new Notice(tr('No new shifts added (possibly all duplicates).', '没有新增班次（可能都已存在）。'));
        }
    }

    async parseShiftSelection(selection: string) {
        const progress = new TaskProgress(tr('Reading shifts', '读取班次'), 'jws');
        progress.step(tr(`Waiting for ${this.aiLabel()}…`, `等待 ${this.aiLabel()} 回复…`), 1, 2);
        try {
            const drafts = await new AIParser(this.ai, this.settings.ai, this.settings.storeConfigs, new Date(), splitRosterNames(this.settings.rosterNames)).parseText(selection, progress.signal);
            if (progress.cancelled) return;
            progress.close();
            this.reviewDrafts(drafts, tr('the selected text', '选中的文字'));
        } catch (error) {
            this.failAi(progress, error, () => void this.parseShiftSelection(selection));
        }
    }

    /** Reads every image embedded in the active note, then shows one review for all of them. */
    async parseShiftImage(note?: TFile) {
        const activeFile = note ?? this.app.workspace.getActiveFile();
        if (!activeFile) {
            new Notice(tr('Open a note with a schedule image first.', '请先打开含排班图片的笔记。'));
            return;
        }

        const embeds = this.app.metadataCache.getFileCache(activeFile)?.embeds ?? [];
        const images: TFile[] = [];
        for (const embed of embeds) {
            const file = this.app.metadataCache.getFirstLinkpathDest(embed.link.split('#')[0], activeFile.path);
            if (file && IMAGE_TYPES[file.extension.toLowerCase()] && !images.includes(file)) images.push(file);
        }
        if (images.length === 0) {
            new Notice(tr('No images found in this note.', '这篇笔记里没有图片。'));
            return;
        }

        const parser = new AIParser(this.ai, this.settings.ai, this.settings.storeConfigs, new Date(), splitRosterNames(this.settings.rosterNames));
        const service = this.aiLabel();
        const progress = new TaskProgress(tr('Reading shifts', '读取班次'), 'jws');
        const drafts: ParsedShiftDraft[] = [];
        const failed: string[] = [];
        let lastError: unknown;
        for (const [index, image] of images.entries()) {
            if (progress.cancelled) return;
            progress.step(tr(`${image.name}: waiting for ${service}…`, `${image.name}：等待 ${service} 回复…`), index + 1, images.length + 1);
            try {
                const data = arrayBufferToBase64(await this.app.vault.readBinary(image));
                drafts.push(...await parser.parseImage(data, IMAGE_TYPES[image.extension.toLowerCase()], progress.signal));
            } catch (error) {
                if (progress.cancelled) return;
                lastError = error;
                failed.push(image.name);
                // Without a key or with a rejected key, the other images would fail the same way.
                if (error instanceof AiError && (error.kind === 'no-key' || error.kind === 'auth' || error.kind === 'quota' || error.detail === 'images')) break;
            }
        }
        if (drafts.length === 0 && lastError) {
            this.failAi(progress, lastError, () => void this.parseShiftImage(activeFile));
            return;
        }
        progress.close();
        if (failed.length) new Notice(tr(`Could not read ${failed.join(', ')}. The other images are in the review.`, `没能读取 ${failed.join('、')}，其余图片的结果在核对窗口里。`), 8000);
        this.reviewDrafts(drafts, images.length === 1 ? images[0].name : tr(`${images.length} images`, ` ${images.length} 张图片`));
    }

    private reviewDrafts(drafts: ParsedShiftDraft[], source: string) {
        if (drafts.length === 0) {
            const names = splitRosterNames(this.settings.rosterNames);
            new Notice(noShiftsMessage(names), names.length ? 8000 : undefined);
            return;
        }
        new ShiftReviewModal(this.app, this, drafts, source, async confirmed => {
            await this.processRawShifts(confirmed.map(draftToShift));
        }).open();
    }

    private exportPath(name: string): string {
        return normalizePath(`${normalizePath(this.settings.exportFolder || DEFAULT_SETTINGS.exportFolder)}/${name}`);
    }

    private exportFile(name: string): TFile | null {
        return this.app.vault.getFileByPath(this.exportPath(name));
    }

    private async writeVaultFile(name: string, content: string, merge?: (previous: string) => string): Promise<TFile> {
        const folder = normalizePath(this.settings.exportFolder || DEFAULT_SETTINGS.exportFolder);
        if (!this.app.vault.getFolderByPath(folder)) await this.app.vault.createFolder(folder);
        const path = this.exportPath(name);
        const existing = this.app.vault.getFileByPath(path);
        if (existing) {
            await this.app.vault.process(existing, previous => merge ? merge(previous) : content);
            return existing;
        }
        return this.app.vault.create(path, content);
    }

    /** A note with every shift and the estimated pay, to compare with the payslip. */
    async savePayNote(allShifts: Shift[], start: string, end: string, total: number) {
        // Sample shifts are for looking around only.
        // The caller leaves sample shifts out before working out the total, overtime included.
        const shifts = allShifts.filter(shift => !shift.isSample);
        const name = `Pay ${start} to ${end}.md`;
        // The tables are rewritten each time; classes the user added and anything under "Notes" stay.
        const previous = this.exportFile(name);
        const fm = previous ? this.app.metadataCache.getFileCache(previous)?.frontmatter : undefined;
        const cssClasses = mergeCssClasses(fm?.cssclasses ?? fm?.cssclass, this.settings.noteCssClass);
        const fresh = buildPayNote(shifts, start, end, total, new Date(), cssClasses);
        const file = await this.writeVaultFile(name, fresh, previous => mergePayNote(previous, fresh));
        await this.app.workspace.getLeaf(true).openFile(file);
    }

    /** A Japanese sheet for one employer with the hours at the other workplaces; no pay. */
    async saveDeclarationNote(employerName: string, start: string, end: string, showOtherNames: boolean) {
        const stores = normalizeStoreConfigs(this.settings.storeConfigs);
        const employer = stores.find(store => store.name === employerName) ?? stores[0];
        // Every 7-day window touching the period is complete, with the night shift that ends on its first day.
        const shifts = expandShiftsInRange(this.shiftData, this.settings, moment(start, 'YYYY-MM-DD').subtract(7, 'days'), moment(end, 'YYYY-MM-DD').add(6, 'days'))
            .filter(shift => !shift.isSample);
        const build = (cssClasses: string[]) => buildDeclarationNote({
            employer, start, end, shifts, showOtherNames, cssClasses,
            // Same workplaces as pay: a removed store is its own, empty or unreadable names are the first store.
            // Weekly shifts at a removed store count as that store too, not the first one.
            displayName: storeNameResolver(this.settings, [...this.shiftData.shifts, ...shifts]),
            vacationPeriods: parseVacationPeriods(this.settings.vacationPeriods || []),
            now: new Date()
        });
        const name = declarationFileName(employer.name, start, end);
        const previous = this.exportFile(name);
        // Saving again keeps the name and notes the person wrote; a sheet with corrections in it is never replaced.
        const fm = previous ? this.app.metadataCache.getFileCache(previous)?.frontmatter : undefined;
        const fresh = build(mergeCssClasses(fm?.cssclasses ?? fm?.cssclass, this.settings.noteCssClass));
        const saved = new Map<string, string>();
        for (let n = 1; ; n++) {
            const path = n === 1 ? name : numberedFileName(name, n);
            const file = this.exportFile(path);
            if (!file) break;
            saved.set(path, await this.app.vault.read(file));
        }
        const target = resaveTarget(name, path => saved.get(path) ?? null, fresh);
        // A numbered copy being saved again keeps its own classes, not the first sheet's.
        const own = !target.created && target.path !== name ? this.exportFile(target.path) : null;
        const ownFm = own ? this.app.metadataCache.getFileCache(own)?.frontmatter : undefined;
        const freshFor = own ? build(mergeCssClasses(ownFm?.cssclasses ?? ownFm?.cssclass, this.settings.noteCssClass)) : fresh;
        const file = target.created
            ? await this.writeVaultFile(target.path, target.content)
            : await this.writeVaultFile(target.path, own ? (mergeDeclarationNote(saved.get(target.path) ?? '', freshFor) ?? target.content) : target.content, current => mergeDeclarationNote(current, freshFor) ?? current);
        if (target.path !== name) new Notice(tr(`${name.replace(/\.md$/, '')} has your own changes, so this sheet was saved in ${target.path.replace(/\.md$/, '')}.`, `${name.replace(/\.md$/, '')} 里有你改过的内容，这次存进 ${target.path.replace(/\.md$/, '')}。`));
        await this.app.workspace.getLeaf(true).openFile(file);
    }

    async exportIcs(allShifts: Shift[], start?: string, end?: string) {
        const shifts = allShifts.filter(shift => !shift.isSample);
        // One file per period, so exporting December does not replace November.
        const file = await this.writeVaultFile(start && end ? `Shifts ${start} to ${end}.ics` : 'shifts.ics', buildShiftsIcs(shifts, this.settings.eventTitlePrefix, new Date()));
        new Notice(tr(`Saved ${file.path}. Open it to add ${shifts.length === 1 ? 'the shift' : 'the shifts'} to your calendar.`, `已保存 ${file.path}。打开它即可把班次加入日历。`));
    }

    async openDashboard() {
        const { workspace } = this.app;

        let leaf = workspace.getLeavesOfType(DASHBOARD_VIEW_TYPE)[0];

        if (!leaf) {
            leaf = workspace.getRightLeaf(false) || workspace.getLeaf(true);
            await leaf.setViewState({ type: DASHBOARD_VIEW_TYPE, active: true });
        }

        await workspace.revealLeaf(leaf);
    }

    private createRecurringShiftForSync(date: string, rule: RecurringShift): Shift {
        const calculator = new WageCalculator(this.settings);
        const wage = calculator.calculateShiftWage(
            date,
            rule.startTime,
            rule.endTime,
            false,
            undefined,
            rule.storeName
        );
        return createRecurringCalendarShift(date, rule, wage.totalHours, wage.wageAmount);
    }

    private recordCalendarSyncSuccess(shift: Shift, syncedAt: string) {
        const calendarName = this.settings.calendarName.trim();
        const stateKey = buildCalendarSyncStateKey(shift.id, calendarName);
        this.shiftData.calendarSyncState[stateKey] = {
            fingerprint: buildCalendarSyncFingerprint(shift, this.settings.calendarName, this.settings.eventTitlePrefix),
            syncedAt,
            status: 'synced',
            calendarName,
            source: parseRecurringInstanceId(shift.id) ? 'recurring' : 'manual',
            shift: {
                id: shift.id,
                date: shift.date,
                startTime: shift.startTime,
                endTime: shift.endTime,
                storeName: shift.storeName
            }
        };

        // Remove an early unscoped record after migrating it to a calendar-scoped key.
        const legacyRecord = this.shiftData.calendarSyncState[shift.id];
        if (
            stateKey !== shift.id &&
            (!legacyRecord?.calendarName || legacyRecord.calendarName.trim() === calendarName)
        ) {
            delete this.shiftData.calendarSyncState[shift.id];
        }

        const manualShift = this.shiftData.shifts.find(candidate => candidate.id === shift.id);
        if (manualShift) {
            manualShift.isSynced = true;
            delete manualShift.replaces;
        }
    }

    private recordCalendarSyncFailure(shift: Shift, failedAt: string) {
        const calendarName = this.settings.calendarName.trim();
        const stateKey = buildCalendarSyncStateKey(shift.id, calendarName);
        const previous = getCalendarSyncRecord(
            this.shiftData.calendarSyncState,
            shift.id,
            calendarName
        );
        this.shiftData.calendarSyncState[stateKey] = {
            fingerprint: previous?.fingerprint || buildCalendarSyncFingerprint(shift, calendarName, this.settings.eventTitlePrefix),
            syncedAt: previous?.syncedAt || failedAt,
            status: 'failed',
            failedAt,
            calendarName,
            source: previous?.source || (parseRecurringInstanceId(shift.id) ? 'recurring' : 'manual'),
            shift: previous?.shift ? { ...previous.shift } : {
                id: shift.id,
                date: shift.date,
                startTime: shift.startTime,
                endTime: shift.endTime,
                storeName: shift.storeName
            }
        };

        const legacyRecord = this.shiftData.calendarSyncState[shift.id];
        if (
            stateKey !== shift.id &&
            (!legacyRecord?.calendarName || legacyRecord.calendarName.trim() === calendarName)
        ) {
            delete this.shiftData.calendarSyncState[shift.id];
        }

        const manualShift = this.shiftData.shifts.find(candidate => candidate.id === shift.id);
        if (manualShift) manualShift.isSynced = false;
    }

    /**
     * Events left in Calendar because the user wrote notes in them. The record stays, so a later sync removes the event
     * once the notes are gone, and the user is told once.
     */
    private recordKeptEvents(shifts: Shift[]) {
        const calendarName = this.settings.calendarName.trim();
        const news = shifts.filter(shift => {
            const previous = getCalendarSyncRecord(this.shiftData.calendarSyncState, shift.id, calendarName);
            const { id, date, startTime, endTime, storeName } = shift;
            invalidateCalendarSyncRecord(this.shiftData.calendarSyncState, id, calendarName);
            this.shiftData.calendarSyncState[buildCalendarSyncStateKey(id, calendarName)] = {
                fingerprint: previous?.fingerprint ?? buildCalendarSyncFingerprint(shift, calendarName, this.settings.eventTitlePrefix),
                syncedAt: previous?.syncedAt ?? new Date().toISOString(),
                status: 'kept',
                calendarName,
                source: previous?.source ?? (parseRecurringInstanceId(id) ? 'recurring' : 'manual'),
                shift: previous?.shift ?? { id, date, startTime, endTime, storeName }
            };
            return previous?.status !== 'kept';
        });
        if (news.length === 0) return;
        const list = news.map(shift => `${shift.date} ${shift.startTime}–${shift.endTime} ${shift.storeName}`).join('\n');
        new Notice(tr(
            `Not deleted from Calendar, because you wrote notes in the event. Delete it there yourself if you no longer need it:\n${list}`,
            `日历里的这些事件写有你的备注，所以没有删。不需要的话，请自己在日历里删掉：\n${list}`
        ), 0);
    }

    isShiftCalendarSynced(shift: Shift): boolean {
        const record = getCalendarSyncRecord(
            this.shiftData.calendarSyncState,
            shift.id,
            this.settings.calendarName
        );
        return record?.status !== 'failed' &&
            record?.fingerprint === buildCalendarSyncFingerprint(shift, this.settings.calendarName, this.settings.eventTitlePrefix);
    }

    hasShiftCalendarRecord(shiftId: string): boolean {
        return Boolean(getCalendarSyncRecord(
            this.shiftData.calendarSyncState,
            shiftId,
            this.settings.calendarName
        ));
    }

    ensureScheduleMutationAllowed(): boolean {
        if (!this.calendarSyncInProgress) return true;
        new Notice(tr('Please wait for Calendar sync to finish before changing the schedule or target calendar.', '请等日历同步完成后再改排班或目标日历。'));
        return false;
    }

    isCalendarSyncRunning(): boolean {
        return this.calendarSyncInProgress;
    }

    private formatCalendarSyncSummary(summary: CalendarSyncSummary): string {
        return [
            tr(`Calendar sync (${summary.total})`, `日历同步（${summary.total}）`),
            tr(`created ${summary.created}`, `新建 ${summary.created}`),
            tr(`updated ${summary.updated}`, `更新 ${summary.updated}`),
            tr(`deleted ${summary.deleted}`, `删除 ${summary.deleted}`),
            tr(`skipped ${summary.skipped}`, `跳过 ${summary.skipped}`),
            tr(`failed ${summary.failed}`, `失败 ${summary.failed}`)
        ].join(' · ');
    }

    /** Shifts go to macOS Calendar as they are saved only on a Mac and with the setting on. */
    calendarSyncOn(): boolean {
        return Platform.isMacOS && this.settings.syncToCalendar === true;
    }

    async syncShiftToCalendar(shift: Shift): Promise<CalendarSyncAction> {
        if (this.calendarSyncInProgress) {
            throw new Error('Calendar sync is already running.');
        }
        const heldBack = this.calendarHeld();
        if (heldBack) throw new Error(heldBack);
        this.calendarSyncInProgress = true;
        const service = new MacCalendarSync(this.settings.calendarName, this.settings.eventTitlePrefix);
        try {
            const action = await service.syncShift(shift);
            const syncedAt = new Date().toISOString();
            this.recordCalendarSyncSuccess(shift, syncedAt);
            this.shiftData.lastSyncTime = syncedAt;
            this.shiftData.lastSyncAttemptTime = syncedAt;
            await this.saveDataStore();
            return action;
        } catch (error) {
            const failedAt = new Date().toISOString();
            this.recordCalendarSyncFailure(shift, failedAt);
            this.shiftData.lastSyncAttemptTime = failedAt;
            await this.saveDataStore();
            throw error;
        } finally {
            this.calendarSyncInProgress = false;
        }
    }

    async deleteShiftFromCalendar(shift: Shift): Promise<void> {
        if (this.calendarSyncInProgress) {
            throw new Error('Calendar sync is already running.');
        }
        const heldBack = this.calendarHeld();
        if (heldBack) throw new Error(heldBack);
        this.calendarSyncInProgress = true;
        try {
            const service = new MacCalendarSync(this.settings.calendarName, this.settings.eventTitlePrefix);
            if (await service.deleteShift(shift) === 'kept') this.recordKeptEvents([shift]);
            else invalidateCalendarSyncRecord(
                this.shiftData.calendarSyncState,
                shift.id,
                this.settings.calendarName
            );
            const syncedAt = new Date().toISOString();
            this.shiftData.lastSyncTime = syncedAt;
            this.shiftData.lastSyncAttemptTime = syncedAt;
            await this.saveDataStore();
        } finally {
            this.calendarSyncInProgress = false;
        }
    }

    /**
     * After a weekly rule changed or was deleted: when its shifts are already in Calendar and shifts go there as they
     * are saved, bring Calendar in line, so the old events do not stay. Otherwise the next sync does it, and this returns false.
     */
    async syncChangedRule(ruleId: string): Promise<boolean> {
        const calendarName = this.settings.calendarName.trim();
        const inCalendar = Object.values(this.shiftData.calendarSyncState).some(record =>
            record.source === 'recurring' && !!record.shift && (record.calendarName || '').trim() === calendarName &&
            parseRecurringInstanceId(record.shift.id)?.ruleId === ruleId);
        if (!this.calendarSyncOn() || !inCalendar) return false;
        await this.smartSyncCalendar();
        return true;
    }

    async smartSyncCalendar(): Promise<CalendarSyncSummary> {
        return this.syncCalendar({ mode: 'smart' });
    }

    async syncCalendarRange(startDate: string, endDate: string, label?: string): Promise<CalendarSyncSummary> {
        return this.syncCalendar({ mode: 'range', startDate, endDate, label });
    }

    /** Backward-compatible command target: this now means force reconciliation. */
    async syncAllShifts(): Promise<CalendarSyncSummary> {
        return this.syncCalendar({ mode: 'full' });
    }

    async syncCalendar(options: CalendarSyncOptions): Promise<CalendarSyncSummary> {
        if (this.calendarSyncInProgress) {
            new Notice(tr('Calendar sync is already running.', '日历正在同步。'));
            return { created: 0, updated: 0, deleted: 0, skipped: 0, failed: 0, total: 0 };
        }
        const heldBack = this.calendarHeld();
        if (heldBack) {
            new Notice(heldBack);
            return { created: 0, updated: 0, deleted: 0, skipped: 0, failed: 0, total: 0 };
        }
        this.calendarSyncInProgress = true;

        const defaultStart = moment().startOf('month').format('YYYY-MM-DD');
        const defaultEnd = moment().add(3, 'months').endOf('month').format('YYYY-MM-DD');
        const startDate = options.startDate || defaultStart;
        const endDate = options.endDate || defaultEnd;
        const includeAllManualShifts = options.mode !== 'range';
        const force = options.mode === 'full';
        const modeLabel = options.mode === 'smart'
            ? tr('Smart sync', '智能同步')
            : options.mode === 'full'
                ? tr('Force full sync', '全部重写')
                : `${tr('Range sync', '同步本期')}${options.label ? ` (${options.label})` : ''}`;

        new Notice(tr(`${modeLabel}: preparing Calendar changes...`, `${modeLabel}：正在准备日历改动……`));

        try {
            const shifts = collectCalendarSyncShifts(
                this.shiftData,
                startDate,
                endDate,
                includeAllManualShifts,
                (date, rule) => this.createRecurringShiftForSync(date, rule)
            );
            const plan = planCalendarSync(
                shifts,
                this.shiftData.calendarSyncState,
                this.settings.calendarName,
                force,
                this.settings.eventTitlePrefix
            );
            for (const item of plan.skipped) {
                const previous = getCalendarSyncRecord(
                    this.shiftData.calendarSyncState,
                    item.shift.id,
                    this.settings.calendarName
                );
                if (previous) {
                    this.recordCalendarSyncSuccess(item.shift, previous.syncedAt);
                }
            }
            const orphans = findCalendarSyncOrphans(
                shifts,
                this.shiftData.calendarSyncState,
                this.settings.calendarName,
                startDate,
                endDate,
                includeAllManualShifts,
                this.shiftData.recurringShifts
            );
            const summary: CalendarSyncSummary = {
                created: 0,
                updated: 0,
                deleted: 0,
                skipped: plan.skipped.length,
                failed: 0,
                total: shifts.length + orphans.length
            };
            const service = new MacCalendarSync(this.settings.calendarName, this.settings.eventTitlePrefix);
            const syncedAt = new Date().toISOString();

            for (const item of plan.toSync) {
                try {
                    const action = await service.syncShift(item.shift);
                    summary[action] += 1;
                    this.recordCalendarSyncSuccess(item.shift, syncedAt);
                } catch (error) {
                    summary.failed += 1;
                    this.recordCalendarSyncFailure(item.shift, syncedAt);
                    console.error(`Calendar sync failed for ${item.shift.id}.`, error);
                }
            }

            // After the writes: a changed day of a weekly shift has taken over its old event by now.
            const kept: Shift[] = [];
            for (const orphan of orphans) {
                try {
                    const action = await service.deleteShift(orphan.shift);
                    if (action === 'deleted') summary.deleted += 1;
                    else summary.skipped += 1;
                    if (action === 'kept') {
                        kept.push(orphan.shift);
                        continue;
                    }
                    invalidateCalendarSyncRecord(
                        this.shiftData.calendarSyncState,
                        orphan.shift.id,
                        this.settings.calendarName
                    );
                } catch (error) {
                    summary.failed += 1;
                    console.error(`Calendar delete failed for ${orphan.shift.id}.`, error);
                }
            }
            this.recordKeptEvents(kept);

            this.shiftData.lastSyncAttemptTime = syncedAt;
            if (summary.failed === 0) {
                this.shiftData.lastSyncTime = syncedAt;
            }
            await this.saveDataStore();
            new Notice(this.formatCalendarSyncSummary(summary));
            return summary;
        } catch (error) {
            const message = errorMessage(error);
            new Notice(tr(`Calendar sync failed: ${message}`, `日历同步失败：${message}`));
            return {
                created: 0,
                updated: 0,
                deleted: 0,
                skipped: 0,
                failed: 1,
                total: 0
            };
        } finally {
            this.calendarSyncInProgress = false;
        }
    }
}
