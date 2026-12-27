import { ItemView, WorkspaceLeaf, Notice, Menu, requestUrl, Modal, App, Platform, setIcon } from 'obsidian';
import { moment, Moment } from './time';
import { isZh, tr } from './i18n';
import JapanWorkSecretaryPlugin, { errorMessage } from './main';
import { HoursTracker, parseVacationPeriods, workedHours } from './hoursTracker';
import { isOverlongVacationNight, splitByDay } from './declaration';
import { WageCalculator, WageResult } from './wageCalculator';
import { HolidayUtility } from './holidayUtility';
import { ShiftPattern, formatHM, formatHMWords, recentPatterns, shortTime, splitEarned } from './overview';
import { ExchangeRateSnapshot, RecurringShift, Shift, ShiftTemplatePattern, buildRecurringInstanceId, getStoreColorClass, getStoreShortName, getStoreWageBand, knowsStore, normalizeStoreConfigs, parseRecurringInstanceId, shiftFormProblem, shiftForFields, timeForField, timesFromFields } from './data';
import { PolicyExplanationModal } from './policyModal';
import { appendMixedWeekNote, breakUnconfirmedText, vacationNightWarning } from './ruleNotes';
import { commutingAlreadyPaid, expandShiftsInRange, overlappingShifts, shiftsAround } from './shiftRange';
import { overlapText } from './reviewModal';


export const DASHBOARD_VIEW_TYPE = 'japan-work-dashboard-view';

interface RmbExchangeRateDisplay {
    rate: number;
    title: string;
}

export class DashboardView extends ItemView {
	plugin: JapanWorkSecretaryPlugin;
    viewMode: 'month' | 'week' = 'month';
    currentViewDate: Moment = moment();
    selectedDate: Moment = moment();
    editingRecurringId: string | null = null;
    
    // Weekly Pattern State
    weeklyPattern: { active: boolean, start: string, end: string }[] = Array(7).fill(0).map(() => ({ active: false, start: '17:00', end: '22:00' }));
    batchStartDate: string = '';
    batchEndDate: string = '';
    templateName: string = 'Regular weekly pattern';
    weeklyPatternStoreName: string = '';
    
    private isPayrollView: boolean = false; // Toggle between Natural Month and 21st-20th cycle
    exchangeRate: number = 0.0432; // Default fallback
    private annualWage: number = 0;
    lastExchangeUpdate: number = 0;
    private pendingExchangeRateDates: Set<string> = new Set();
    private activeDashboardTab: 'calendar' | 'management' = 'calendar';


	constructor(leaf: WorkspaceLeaf, plugin: JapanWorkSecretaryPlugin) {
		super(leaf);
		this.plugin = plugin;
	}

	getViewType() {
		return DASHBOARD_VIEW_TYPE;
	}

	getDisplayText() {
		return tr('Work dashboard', '打工面板');
	}

	async onOpen() {
		this.render();
        await this.fetchExchangeRate();
	}

    async fetchExchangeRate() {
        // Only update once every hour
        if (Date.now() - this.lastExchangeUpdate < 3600000) return;

        try {
            const liveSnapshot = await this.fetchLiveExchangeRateSnapshot();
            if (liveSnapshot) {
                this.exchangeRate = liveSnapshot.rate;
                this.lastExchangeUpdate = Date.now();
                this.render(); // Re-render with new rate
            }
        } catch (e) {
            console.error("Failed to fetch exchange rate", e);
        }
    }

    private async fetchLiveExchangeRateSnapshot(): Promise<ExchangeRateSnapshot | null> {
        try {
            const frankfurterSnapshot = await this.fetchFrankfurterExchangeRate();
            if (frankfurterSnapshot) return frankfurterSnapshot;
        } catch (error) {
            console.warn('Failed to fetch live rate from Frankfurter; falling back to ExchangeRate-API.', error);
        }

        const response = await requestUrl({
            url: 'https://api.exchangerate-api.com/v4/latest/JPY'
        });
        const rate = Number((response.json as { rates?: { CNY?: unknown } } | null)?.rates?.CNY);
        if (!Number.isFinite(rate) || rate <= 0) return null;

        return {
            date: moment().format('YYYY-MM-DD'),
            rate,
            provider: 'ExchangeRate-API',
            providerDate: moment().format('YYYY-MM-DD'),
            fetchedAt: new Date().toISOString()
        };
    }

    private async fetchFrankfurterExchangeRate(date?: string): Promise<ExchangeRateSnapshot | null> {
        const query = date ? `?date=${date}` : '';
        const response = await requestUrl({
            url: `https://api.frankfurter.dev/v2/rate/JPY/CNY${query}`
        });
        const body = response.json as { rate?: unknown; date?: unknown } | null;
        const rate = Number(body?.rate);
        if (!Number.isFinite(rate) || rate <= 0) return null;

        return {
            date: date || moment().format('YYYY-MM-DD'),
            rate,
            provider: 'Frankfurter',
            providerDate: typeof body?.date === 'string' ? body.date : date,
            fetchedAt: new Date().toISOString()
        };
    }

    private getPayrollPayDate(periodEnd: Moment): Moment {
        return periodEnd.clone().add(1, 'month').date(5).startOf('day');
    }

    private getRmbExchangeRateForPeriod(periodEnd: Moment): RmbExchangeRateDisplay {
        const payDate = this.getPayrollPayDate(periodEnd);
        const payDateKey = payDate.format('YYYY-MM-DD');
        const today = moment().startOf('day');

        if (payDate.isAfter(today)) {
            return {
                rate: this.exchangeRate,
                title: `Live estimate until payday ${payDateKey}: 1 JPY = ${this.exchangeRate} CNY`
            };
        }

        const cached = this.plugin.shiftData.exchangeRates?.[payDateKey];
        if (cached && Number.isFinite(Number(cached.rate)) && Number(cached.rate) > 0) {
            const providerDate = cached.providerDate && cached.providerDate !== payDateKey
                ? `, provider date ${cached.providerDate}`
                : '';
            return {
                rate: Number(cached.rate),
                title: `Fixed payday rate ${payDateKey}${providerDate}: 1 JPY = ${cached.rate} CNY (${cached.provider})`
            };
        }

        this.ensurePaydayExchangeRate(payDateKey);
        return {
            rate: this.exchangeRate,
            title: `Temporary live rate while fetching payday rate ${payDateKey}: 1 JPY = ${this.exchangeRate} CNY`
        };
    }

    private ensurePaydayExchangeRate(payDateKey: string) {
        if (this.pendingExchangeRateDates.has(payDateKey)) return;
        this.pendingExchangeRateDates.add(payDateKey);

        this.fetchFrankfurterExchangeRate(payDateKey)
            .then(async snapshot => {
                if (!snapshot) return;
                this.plugin.shiftData.exchangeRates = this.plugin.shiftData.exchangeRates || {};
                this.plugin.shiftData.exchangeRates[payDateKey] = snapshot;
                await this.plugin.saveFetched();
                this.render();
            })
            .catch(error => {
                console.error(`Failed to fetch exchange rate for payday ${payDateKey}`, error);
            })
            .finally(() => {
                this.pendingExchangeRateDates.delete(payDateKey);
            });
    }

    private getStoreOptions() {
        return normalizeStoreConfigs(this.plugin.settings.storeConfigs);
    }

    private populateStoreSelect(selectEl: HTMLSelectElement, selectedStore?: string) {
        const names = this.getStoreOptions().map(store => store.name);
        // A store no longer in settings (or saved under an alias) stays selected instead of falling back to the first one.
        (!selectedStore || names.includes(selectedStore) ? names : [selectedStore, ...names]).forEach(name => {
            const opt = selectEl.createEl('option', { text: name });
            opt.value = name;
            if (name === selectedStore) opt.selected = true;
        });
    }

    private getPeriodForDate(date: Moment): { start: Moment, end: Moment, label: string } {
        if (this.isPayrollView) {
            const cutoffDay = this.plugin.settings.payrollStartDay || 21;
            const pStart = date.date() >= cutoffDay
                ? date.clone().date(cutoffDay)
                : date.clone().subtract(1, 'month').date(cutoffDay);
            const pEnd = pStart.clone().add(1, 'month').date(cutoffDay - 1);
            return {
                start: pStart,
                end: pEnd,
                label: `${pStart.format('MM/DD')} - ${pEnd.format('MM/DD')}`
            };
        }

        return {
            start: date.clone().startOf('month'),
            end: date.clone().endOf('month'),
            label: date.format('MMMM YYYY')
        };
    }

    private getVisibleSyncPeriod(): { start: Moment, end: Moment, label: string } {
        if (this.viewMode === 'week') {
            const start = this.currentViewDate.clone().startOf('isoWeek');
            const end = this.currentViewDate.clone().endOf('isoWeek');
            return {
                start,
                end,
                label: `${start.format('MM/DD')} - ${end.format('MM/DD')}`
            };
        }

        return this.getPeriodForDate(this.currentViewDate);
    }

    private getPreviousPeriod(start: Moment, end: Moment): { start: Moment, end: Moment } {
        if (this.isPayrollView) {
            // The pay month before, worked out from its own last day, so a month of 31 days is not cut to 28.
            const before = this.getPeriodForDate(start.clone().subtract(1, 'day'));
            return { start: before.start, end: before.end };
        }

        return {
            start: start.clone().subtract(1, 'month').startOf('month'),
            end: start.clone().subtract(1, 'month').endOf('month')
        };
    }

    private getWorkMonthPeriod(date: Moment): { start: Moment, end: Moment, label: string } {
        const cutoffDay = this.plugin.settings.payrollStartDay || 21;
        const start = date.date() >= cutoffDay
            ? date.clone().date(cutoffDay)
            : date.clone().subtract(1, 'month').date(cutoffDay);
        const end = start.clone().add(1, 'month').date(cutoffDay - 1);
        return {
            start,
            end,
            label: `${start.format('MM/DD')} - ${end.format('MM/DD')}`
        };
    }

    private getNextWorkMonthPeriod(date: Moment): { start: Moment, end: Moment, label: string } {
        const current = this.getWorkMonthPeriod(date);
        // The next pay month from the day after this one ends, so its own month length decides where it ends.
        const next = this.getWorkMonthPeriod(current.end.clone().add(1, 'day'));
        const start = next.start;
        const end = next.end;
        return {
            start,
            end,
            label: `${start.format('MM/DD')} - ${end.format('MM/DD')}`
        };
    }

    /** Whether every ticked day of the weekly pattern has both times; asks for them when not. */
    private patternTimesFilled(patterns: ShiftTemplatePattern[]): boolean {
        if (patterns.every(pattern => pattern.startTime && pattern.endTime)) return true;
        new Notice(tr('Fill in the start and end time.', '填上开始和结束时间。'));
        return false;
    }

    private getActiveTemplatePatterns(storeName: string): ShiftTemplatePattern[] {
        return this.weeklyPattern
            .map((pattern, dayOfWeek) => ({
                dayOfWeek,
                startTime: pattern.start,
                endTime: pattern.end,
                storeName
            }))
            .filter((pattern, dayOfWeek) => this.weeklyPattern[dayOfWeek].active);
    }

    private async createRecurringRulesFromPatterns(patterns: ShiftTemplatePattern[], startDate?: string, endDate?: string): Promise<number> {
        if (!this.plugin.ensureScheduleMutationAllowed()) return -1;
        let added = 0;

        for (const pattern of patterns) {
            const duplicate = this.plugin.shiftData.recurringShifts.some(rs =>
                rs.dayOfWeek === pattern.dayOfWeek &&
                rs.startTime === pattern.startTime &&
                rs.endTime === pattern.endTime &&
                rs.storeName === pattern.storeName &&
                this.recurringRangesOverlap(rs.startDate, rs.endDate, startDate, endDate)
            );

            if (duplicate) continue;

            this.plugin.shiftData.recurringShifts.push({
                id: crypto.randomUUID(),
                dayOfWeek: pattern.dayOfWeek,
                startTime: pattern.startTime,
                endTime: pattern.endTime,
                storeName: pattern.storeName,
                startDate: startDate || undefined,
                endDate: endDate || undefined
            });
            added++;
        }

        if (added > 0) {
            await this.plugin.saveDataStore();
        }

        return added;
    }

    private recurringRangesOverlap(existingStart?: string, existingEnd?: string, newStart?: string, newEnd?: string): boolean {
        const minDate = '0000-01-01';
        const maxDate = '9999-12-31';
        const aStart = existingStart || minDate;
        const aEnd = existingEnd || maxDate;
        const bStart = newStart || minDate;
        const bEnd = newEnd || maxDate;
        return aStart <= bEnd && bStart <= aEnd;
    }

    private async applyTemplateToWorkMonth(patterns: ShiftTemplatePattern[], period: { start: Moment, end: Moment }): Promise<number> {
        const start = period.start.format('YYYY-MM-DD');
        const end = period.end.format('YYYY-MM-DD');
        return this.createRecurringRulesFromPatterns(patterns, start, end);
    }

    private async saveTemplateFromRange(start: Moment, end: Moment, name: string): Promise<number> {
        const shifts = this.getShiftsInRange(start, end);
        const patternMap = new Map<string, ShiftTemplatePattern>();

        shifts.forEach(shift => {
            const dayOfWeek = moment(shift.date).day();
            const pattern = {
                dayOfWeek,
                startTime: shift.startTime,
                endTime: shift.endTime,
                storeName: shift.storeName
            };
            patternMap.set(`${dayOfWeek}|${pattern.startTime}|${pattern.endTime}|${pattern.storeName}`, pattern);
        });

        const patterns = Array.from(patternMap.values())
            .sort((a, b) => `${a.dayOfWeek}${a.startTime}`.localeCompare(`${b.dayOfWeek}${b.startTime}`));
        if (patterns.length === 0) return 0;

        this.plugin.shiftData.shiftTemplates = this.plugin.shiftData.shiftTemplates || [];
        const now = moment().toISOString();
        const existing = this.plugin.shiftData.shiftTemplates.find(t => t.name === name);
        if (existing) {
            existing.patterns = patterns;
            existing.updatedAt = now;
        } else {
            this.plugin.shiftData.shiftTemplates.push({
                id: crypto.randomUUID(),
                name,
                patterns,
                createdAt: now,
                updatedAt: now
            });
        }

        await this.plugin.saveDataStore();
        return patterns.length;
    }

    private loadTemplateIntoEditor(patterns: ShiftTemplatePattern[]) {
        this.weeklyPattern = Array(7).fill(0).map(() => ({ active: false, start: '17:00', end: '22:00' }));
        patterns.forEach(pattern => {
            if (pattern.dayOfWeek < 0 || pattern.dayOfWeek > 6) return;
            this.weeklyPattern[pattern.dayOfWeek] = {
                active: true,
                start: pattern.startTime,
                end: pattern.endTime
            };
        });
        this.weeklyPatternStoreName = patterns[0]?.storeName || this.weeklyPatternStoreName;
    }

    /**
     * Helper to get all shifts (one-off + recurring expanded) for a specific range
     */
    getShiftsInRange(start: Moment, end: Moment) {
        return expandShiftsInRange(this.plugin.shiftData, this.plugin.settings, start, end)
            .map(shift => ({
                ...shift,
                isSynced: this.plugin.isShiftCalendarSynced(shift)
            }));
    }

	render() {
		this.contentEl.empty();
		this.contentEl.addClass('jws-view-content');
		const rootEl = this.contentEl.createDiv({ cls: 'japan-work-dashboard ap ap-view' });
		rootEl.toggleClass('ap-signed', this.plugin.settings.serifNumbers);

        const activePeriod = this.getPeriodForDate(this.currentViewDate);
        const calcStart = activePeriod.start;
        const calcEnd = activePeriod.end;
        const monthlyWage = this.getMonthlyWage(calcStart, calcEnd);

        // --- Header: what am I looking at, then the controls ---
        const head = rootEl.createDiv({ cls: 'ap-head ap-bar-glass jws-head' });
        const headMain = head.createDiv({ cls: 'ap-head-main' });
        headMain.createDiv({ cls: 'ap-eyebrow', text: 'Japan Work Secretary' });
        headMain.createEl('h2', {
            cls: 'ap-title',
            text: this.viewMode === 'month'
                ? this.currentViewDate.format(tr('MMMM YYYY', 'YYYY年M月'))
                : tr(`Week of ${this.currentViewDate.clone().startOf('isoWeek').format('MMM D')}`, `${this.currentViewDate.clone().startOf('isoWeek').format('M月D日')}起的一周`)
        });
        headMain.createDiv({
            cls: 'ap-sub',
            text: this.isPayrollView ? tr(`Work month ${activePeriod.label}`, `工资月 ${activePeriod.label}`) : tr('Calendar month', '自然月')
        });

        const actions = head.createDiv({ cls: 'ap-head-actions' });
        const prevBtn = actions.createEl('button', { cls: 'clickable-icon', attr: { 'aria-label': tr('Previous', '上一页') } });
        setIcon(prevBtn, 'chevron-left');
        const todayBtn = actions.createEl('button', { text: tr('Today', '今天') });
        const nextBtn = actions.createEl('button', { cls: 'clickable-icon', attr: { 'aria-label': tr('Next', '下一页') } });
        setIcon(nextBtn, 'chevron-right');
        prevBtn.onClickEvent(() => {
            this.currentViewDate.subtract(1, this.viewMode === 'month' ? 'month' : 'week');
            this.render();
        });
        nextBtn.onClickEvent(() => {
            this.currentViewDate.add(1, this.viewMode === 'month' ? 'month' : 'week');
            this.render();
        });
        todayBtn.onClickEvent(() => {
            this.currentViewDate = moment();
            this.selectedDate = moment();
            this.render();
        });
        const shareBtn = actions.createEl('button', { cls: 'clickable-icon', attr: { 'aria-label': tr('Share or export', '分享或导出') } });
        setIcon(shareBtn, 'share');
        shareBtn.onClickEvent(() => {
            const period = this.getPeriodForDate(this.currentViewDate);
            new ShiftShareModal(
                this.app,
                period.start,
                period.end,
                (start, end) => this.getShiftsInRange(start, end),
                (start, end, count) => this.getPay(start, end, count),
                this.plugin
            ).open();
        });
        // Pay period and calendar sync are set once and rarely changed, so they live in this menu.
        const moreBtn = actions.createEl('button', { cls: 'clickable-icon', attr: { 'aria-label': tr('Pay period and calendar sync', '工资口径与日历同步') } });
        setIcon(moreBtn, 'more-horizontal');
        moreBtn.onClickEvent(event => this.openMoreMenu(event));
        const addBtn = actions.createEl('button', { text: tr('Add shift', '记一班'), cls: 'mod-cta' });
        addBtn.onClickEvent(() => {
            new QuickAddShiftModal(this.app, this.selectedDate.format('YYYY-MM-DD'), this.plugin, () => this.render(), (a, b) => this.getShiftsInRange(a, b)).open();
        });

        const toolbar = rootEl.createDiv({ cls: 'jws-toolbar' });
        this.segmented(toolbar, [
            { label: tr('Overview', '总览'), active: this.activeDashboardTab === 'calendar', onClick: () => { this.activeDashboardTab = 'calendar'; } },
            { label: tr('Manage', '管理'), active: this.activeDashboardTab === 'management', onClick: () => { this.activeDashboardTab = 'management'; } }
        ]);
        if (this.plugin.isCalendarSyncRunning()) toolbar.createSpan({ cls: 'ap-pill is-accent', text: tr('Syncing calendar…', '日历同步中…') });

        const contentWrapper = rootEl.createDiv({ cls: 'jws-body' });
        this.renderStartOrSamples(contentWrapper);

        if (this.activeDashboardTab === 'calendar') {
            const currentShifts = this.getShiftsInRange(calcStart, calcEnd);
            const monthTotalHours = Math.round(currentShifts.reduce((sum, s) => sum + (s.calculatedHours || 0), 0) * 10) / 10;

            const stats = contentWrapper.createDiv({ cls: 'jws-stats' });
            const timeCard = this.plugin.settings.overviewLook === 'timecard';
            const timeCardPeak = timeCard ? this.renderTimeCard(stats, monthlyWage, currentShifts) : undefined;

            // Hours and pay for the period, side by side in one card.
            if (!timeCard) {
                const summary = stats.createDiv({ cls: 'ap-card jws-summary' });
                summary.createDiv({ cls: 'ap-label', text: this.isPayrollView ? tr('This work month', '本工资月') : tr('This month', '本月') });
                const figures = summary.createDiv({ cls: 'ap-stats jws-summary-stats' });
                const hoursStat = figures.createDiv({ cls: 'ap-stat' });
                hoursStat.createDiv({ cls: 'ap-stat-label', text: tr('Hours', '工时') });
                const hoursValue = hoursStat.createDiv();
                hoursValue.createSpan({ cls: 'ap-stat-value ap-sig-num', text: String(monthTotalHours) });
                hoursValue.createSpan({ cls: 'ap-stat-unit', text: 'h' });
                hoursStat.createDiv({ cls: 'ap-cap', text: tr(`${currentShifts.length} shift${currentShifts.length === 1 ? '' : 's'}`, `${currentShifts.length} 个班次`) });
                const wageStat = figures.createDiv({ cls: 'ap-stat' });
                wageStat.createDiv({ cls: 'ap-stat-label', text: tr('Estimated wage', '预计工资') });
                wageStat.createDiv({ cls: 'ap-stat-value ap-sig-num', text: `¥${monthlyWage.toLocaleString()}` });
                const rmbRate = this.getRmbExchangeRateForPeriod(calcEnd);
                wageStat.createDiv({
                    cls: 'ap-cap',
                    text: `≈ ¥${Math.floor(monthlyWage * rmbRate.rate).toLocaleString()} RMB`,
                    attr: { title: rmbRate.title }
                });
            }

            const peak = timeCardPeak ?? this.renderPeakCard(stats);
            this.renderIncomeAnalyticsCard(stats, calcStart, calcEnd, activePeriod.label, monthlyWage, currentShifts);

            const calendarSection = contentWrapper.createDiv({ cls: 'jws-calendar-section' });
            const calendarHead = calendarSection.createDiv({ cls: 'jws-cal-head' });
            calendarHead.createDiv({ cls: 'ap-label', text: tr('Shifts', '排班') });
            this.segmented(calendarHead, [
                { label: tr('Month', '月'), active: this.viewMode === 'month', onClick: () => { this.viewMode = 'month'; } },
                { label: tr('Week', '周'), active: this.viewMode === 'week', onClick: () => { this.viewMode = 'week'; } }
            ]);
            if (this.viewMode === 'month') {
                this.renderCalendar(calendarSection, peak);
            } else {
                this.renderWeekView(calendarSection);
            }

            const chartCard = contentWrapper.createDiv({ cls: 'ap-card jws-week-chart' });
            this.renderWeeklyChart(chartCard);
        } else {
            const summaryGrid = contentWrapper.createDiv({ cls: 'jws-grid' });
            const yearStart = this.currentViewDate.clone().startOf('year');
            const yearEnd = this.currentViewDate.clone().endOf('year');
            this.annualWage = this.getAnnualWage(yearStart, yearEnd);
            this.renderTaxStrategyCard(summaryGrid, monthlyWage, this.annualWage);
            this.renderLegalStatusCard(summaryGrid);

            contentWrapper.createDiv({ cls: 'ap-label jws-section-label', text: tr('Shift management', '班次管理') });
            const mgmtGrid = contentWrapper.createDiv({ cls: 'jws-grid' });
            const formCard = mgmtGrid.createDiv({ cls: 'ap-card' });
            this.renderLeftManagementColumn(formCard);
            const recurCard = mgmtGrid.createDiv({ cls: 'ap-card' });
            recurCard.createDiv({ cls: 'ap-label', text: tr('Weekly pattern · batch add', '每周固定班 · 批量添加') });
            this.renderRightManagementColumn(recurCard);
        }
	}

    /** Pay period (calendar month or payroll cycle) and the three calendar sync modes. */
    private openMoreMenu(event: MouseEvent) {
        const menu = new Menu();
        const startDay = this.plugin.settings.payrollStartDay || 21;
        menu.addItem(item => item.setTitle(tr('Count by calendar month', '按自然月统计')).setChecked(!this.isPayrollView)
            .onClick(() => { this.isPayrollView = false; this.render(); }));
        menu.addItem(item => item.setTitle(tr(`Count by work month (from day ${startDay})`, `按工资月统计（每月 ${startDay} 日起）`)).setChecked(this.isPayrollView)
            .onClick(() => { this.isPayrollView = true; this.render(); }));
        menu.addSeparator();
        const runSync = (action: () => Promise<unknown>) => {
            if (this.plugin.isCalendarSyncRunning()) {
                new Notice(tr('Calendar sync is already running.', '日历正在同步。'));
                return;
            }
            const done = action();
            this.render();
            void done.finally(() => this.render());
        };
        const busy = this.plugin.isCalendarSyncRunning();
        menu.addItem(item => item.setTitle(tr('Sync new and changed shifts', '同步新增和改动的班次')).setIcon('refresh-cw').setDisabled(busy)
            .onClick(() => runSync(() => this.plugin.smartSyncCalendar())));
        menu.addItem(item => item.setTitle(tr('Sync the period shown', '同步当前显示的这段')).setIcon('calendar-range').setDisabled(busy)
            .onClick(() => runSync(() => {
                const period = this.getVisibleSyncPeriod();
                return this.plugin.syncCalendarRange(period.start.format('YYYY-MM-DD'), period.end.format('YYYY-MM-DD'), period.label);
            })));
        menu.addItem(item => item.setTitle(tr('Rewrite all shifts in the calendar', '在日历里重写全部班次')).setIcon('calendar-sync').setDisabled(busy)
            .onClick(() => runSync(() => this.plugin.syncAllShifts())));
        menu.showAtMouseEvent(event);
    }

    private segmented(parent: HTMLElement, options: { label: string, active: boolean, title?: string, onClick: () => void }[]) {
        const seg = parent.createDiv({ cls: 'ap-seg' });
        options.forEach(option => {
            const button = seg.createEl('button', {
                text: option.label,
                cls: option.active ? 'is-active' : '',
                attr: { 'aria-pressed': String(option.active), ...(option.title ? { title: option.title } : {}) }
            });
            button.onClickEvent(() => {
                option.onClick();
                this.render();
            });
        });
    }

    /**
     * The 28-hour rule is about any rolling 7 days, so the card shows the busiest window
     * around the selected date, how full it is, and the hours of each day in it.
     */
    /** An empty dashboard offers a sample week; while samples are shown, a way to remove them. */
    private renderStartOrSamples(parent: HTMLElement) {
        const shifts = this.plugin.shiftData.shifts;
        const samples = shifts.filter(shift => shift.isSample).length;
        if (samples > 0) {
            const box = parent.createDiv({ cls: 'ap-notice jws-sample-banner' });
            box.createSpan({ cls: 'ap-grow', text: tr(`${samples} sample shifts at "Sample store" this week. They are never synced or exported.`, `本周有 ${samples} 个“示例店”的示例班次，不会同步到日历，也不会导出。`) });
            box.createEl('button', { text: tr('Remove samples', '删除示例') }).onclick = () => void this.plugin.removeSamples();
            return;
        }
        if (shifts.length > 0 || this.plugin.shiftData.recurringShifts.length > 0) return;
        const card = parent.createDiv({ cls: 'ap-card jws-start' });
        card.createEl('h3', { cls: 'ap-title', text: tr('No shifts yet', '还没有班次') });
        card.createDiv({ cls: 'ap-sub', text: tr('Load a made-up week to see hours, estimated pay and the 28-hour check. Remove it in one click. To add your own, use "Add shift" above.', '先载入一周示例，看看工时、预计工资和 28 小时检查。一键就能删。记自己的班次点上方“记一班”。') });
        card.createEl('button', { text: tr('Load a sample week', '载入示例一周'), cls: 'mod-cta' }).onclick = () => void this.plugin.loadSampleWeek();
    }

    /** Long-break, unconfirmed-break and over-8-hour notes under the 7-day figure, shared by both overview looks. */
    private appendPeakNotes(card: HTMLElement, result: ReturnType<HoursTracker['checkPeak7DayWindow']>, tracker: HoursTracker, selected: string, shiftsForCheck: Shift[], rawShifts: Shift[], nightsOver: Shift[]) {
        if (result.mixesVacation && result.totalHoursLast7Days > 0) {
            appendMixedWeekNote(card.createDiv({ cls: `ap-notice ${result.isOverLimit ? 'is-danger' : 'is-warn'} jws-card-note` }).createDiv());
        } else if (tracker.isVacationDay(selected) && !nightsOver.length) {
            card.createDiv({ cls: 'ap-notice is-good jws-card-note', text: tr('Long break: up to 8 h per day.', '长假期间：每天最多 8 小时。') });
        }
        for (const night of nightsOver) {
            card.createDiv({ cls: 'ap-notice is-danger jws-card-note', text: `${moment(night.date).format('M/D')} · ${vacationNightWarning(night.calculatedHours)}` });
        }
        const unconfirmed = this.unconfirmedBreaks(rawShifts, result.peakWindowStart, result.peakWindowEnd);
        if (unconfirmed.dates.length > 0) {
            const dates = unconfirmed.dates.map(date => moment(date).format('M/D')).join(isZh() ? '、' : ', ');
            card.createDiv({
                cls: 'ap-notice jws-card-note',
                text: tr(`Breaks not confirmed on ${dates}, so counted as scheduled. With breaks: ${unconfirmed.hoursWithBreaks} h. Right-click a shift to confirm.`, `${dates} 的休息未确认，按排班时长算；都扣休息是 ${unconfirmed.hoursWithBreaks} 小时。右键班次可确认。`)
            });
        }
        const vacationOver = tracker.findVacationDaysOverLimit(shiftsForCheck);
        if (vacationOver.length > 0) {
            card.createDiv({
                cls: 'ap-notice is-danger jws-card-note',
                text: tr(`Over 8 h on a long-break day: ${vacationOver.map(day => `${moment(day.date).format('M/D')} ${day.hours} h`).join(', ')}`, `长假日超过 8 小时：${vacationOver.map(day => `${moment(day.date).format('M/D')} ${day.hours} 小时`).join('、')}`)
            });
        }
    }

    /**
     * The time card look: how long the selected day can still take before any 7 days holding it pass 28 h,
     * each shift of the busiest such 7 days, and the period's pay split into worked and still ahead.
     */
    private renderTimeCard(parent: HTMLElement, periodWage: number, periodShifts: Shift[]): { start: string, end: string, hours: number, isOverLimit: boolean } {
        const tracker = new HoursTracker(parseVacationPeriods(this.plugin.settings.vacationPeriods || []));
        const selected = this.selectedDate.format('YYYY-MM-DD');
        // From the day before the earliest week, split at midnight: a night shift counts on each day it was worked.
        const rawShifts = this.getShiftsInRange(this.selectedDate.clone().subtract(7, 'days'), this.selectedDate.clone().add(6, 'days'));
        const shiftsForCheck = rawShifts.flatMap(splitByDay);
        const result = tracker.checkPeak7DayWindow(shiftsForCheck, selected);
        const over = result.isOverLimit;
        const nightsOver = rawShifts.filter(s => isOverlongVacationNight(s, tracker));
        const night = nightsOver.find(s => s.date === selected);
        const tone = over || night ? 'is-danger' : result.totalHoursLast7Days / 28 >= 0.85 ? 'is-warn' : '';

        const card = parent.createDiv({ cls: `ap-card jws-timecard ${tone}`.trim() });
        card.createDiv({ cls: 'jws-tc-slot', attr: { 'aria-hidden': 'true' } });
        const head = card.createDiv({ cls: 'jws-tc-head' });
        head.createSpan({ cls: 'jws-tc-title', text: tr('Time card', '工时卡') });
        head.createSpan({ cls: 'jws-tc-range ap-num', text: `${moment(result.peakWindowStart).format('M/D ddd')} – ${moment(result.peakWindowEnd).format('M/D ddd')}` });

        const main = card.createDiv({ cls: 'jws-tc-main' });
        const figure = main.createDiv({ cls: 'jws-tc-figure' });
        figure.createSpan({ cls: 'jws-tc-big ap-sig-num', text: formatHM(result.totalHoursLast7Days) });
        figure.createSpan({ cls: 'jws-tc-of', text: '/ 28 h' });
        const isToday = selected === moment().format('YYYY-MM-DD');
        const day = isToday ? tr('Today', '今天') : this.selectedDate.format('M/D');
        // A long-vacation day follows the 8-hour day, not the 28-hour week: the answer is what that day can still take.
        const vacationDay = tracker.isVacationDay(selected);
        // Night shifts count on the day each part was worked, as on the hours sheet.
        const dayHours = workedHours(shiftsForCheck.filter(s => s.date === selected));
        const dayOver = vacationDay && dayHours > 8;
        // A week that is not all vacation still has its 28 hours: the day can take the smaller of the two.
        // Over 28 h is the bigger problem and is what the card shows then.
        const dayLimited = vacationDay && !over && (dayHours > 8 || 8 - dayHours <= result.remainingHours);
        const left = dayLimited ? Math.abs(8 - dayHours) : over ? result.totalHoursLast7Days - 28 : result.remainingHours;
        if (night && !over) {
            const excess = formatHM(night.calculatedHours - HoursTracker.VACATION_DAILY_MAX);
            main.createDiv({ cls: 'jws-tc-stamp', text: dayOver
                ? tr(`Shift ${excess} over`, `单班超 ${excess}`, `この勤務：${excess}超過`)
                : tr(`Over ${excess}`, `超 ${excess}`, `${excess}超過`) });
            if (dayOver) card.createDiv({
                cls: 'jws-tc-answer',
                text: tr(
                    `${day} · Daily total ${formatHM(dayHours)} (${formatHM(left)} over 8 h)`,
                    `${day} 当天累计 ${formatHM(dayHours)}，超出 ${formatHM(left)}。`,
                    `${this.selectedDate.format('M/D')}の合計 ${formatHM(dayHours)}（${formatHM(left)}超過）`
                )
            });
        } else if (dayLimited) {
            main.createDiv({ cls: 'jws-tc-stamp', text: dayOver ? tr(`Over ${formatHM(left)}`, `超 ${formatHM(left)}`) : tr(`${formatHM(left)} left`, `还剩 ${formatHM(left)}`) });
            card.createDiv({
                cls: 'jws-tc-answer',
                text: dayOver
                    ? tr(`${day}: ${formatHMWords(left, false)} over 8 h (long vacation).`, `${day}：超出 8 小时 ${formatHMWords(left, true)}（长假）。`)
                    : tr(`${day} can still take ${formatHMWords(left, false)} (8 h a day in the long vacation).`, `${day}还能接 ${formatHMWords(left, true)}（长假每天 8 小时）。`)
            });
        } else main.createDiv({
            cls: 'jws-tc-stamp',
            text: over ? tr(`Over ${formatHM(left)}`, `超 ${formatHM(left)}`) : tr(`${formatHM(left)} left`, `还剩 ${formatHM(left)}`)
        });
        if (!dayLimited && (!night || over)) card.createDiv({
            cls: 'jws-tc-answer',
            text: over
                ? tr(`${day}: ${formatHMWords(left, false)} over 28 h in these 7 days.`, `${day}：这 7 天超出 ${formatHMWords(left, true)}。`)
                : tr(`${day} can still take ${formatHMWords(left, false)}.`, `${day}还能接 ${formatHMWords(left, true)}。`)
        });

        const rows = card.createDiv({ cls: 'jws-tc-rows' });
        const inWindow = rawShifts
            .filter(s => s.date >= result.peakWindowStart && s.date <= result.peakWindowEnd && !s.isPaidLeave)
            .sort((a, b) => (a.date + a.startTime).localeCompare(b.date + b.startTime));
        if (inWindow.length === 0) rows.createDiv({ cls: 'jws-tc-empty', text: tr('No shifts in these 7 days.', '这 7 天还没有班。') });
        for (const s of inWindow) {
            const row = rows.createDiv({ cls: `jws-tc-row ${getStoreColorClass(this.plugin.settings, s.storeName)}${s.date === selected ? ' is-selected' : ''}` });
            row.createSpan({ cls: 'jws-tc-date ap-num', text: moment(s.date).format('M/D dd') });
            const store = row.createSpan({ cls: 'jws-tc-store' });
            store.createSpan({ cls: 'jws-store-swatch' });
            store.createSpan({ text: getStoreShortName(this.plugin.settings, s.storeName) });
            row.createSpan({ cls: 'jws-tc-time ap-num', text: `${shortTime(s.startTime)}–${shortTime(s.endTime)}`, attr: { title: `${s.startTime}–${s.endTime}` } });
            row.createSpan({ cls: 'jws-tc-hours ap-num', text: formatHM(s.calculatedHours || 0) });
        }

        this.appendPeakNotes(card, result, tracker, selected, shiftsForCheck, rawShifts, nightsOver);

        const now = moment();
        // Overtime is added to the period total, not to single shifts, so what is ahead is the rest of the total.
        const earned = splitEarned(periodShifts, now.format('YYYY-MM-DD'), now.format('HH:mm')).earned;
        const pay = { earned, ahead: Math.max(0, periodWage - earned) };
        const foot = card.createDiv({ cls: 'jws-tc-foot' });
        const total = foot.createDiv({ cls: 'jws-tc-total' });
        total.createSpan({ cls: 'jws-tc-foot-label', text: this.isPayrollView ? tr('This work month', '本工资月') : tr('This month', '本月') });
        total.createSpan({ cls: 'jws-tc-pay ap-num', text: `¥${periodWage.toLocaleString()}` });
        const split = foot.createDiv({ cls: 'jws-tc-split ap-num' });
        split.createSpan({ text: tr(`Worked ¥${pay.earned.toLocaleString()}`, `已上 ¥${pay.earned.toLocaleString()}`) });
        split.createSpan({ cls: 'jws-tc-ahead', text: tr(`Ahead ¥${pay.ahead.toLocaleString()}`, `还排着 ¥${pay.ahead.toLocaleString()}`) });

        return { start: result.peakWindowStart, end: result.peakWindowEnd, hours: result.totalHoursLast7Days, isOverLimit: over };
    }

    private renderPeakCard(parent: HTMLElement): { start: string, end: string, hours: number, isOverLimit: boolean } {
        const tracker = new HoursTracker(parseVacationPeriods(this.plugin.settings.vacationPeriods || []));
        const selected = this.selectedDate.format('YYYY-MM-DD');
        // From the day before the earliest week, split at midnight: a night shift counts on each day it was worked.
        const rawShifts = this.getShiftsInRange(this.selectedDate.clone().subtract(7, 'days'), this.selectedDate.clone().add(6, 'days'));
        const shiftsForCheck = rawShifts.flatMap(splitByDay);
        const result = tracker.checkPeak7DayWindow(shiftsForCheck, selected);
        const ratio = result.totalHoursLast7Days / 28;
        const nightsOver = rawShifts.filter(s => isOverlongVacationNight(s, tracker));
        const tone = result.isOverLimit ? 'is-danger' : ratio >= 0.85 ? 'is-warn' : 'is-good';

        const card = parent.createDiv({ cls: `ap-card jws-peak-card ${result.isOverLimit ? 'is-danger' : ratio >= 0.85 ? 'is-warn' : ''}`.trim() });
        card.createDiv({ cls: 'ap-label', text: tr(`Peak 7 days · around ${this.selectedDate.format('M/D')}`, `最忙的 7 天 · ${this.selectedDate.format('M/D')} 前后`) });
        // What is left is the answer; the hours already in these 7 days are the detail beside it.
        const left = result.isOverLimit ? Math.round((result.totalHoursLast7Days - 28) * 100) / 100 : result.remainingHours;
        const value = card.createDiv({ cls: 'jws-peak-figure' });
        const answer = value.createDiv({ cls: 'jws-peak-left' });
        answer.createSpan({ cls: 'jws-peak-word', text: result.isOverLimit ? tr('Over by', '超出', '超過') : tr('Left', '还剩', '残り') });
        answer.createSpan({ cls: 'ap-stat-value', text: String(left) });
        answer.createSpan({ cls: 'ap-stat-unit', text: 'h' });
        value.createSpan({ cls: 'jws-peak-used ap-num', text: `${result.totalHoursLast7Days} / 28 h` });
        const meter = card.createDiv({ cls: `ap-meter ${tone}` });
        meter.createDiv({ cls: 'ap-meter-fill' }).setCssProps({ '--ap-value': `${Math.min(ratio, 1) * 100}%` });
        card.createDiv({ cls: 'ap-cap ap-num', text: `${moment(result.peakWindowStart).format('M/D ddd')} – ${moment(result.peakWindowEnd).format('M/D ddd')}` });

        const bars = card.createDiv({ cls: 'jws-day-bars', attr: { 'aria-hidden': 'true' } });
        const maxDay = 8;
        for (let i = 0; i < 7; i++) {
            const day = moment(result.peakWindowStart).add(i, 'days');
            const key = day.format('YYYY-MM-DD');
            const hours = shiftsForCheck
                .filter(s => s.date === key && !s.isPaidLeave)
                .reduce((sum, s) => sum + (s.calculatedHours || 0), 0);
            const col = bars.createDiv({ cls: 'jws-day-bar' });
            const bar = col.createDiv({ cls: `jws-day-bar-fill${hours > 0 ? '' : ' is-empty'}` });
            bar.setCssProps({ '--jws-bar': `${Math.min(hours / maxDay, 1) * 100}%` });
            bar.setAttribute('title', `${day.format('M/D')}: ${hours} h`);
            col.createDiv({ cls: 'jws-day-bar-label', text: day.format('D') });
        }

        this.appendPeakNotes(card, result, tracker, selected, shiftsForCheck, rawShifts, nightsOver);

        return {
            start: result.peakWindowStart,
            end: result.peakWindowEnd,
            hours: result.totalHoursLast7Days,
            isOverLimit: result.isOverLimit
        };
    }

    /** Days in the window with an unconfirmed break, and the window's hours if every such break was taken. */
    private unconfirmedBreaks(shifts: Shift[], start: string, end: string): { dates: string[], hoursWithBreaks: number } {
        const calculator = new WageCalculator(this.plugin.settings);
        const dates = new Set<string>();
        let hours = 0;
        for (const s of shifts) {
            if (s.isPaidLeave || s.date < start || s.date > end) continue;
            const res = calculator.calculateShiftWage(s.date, s.startTime, s.endTime, false, s.breakMinutes, s.storeName, s.breakConfirmed);
            if (res.ifBreak) dates.add(s.date);
            hours += res.ifBreak?.totalHours ?? res.totalHours;
        }
        return { dates: [...dates].sort(), hoursWithBreaks: Math.round(hours * 100) / 100 };
    }

    private renderIncomeAnalyticsCard(
        container: HTMLElement,
        calcStart: Moment,
        calcEnd: Moment,
        displayLabel: string,
        monthlyWage: number,
        currentShifts: Shift[]
    ) {
        const card = container.createDiv({ cls: 'ap-card jws-income-card' });
        card.createDiv({ cls: 'ap-label', text: tr('Income', '收入') });

        const previousPeriod = this.getPreviousPeriod(calcStart, calcEnd);
        // While the period is under way, compare the days so far with the same days of the previous period;
        // a few days of this month against all of last month always looks like a drop.
        const today = moment();
        const underWay = today.isSameOrAfter(calcStart, 'day') && today.isBefore(calcEnd, 'day');
        const offset = today.diff(calcStart, 'days');
        const currentWage = underWay ? this.getMonthlyWage(calcStart, today) : monthlyWage;
        const previousWage = underWay
            ? this.getMonthlyWage(previousPeriod.start, (previousPeriod.start.clone().add(offset, 'days').isAfter(previousPeriod.end) ? previousPeriod.end : previousPeriod.start.clone().add(offset, 'days')))
            : this.getMonthlyWage(previousPeriod.start, previousPeriod.end);
        const delta = currentWage - previousWage;
        const deltaLabel = `${delta >= 0 ? '+' : '-'}¥${Math.abs(delta).toLocaleString()}`;
        const percentLabel = previousWage > 0
            ? `${delta >= 0 ? '+' : ''}${Math.round((delta / previousWage) * 100)}%`
            : (currentWage > 0 ? tr('new', '新') : '0%');
        const comparison = card.createDiv({ cls: 'ap-split jws-income-delta' });
        comparison.createSpan({ text: underWay ? tr('vs same days last period', '比上期同期') : tr('vs previous period', '与上期相比'), attr: underWay ? { title: tr(`First ${offset + 1} days of each period`, `两期各取前 ${offset + 1} 天`) } : {} });
        comparison.createSpan({ cls: delta >= 0 ? 'is-up' : 'is-down', text: `${deltaLabel} (${percentLabel})`, attr: { title: displayLabel } });

        const trendRows: { label: string, wage: number }[] = [];
        for (let i = 5; i >= 0; i--) {
            const period = this.getPeriodForDate(this.currentViewDate.clone().subtract(i, 'month'));
            trendRows.push({
                label: this.isPayrollView ? period.start.format('M/D') : period.start.format('MMM'),
                wage: this.getMonthlyWage(period.start, period.end)
            });
        }
        const maxTrendWage = Math.max(1, ...trendRows.map(row => row.wage));
        const trendChart = card.createDiv({ cls: 'jws-trend' });
        trendRows.forEach((row, index) => {
            const wrap = trendChart.createDiv({ cls: `jws-trend-col${index === trendRows.length - 1 ? ' is-current' : ''}` });
            const bar = wrap.createDiv({ cls: 'jws-trend-bar' });
            bar.setCssProps({ '--jws-bar': `${Math.max(4, Math.round((row.wage / maxTrendWage) * 100))}%` });
            bar.setAttribute('title', `${row.label}: ¥${row.wage.toLocaleString()}`);
            wrap.createDiv({ text: row.label, cls: 'jws-trend-label' });
        });

        const storeTotals = new Map<string, number>();
        currentShifts.forEach(shift => {
            storeTotals.set(shift.storeName, (storeTotals.get(shift.storeName) || 0) + (shift.calculatedWage || 0));
        });
        const storeRows = Array.from(storeTotals.entries()).sort((a, b) => b[1] - a[1]);
        const storeTotal = storeRows.reduce((sum, [, wage]) => sum + wage, 0);
        if (storeRows.length === 0 || storeTotal === 0) {
            card.createDiv({ text: tr('No store income in this period', '本期没有收入'), cls: 'ap-cap' });
            return;
        }
        const shareBar = card.createDiv({ cls: 'jws-store-share' });
        storeRows.forEach(([storeName, wage]) => {
            const segment = shareBar.createDiv({ cls: `jws-store-seg ${getStoreColorClass(this.plugin.settings, storeName)}` });
            segment.setCssProps({ '--jws-share': `${(wage / storeTotal) * 100}%` });
            segment.setAttribute('title', `${getStoreShortName(this.plugin.settings, storeName)}: ¥${wage.toLocaleString()}`);
        });
        const legend = card.createDiv({ cls: 'jws-store-legend' });
        storeRows.forEach(([storeName, wage]) => {
            const row = legend.createDiv({ cls: `jws-store-row ${getStoreColorClass(this.plugin.settings, storeName)}` });
            row.createSpan({ cls: 'jws-store-swatch' });
            row.createSpan({ text: `${getStoreShortName(this.plugin.settings, storeName)} ${Math.round((wage / storeTotal) * 100)}%`, cls: 'ap-grow' });
            row.createSpan({ text: `¥${wage.toLocaleString()}`, cls: 'ap-num' });
        });
    }

    renderCalendar(parent: HTMLElement, peak?: { start: string, end: string, hours: number, isOverLimit: boolean }) {
        const calendarGrid = parent.createDiv({ cls: 'jws-cal' });
        const short = moment.weekdaysShort();
        const min = moment.weekdaysMin();
        // A narrow sidebar shows the one-character weekday names; see the container rule in plugin.css.
        [1, 2, 3, 4, 5, 6, 0].forEach(i => {
            const dow = calendarGrid.createDiv({ cls: 'jws-cal-dow' });
            dow.createSpan({ cls: 'jws-dow-short', text: short[i] });
            dow.createSpan({ cls: 'jws-dow-min', text: min[i].replace(/^周/, '') });
        });

        const startOfMonth = this.currentViewDate.clone().startOf('month');
        const endOfMonth = this.currentViewDate.clone().endOf('month');
        const startOfGrid = startOfMonth.clone().startOf('isoWeek');
        const endOfGrid = endOfMonth.clone().endOf('isoWeek');

        const allShifts = this.getShiftsInRange(startOfGrid, endOfGrid);
        const showPeak = !!peak && peak.hours > 0;

        let curr = startOfGrid.clone();
        while (curr.isBefore(endOfGrid)) {
            const capturedDate = curr.clone();
            const dateStr = capturedDate.format('YYYY-MM-DD');
            const shiftsForDay = allShifts.filter(s => s.date === dateStr);

            const dayEl = calendarGrid.createDiv({ cls: 'jws-day' });
            if (capturedDate.isSame(moment(), 'day')) dayEl.addClass('is-today');
            if (capturedDate.isSame(this.selectedDate, 'day')) dayEl.addClass('is-selected');
            if (capturedDate.month() !== this.currentViewDate.month()) dayEl.addClass('is-other-month');
            if (capturedDate.isoWeekday() >= 6) dayEl.addClass('is-weekend');
            if (showPeak && peak && dateStr >= peak.start && dateStr <= peak.end) {
                dayEl.addClass('in-peak');
                if (peak.isOverLimit) dayEl.addClass('is-over');
                if (dateStr === peak.start) dayEl.addClass('peak-start');
                if (dateStr === peak.end) dayEl.addClass('peak-end');
            }

            dayEl.createDiv({ text: capturedDate.format('D'), cls: 'jws-day-number' });

            const holidayName = HolidayUtility.getHolidayName(dateStr);
            if (holidayName) {
                dayEl.addClass('is-holiday');
                dayEl.setAttribute('title', holidayName);
            }

            dayEl.onClickEvent(() => {
                this.selectedDate = capturedDate.clone();
                this.render();
            });

            // Double click an empty part of the day to add a shift
            dayEl.addEventListener('dblclick', (e) => {
                const target = e.target as HTMLElement;
                if (target.closest('.jws-shift')) return;
                e.stopPropagation();
                new QuickAddShiftModal(this.app, dateStr, this.plugin, () => this.render(), (a, b) => this.getShiftsInRange(a, b)).open();
            });

            shiftsForDay.forEach(s => {
                const isRecurring = parseRecurringInstanceId(s.id) !== null;
                const shiftEl = dayEl.createDiv({
                    cls: `jws-shift ${getStoreColorClass(this.plugin.settings, s.storeName)}${isRecurring ? ' is-recurring' : ''}${s.isPaidLeave ? ' is-paid-leave' : ''}`
                });
                shiftEl.createSpan({ cls: 'jws-shift-store', text: getStoreShortName(this.plugin.settings, s.storeName) });
                if (!s.isPaidLeave) shiftEl.createSpan({ cls: 'jws-shift-start', text: String(Number(s.startTime.slice(0, 2))) });
                shiftEl.createSpan({ cls: 'jws-shift-time', text: s.isPaidLeave ? tr('Paid leave', '带薪假') : `${s.startTime}–${s.endTime}` });
                if (s.isSynced) shiftEl.createSpan({ cls: 'jws-shift-synced', attr: { 'aria-label': tr('Synced to calendar', '已同步到日历') } });
                shiftEl.setAttribute('title', `${s.storeName}\n${s.startTime} - ${s.endTime}\n${tr('Est. wage', '预计工资')}: ¥${s.calculatedWage}${s.isSynced ? `\n${tr('Synced to calendar', '已同步到日历')}` : ''}`);

                shiftEl.addEventListener('contextmenu', (e) => {
                    e.preventDefault();
                    this.handleShiftContextMenu(e, s);
                });

                shiftEl.onClickEvent((e) => {
                    e.stopPropagation();
                    // No re-render on single click: it would drop this element and break the double click.
                    this.selectedDate = capturedDate.clone();
                });

                shiftEl.addEventListener('dblclick', (e) => {
                    e.stopPropagation();
                    if (!this.plugin.ensureScheduleMutationAllowed()) return;
                    const recurringIdParts = parseRecurringInstanceId(s.id);
                    if (recurringIdParts) {
                        const rs = this.plugin.shiftData.recurringShifts.find(r => r.id === recurringIdParts.ruleId);
                        if (rs) this.editOccurrence(rs, dateStr);
                    } else {
                        const shift = this.plugin.shiftData.shifts.find(sh => sh.id === s.id);
                        if (shift) {
                            new EditShiftModal(this.plugin.app, shift, this.plugin, () => this.render()).open();
                        }
                    }
                });
            });

            curr.add(1, 'day');
        }
    }

    renderWeekView(parent: HTMLElement) {
        const weekGrid = parent.createDiv({ cls: 'jws-week' });

        const startOfWeek = this.currentViewDate.clone().startOf('isoWeek');
        const endOfWeek = this.currentViewDate.clone().endOf('isoWeek');
        const shifts = this.getShiftsInRange(startOfWeek, endOfWeek);

        const short = moment.weekdaysShort();
        const min = moment.weekdaysMin();
        let curr = startOfWeek.clone();
        while (curr.isSameOrBefore(endOfWeek, 'day')) {
            const capturedDate = curr.clone();
            const column = weekGrid.createDiv({ cls: 'jws-week-col' });
            // Weekday and date are separate pieces so a narrow column stacks them instead of breaking "周一" in half.
            const dow = column.createDiv({ cls: 'jws-cal-dow jws-week-dow' });
            dow.createSpan({ cls: 'jws-dow-short', text: short[capturedDate.day()] });
            dow.createSpan({ cls: 'jws-dow-min', text: min[capturedDate.day()].replace(/^周/, '') });
            dow.createSpan({ cls: 'jws-week-date', text: capturedDate.format('D') });
            dow.createSpan({ cls: 'jws-week-date-unit', text: tr('', '日') });

            const cell = column.createDiv({ cls: 'jws-day jws-week-cell' });
            if (capturedDate.isSame(this.selectedDate, 'day')) cell.addClass('is-selected');
            if (capturedDate.isSame(moment(), 'day')) cell.addClass('is-today');

            cell.onClickEvent(() => {
                this.selectedDate = capturedDate.clone();
                this.render();
            });

            const dayShifts = shifts.filter(s => s.date === capturedDate.format('YYYY-MM-DD'));
            dayShifts.forEach(s => {
                const isRecurring = parseRecurringInstanceId(s.id) !== null;
                const shiftEl = cell.createDiv({
                    cls: `jws-shift ${getStoreColorClass(this.plugin.settings, s.storeName)}${isRecurring ? ' is-recurring' : ''}${s.isPaidLeave ? ' is-paid-leave' : ''}`
                });
                shiftEl.createSpan({ cls: 'jws-shift-store', text: getStoreShortName(this.plugin.settings, s.storeName) });
                if (!s.isPaidLeave) shiftEl.createSpan({ cls: 'jws-shift-start', text: String(Number(s.startTime.slice(0, 2))) });
                shiftEl.createSpan({ cls: 'jws-shift-time', text: s.isPaidLeave ? `${tr('Paid leave', '带薪假')} (${s.storeName})` : `${s.startTime}–${s.endTime}` });
                shiftEl.setAttribute('title', `${s.storeName}\n${tr('Est. wage', '预计工资')}: ¥${s.calculatedWage}`);
                shiftEl.addEventListener('contextmenu', (e) => {
                    e.preventDefault();
                    this.handleShiftContextMenu(e, s);
                });
                shiftEl.onClickEvent(async (e) => {
                    e.stopPropagation();
                    this.selectedDate = capturedDate.clone();
                    this.render();
                });
            });

            curr.add(1, 'day');
        }
    }

    renderLeftManagementColumn(parent: HTMLElement) {
        const details = parent.createEl('details', { cls: 'jws-details' });
        details.createEl('summary', { cls: 'ap-label', text: tr('Add a single shift', '加一个班次') });

        const form = details.createDiv({ cls: 'jws-form' });
        const dateInput = field(form, tr('Date', '日期')).createEl('input', { attr: { type: 'date', value: moment().format('YYYY-MM-DD') } });
        const timeRow = form.createDiv({ cls: 'jws-form-row' });
        const startInput = field(timeRow, tr('Start', '开始')).createEl('input', { attr: { type: 'time', value: '17:00' } });
        const endInput = field(timeRow, tr('End', '结束')).createEl('input', { attr: { type: 'time', value: '22:00' } });
        const storeSelect = field(form, tr('Store', '店铺')).createEl('select', { cls: 'dropdown' });
        this.populateStoreSelect(storeSelect);
        const readBreak = breakField(form, { confirmed: false }, () => {});

        const btn = form.createEl('button', { cls: 'mod-cta', text: tr('Add to records', '加入记录') });
        btn.onClickEvent(async () => {
            if (!this.plugin.ensureScheduleMutationAllowed()) return;
            const missing = shiftFormProblem(dateInput.value, startInput.value, endInput.value);
            if (missing) {
                new Notice(missing === 'date' ? tr('Pick a date first.', '先选日期。') : tr('Fill in the start and end time.', '填上开始和结束时间。'));
                return;
            }
            const date = dateInput.value;
            const { start, end } = timesFromFields(startInput.value, endInput.value);
            const store = storeSelect.value;
            const pause = readBreak();

            const around = shiftsAround(this.plugin.shiftData, this.plugin.settings, date);
            const [clash] = overlappingShifts(around, { date, startTime: start, endTime: end });
            if (clash) {
                new Notice(overlapText(clash));
                return;
            }

            const calculator = new WageCalculator(this.plugin.settings);
            const res = calculator.calculateShiftWage(date, start, end, false, pause.minutes, store, pause.confirmed, commutingAlreadyPaid(around, this.plugin.settings, date, store));
            const newShift: Shift = {
                id: crypto.randomUUID(),
                date,
                startTime: start,
                endTime: end,
                storeName: store,
                calculatedHours: res.totalHours,
                calculatedWage: res.wageAmount,
                isPaidLeave: false,
                breakMinutes: pause.minutes,
                breakConfirmed: pause.confirmed
            };
            this.plugin.shiftData.shifts.push(newShift);
            await this.plugin.saveDataStore();
            new Notice(tr('Shift added.', '已记一班。'));

            // Calendar sync uses macOS Calendar; elsewhere the shift is only saved.
            if (this.plugin.calendarSyncOn()) {
                try {
                    await this.plugin.syncShiftToCalendar(newShift);
                    new Notice(tr('Synced to calendar.', '已同步到日历。'));
                } catch (e) {
                    new Notice(tr(`Calendar sync failed: ${errorMessage(e)}`, `日历同步失败：${errorMessage(e)}`));
                }
            }

            this.render();
        });

        parent.createDiv({ cls: 'ap-label jws-section-label', text: tr('Recurring shifts', '固定班次') });
        const list = parent.createDiv({ cls: 'jws-recurring-list' });
        const days = moment.weekdaysShort();

        if (this.plugin.shiftData.recurringShifts.length === 0) {
            list.createDiv({ text: tr('No recurring shifts set.', '还没有固定班次。'), cls: 'ap-cap' });
        }

        this.plugin.shiftData.recurringShifts.forEach(rs => {
            const isEditing = this.editingRecurringId === rs.id;
            const item = list.createDiv({ cls: `ap-line jws-recurring${isEditing ? ' is-editing' : ''}` });

            if (isEditing) {
                const editor = item.createDiv({ cls: 'jws-form ap-grow' });
                const row1 = editor.createDiv({ cls: 'jws-form-row' });
                const daySel = row1.createEl('select', { cls: 'dropdown' });
                days.forEach((d, i) => { const opt = daySel.createEl('option', { text: d }); opt.value = i.toString(); if (i === rs.dayOfWeek) opt.selected = true; });
                const storeSel = row1.createEl('select', { cls: 'dropdown' });
                this.populateStoreSelect(storeSel, rs.storeName);
                const row2 = editor.createDiv({ cls: 'jws-form-row' });
                // A time field cannot show 24:00; it shows 00:00, and a field left alone keeps the saved time.
                const shownStart = timeForField(rs.startTime) ?? '';
                const shownEnd = timeForField(rs.endTime) ?? '';
                const startIn = row2.createEl('input', { attr: { type: 'time', value: shownStart } });
                const endIn = row2.createEl('input', { attr: { type: 'time', value: shownEnd } });
                const row3 = editor.createDiv({ cls: 'jws-form-row' });
                const startDateIn = row3.createEl('input', { attr: { type: 'date', value: rs.startDate || '' } });
                const endDateIn = row3.createEl('input', { attr: { type: 'date', value: rs.endDate || '' } });

                const editActions = editor.createDiv({ cls: 'ap-actions' });
                const cancelBtn = editActions.createEl('button', { text: tr('Cancel', '取消') });
                const saveBtn = editActions.createEl('button', { text: tr('Save', '保存'), cls: 'mod-cta' });
                saveBtn.onClickEvent(async () => {
                    if (!this.plugin.ensureScheduleMutationAllowed()) return;
                    if (!startIn.value || !endIn.value) {
                        new Notice(tr('Fill in the start and end time.', '填上开始和结束时间。'));
                        return;
                    }
                    rs.dayOfWeek = parseInt(daySel.value);
                    rs.storeName = storeSel.value;
                    if (startIn.value !== shownStart || endIn.value !== shownEnd) {
                        const times = timesFromFields(startIn.value, endIn.value, rs);
                        if (startIn.value !== shownStart) rs.startTime = times.start;
                        if (endIn.value !== shownEnd || times.end === '24:00') rs.endTime = times.end;
                    }
                    rs.startDate = startDateIn.value || undefined;
                    rs.endDate = endDateIn.value || undefined;
                    await this.plugin.saveDataStore();
                    this.editingRecurringId = null;
                    this.render();
                    await this.syncChangedRule(rs.id);
                });
                cancelBtn.onClickEvent(() => { this.editingRecurringId = null; this.render(); });
            } else {
                item.createSpan({ cls: `ap-pill jws-store-chip ${getStoreColorClass(this.plugin.settings, rs.storeName)}`, text: getStoreShortName(this.plugin.settings, rs.storeName) });
                item.createSpan({ cls: 'ap-grow ap-num', text: `${days[rs.dayOfWeek]} ${rs.startTime}–${rs.endTime}` });
                const editIcon = item.createEl('button', { cls: 'clickable-icon', attr: { 'aria-label': tr('Edit recurring shift', '编辑固定班次') } });
                setIcon(editIcon, 'pencil');
                const delBtn = item.createEl('button', { cls: 'clickable-icon jws-danger-icon', attr: { 'aria-label': tr('Delete recurring shift', '删除固定班次') } });
                setIcon(delBtn, 'trash-2');

                editIcon.onClickEvent(() => { this.editingRecurringId = rs.id; this.render(); });
                armDelete(delBtn, tr('Delete recurring shift', '删除固定班次'), async () => {
                    if (!this.plugin.ensureScheduleMutationAllowed()) return;
                    this.plugin.shiftData.recurringShifts = this.plugin.shiftData.recurringShifts.filter(r => r.id !== rs.id);
                    await this.plugin.saveDataStore();
                    this.render();
                    await this.syncChangedRule(rs.id);
                });
            }
        });
    }

    renderRightManagementColumn(parent: HTMLElement) {
        const addSection = parent.createDiv({ cls: 'add-recurring-section' });
        
        const gridWrapper = addSection.createDiv({ cls: 'weekly-pattern-grid' });
        const days = moment.weekdaysShort();
        
        days.forEach((dayName, i) => {
            const row = gridWrapper.createDiv({ cls: 'pattern-row' });
            
            // Checkbox + Day Name
            const checkLabel = row.createEl('label', { cls: 'day-check-label' });
            const check = checkLabel.createEl('input', { attr: { type: 'checkbox' } });
            check.checked = this.weeklyPattern[i].active;
            checkLabel.createSpan({ text: dayName });
            
            check.onchange = () => {
                this.weeklyPattern[i].active = check.checked;
            };

            // Times (only visible if active? or just enabled/disabled)
            const timeGroup = row.createDiv({ cls: 'pattern-times' });
            const startIn = timeGroup.createEl('input', { attr: { type: 'time', value: this.weeklyPattern[i].start } });
            const endIn = timeGroup.createEl('input', { attr: { type: 'time', value: this.weeklyPattern[i].end } });
            
            startIn.onchange = () => this.weeklyPattern[i].start = startIn.value;
            endIn.onchange = () => this.weeklyPattern[i].end = endIn.value;
        });

        const batchControls = addSection.createDiv({ cls: 'batch-controls' });

        const seedWeekStart = this.selectedDate.clone().startOf('isoWeek');
        const seedWeekEnd = seedWeekStart.clone().add(6, 'days');
        const seedLabel = seedWeekStart.format('YYYY-MM-DD');
        const seedTemplateBtn = batchControls.createEl('button', {
            text: tr(`Build template from the ${seedLabel} week`, `用 ${seedLabel} 那周生成模板`),
            cls: 'jws-small-btn'
        });
        seedTemplateBtn.onClickEvent(async () => {
            const count = await this.saveTemplateFromRange(seedWeekStart, seedWeekEnd, `${seedLabel} weekly pattern`);
            new Notice(count > 0
                ? tr(`Saved ${seedLabel} weekly template (${count} shift pattern(s)).`, `已存 ${seedLabel} 那周的模板（${count} 个班次）。`)
                : tr(`No shifts found for ${seedLabel} to ${seedWeekEnd.format('YYYY-MM-DD')}.`, `${seedLabel} 到 ${seedWeekEnd.format('YYYY-MM-DD')} 没有班次。`));
            this.render();
        });

        const templateNameInput = batchControls.createEl('input', {
            attr: {
                type: 'text',
                value: this.templateName,
                placeholder: tr('Template name', '模板名称'),
            }
        });
        templateNameInput.oninput = () => this.templateName = templateNameInput.value || 'Regular weekly pattern';

        const storeSel = batchControls.createEl('select', { cls: 'dropdown' });
        const selectedStore = this.weeklyPatternStoreName || this.getStoreOptions()[0]?.name;
        this.populateStoreSelect(storeSel, selectedStore);
        storeSel.onchange = () => this.weeklyPatternStoreName = storeSel.value;

        const dateRow = batchControls.createDiv({ cls: 'batch-date-row' });
        const startD = dateRow.createEl('input', { attr: { type: 'date', value: this.batchStartDate, placeholder: tr('Start date', '开始日期') } });
        const endD = dateRow.createEl('input', { attr: { type: 'date', value: this.batchEndDate, placeholder: tr('End date', '结束日期') } });
        
        startD.onchange = () => this.batchStartDate = startD.value;
        endD.onchange = () => this.batchEndDate = endD.value;

        const actionRow = batchControls.createDiv({ cls: 'template-action-row' });
        const saveTemplateBtn = actionRow.createEl('button', { text: tr('Save template', '存为模板') });
        const addBtn = actionRow.createEl('button', { text: tr('Create rules', '生成规则'), cls: 'mod-cta' });

        saveTemplateBtn.onClickEvent(async () => {
            const patterns = this.getActiveTemplatePatterns(storeSel.value);
            if (patterns.length === 0) {
                new Notice(tr('Please select at least one day.', '请至少选一天。'));
                return;
            }
            if (!this.patternTimesFilled(patterns)) return;

            this.plugin.shiftData.shiftTemplates = this.plugin.shiftData.shiftTemplates || [];
            const now = moment().toISOString();
            this.plugin.shiftData.shiftTemplates.push({
                id: crypto.randomUUID(),
                name: templateNameInput.value.trim() || 'Regular weekly pattern',
                patterns,
                createdAt: now,
                updatedAt: now
            });

            await this.plugin.saveDataStore();
            new Notice(tr(`Saved template with ${patterns.length} day(s).`, `已存模板，共 ${patterns.length} 天。`));
            this.render();
        });

        addBtn.onClickEvent(async () => {
            const patterns = this.getActiveTemplatePatterns(storeSel.value);
            if (patterns.length === 0) {
                new Notice(tr('Please select at least one day.', '请至少选一天。'));
                return;
            }
            if (!this.patternTimesFilled(patterns)) return;

            const added = await this.createRecurringRulesFromPatterns(patterns, this.batchStartDate, this.batchEndDate);
            if (added < 0) return;
            new Notice(added > 0 ? tr(`Added ${added} recurring rule(s).`, `新增 ${added} 条固定规则。`) : tr('No new rules added; matching rules already exist.', '没有新增规则，相同的规则已存在。'));
            this.render();
        });

        const templates = this.plugin.shiftData.shiftTemplates || [];
        const templateList = addSection.createDiv({ cls: 'template-list' });
        templateList.createDiv({ cls: 'ap-label jws-section-label', text: tr('Saved templates', '已存模板') });

        if (templates.length === 0) {
            templateList.createDiv({ text: tr('No templates saved yet.', '还没有模板。'), cls: 'ap-cap' });
            return;
        }

        templates.forEach(template => {
            const row = templateList.createDiv({ cls: 'ap-line template-item' });
            const info = row.createDiv({ cls: 'ap-grow' });
            info.createDiv({ text: template.name, cls: 'template-item-title' });
            const summary = template.patterns
                .map(pattern => `${days[pattern.dayOfWeek]} ${pattern.startTime}-${pattern.endTime} ${getStoreShortName(this.plugin.settings, pattern.storeName)}`)
                .join(' / ');
            info.createDiv({ text: summary, cls: 'ap-cap' });

            const actions = row.createDiv({ cls: 'template-item-actions' });
            const loadBtn = actions.createEl('button', { text: tr('Load', '载入') });
            const applyBtn = actions.createEl('button', { text: tr('Range', '按日期范围') });
            const thisMonthBtn = actions.createEl('button', { text: tr('This work month', '本工资月') });
            const nextMonthBtn = actions.createEl('button', { text: tr('Next Work Month', '下个工资月') });
            const deleteBtn = actions.createEl('button', { cls: 'clickable-icon jws-danger-icon', attr: { 'aria-label': tr('Delete template', '删除模板') } });
            setIcon(deleteBtn, 'trash-2');

            loadBtn.onClickEvent(() => {
                this.templateName = template.name;
                this.loadTemplateIntoEditor(template.patterns);
                this.render();
            });

            applyBtn.onClickEvent(async () => {
                const added = await this.createRecurringRulesFromPatterns(template.patterns, this.batchStartDate, this.batchEndDate);
                if (added < 0) return;
                new Notice(added > 0 ? tr(`Applied template: ${added} recurring rule(s).`, `已套用模板：${added} 条固定规则。`) : tr('No new rules added; matching rules already exist.', '没有新增规则，相同的规则已存在。'));
                this.render();
            });

            thisMonthBtn.onClickEvent(async () => {
                const period = this.getWorkMonthPeriod(this.currentViewDate);
                const added = await this.applyTemplateToWorkMonth(template.patterns, period);
                if (added < 0) return;
                new Notice(added > 0 ? tr(`Scheduled ${period.label} with ${added} recurring rule(s).`, `已为 ${period.label} 排好 ${added} 条固定规则。`) : tr(`${period.label} already has matching rules.`, `${period.label} 已有相同的规则。`));
                this.currentViewDate = period.start.clone();
                this.selectedDate = period.start.clone();
                this.activeDashboardTab = 'calendar';
                this.render();
            });

            nextMonthBtn.onClickEvent(async () => {
                const period = this.getNextWorkMonthPeriod(this.currentViewDate);
                const added = await this.applyTemplateToWorkMonth(template.patterns, period);
                if (added < 0) return;
                new Notice(added > 0 ? tr(`Scheduled ${period.label} with ${added} recurring rule(s).`, `已为 ${period.label} 排好 ${added} 条固定规则。`) : tr(`${period.label} already has matching rules.`, `${period.label} 已有相同的规则。`));
                this.currentViewDate = period.start.clone();
                this.selectedDate = period.start.clone();
                this.activeDashboardTab = 'calendar';
                this.render();
            });

            armDelete(deleteBtn, tr(`Delete template ${template.name}`, `删除模板 ${template.name}`), async () => {
                this.plugin.shiftData.shiftTemplates = templates.filter(t => t.id !== template.id);
                await this.plugin.saveDataStore();
                this.render();
            });
        });
    }

    private async syncChangedRule(ruleId: string) {
        if (await this.plugin.syncChangedRule(ruleId)) this.render();
    }

    /** Opens one day of a weekly rule for editing. Nothing changes until it is saved, so closing the form leaves the week as it was. */
    private editOccurrence(rs: RecurringShift, date: string) {
        const res = new WageCalculator(this.plugin.settings).calculateShiftWage(date, rs.startTime, rs.endTime, false, undefined, rs.storeName);
        const shift: Shift = {
            id: crypto.randomUUID(),
            date,
            startTime: rs.startTime,
            endTime: rs.endTime,
            storeName: rs.storeName,
            calculatedHours: res.totalHours,
            calculatedWage: res.wageAmount,
            isPaidLeave: false
        };
        new EditShiftModal(this.plugin.app, shift, this.plugin, () => this.render(), rs).open();
    }

    private handleShiftContextMenu(e: MouseEvent, s: Shift) {
        const menu = new Menu();
        const recurringParts = parseRecurringInstanceId(s.id);
        const isRecurring = recurringParts !== null;

        if (isRecurring) {
            menu.addItem((item) => {
                item.setTitle(tr('Edit this occurrence only', '只改这一次'))
                    .setIcon('pencil')
                    .onClick(() => {
                        if (!this.plugin.ensureScheduleMutationAllowed()) return;
                        const rsId = recurringParts?.ruleId;
                        if (!rsId) return;
                        const rs = this.plugin.shiftData.recurringShifts.find(r => r.id === rsId);
                        if (rs) {
                            this.editOccurrence(rs, s.date);
                        }
                    });
            });
            menu.addItem((item) => {
                item.setTitle(tr('Delete this occurrence only', '只删这一次'))
                    .setIcon('calendar-x')
                    .onClick(async () => {
                        if (!this.plugin.ensureScheduleMutationAllowed()) return;
                        const rsId = recurringParts?.ruleId;
                        if (!rsId) return;
                        const rs = this.plugin.shiftData.recurringShifts.find(r => r.id === rsId);
                        if (!rs) return;

                        rs.exceptions = rs.exceptions || [];
                        if (!rs.exceptions.includes(s.date)) {
                            rs.exceptions.push(s.date);
                            rs.exceptions.sort();
                            await this.plugin.saveDataStore();
                            new Notice(tr(`Deleted only ${moment(s.date).format('MM/DD')} occurrence.`, `只删了 ${moment(s.date).format('MM/DD')} 这一次。`));
                        }
                        this.render();
                        await this.syncChangedRule(rsId);
                    });
            });
            menu.addItem((item) => {
                item.setTitle(tr('Delete entire Recurring Rule', '删除整条固定规则'))
                    .setIcon('trash')
                    .onClick(async () => {
                        if (!this.plugin.ensureScheduleMutationAllowed()) return;
                        const rsId = recurringParts?.ruleId;
                        if (!rsId) return;
                        this.plugin.shiftData.recurringShifts = this.plugin.shiftData.recurringShifts.filter(r => r.id !== rsId);
                        await this.plugin.saveDataStore();
                        this.render();
                        await this.syncChangedRule(rsId);
                    });
            });
        } else {
            menu.addItem((item) => {
                item.setTitle(tr('Edit Shift', '编辑班次'))
                    .setIcon('pencil')
                    .onClick(() => {
                        const shift = this.plugin.shiftData.shifts.find(sh => sh.id === s.id);
                        if (shift) {
                            new EditShiftModal(this.plugin.app, shift, this.plugin, () => this.render()).open();
                        }
                    });
            });
            menu.addItem((item) => {
                item.setTitle(s.isPaidLeave ? tr('Unmark paid leave', '取消带薪假') : tr('Mark as paid leave', '标为带薪假'))
                    .setIcon('check-circle')
                    .onClick(async () => {
                        const shift = this.plugin.shiftData.shifts.find(sh => sh.id === s.id);
                        if (shift) {
                            // A removed store's rate is gone: its saved pay is not worked out again from another store's.
                            if (!knowsStore(this.plugin.settings, shift.storeName) && shift.calculatedWage > 0) {
                                new Notice(tr(`${shift.storeName} is no longer in settings. Add it back under Stores and hourly rates first.`, `${shift.storeName} 已不在设置里，请先在“店铺和时薪”里加回这家店。`), 8000);
                                return;
                            }
                            shift.isPaidLeave = !shift.isPaidLeave;
                            const calculator = new WageCalculator(this.plugin.settings);
                            const res = calculator.calculateShiftWage(shift.date, shift.startTime, shift.endTime, shift.isPaidLeave, shift.breakMinutes, shift.storeName, shift.breakConfirmed);
                            shift.calculatedHours = res.totalHours;
                            shift.calculatedWage = res.wageAmount;
                            await this.plugin.saveDataStore();
                            this.render();
                        }
                    });
            });
            menu.addItem((item) => {
                item.setTitle(tr('Delete Shift', '删除班次'))
                    .setIcon('trash')
                    .onClick(async () => {
                        if (!this.plugin.ensureScheduleMutationAllowed()) return;
                        const shift = this.plugin.shiftData.shifts.find(sh => sh.id === s.id);
                        if (shift && this.plugin.calendarSyncOn() && this.plugin.hasShiftCalendarRecord(shift.id)) {
                            try {
                                await this.plugin.deleteShiftFromCalendar(shift);
                            } catch (error) {
                                console.error('Calendar delete failed.', error);
                                new Notice(tr('Calendar delete failed; local shift was still removed.', '日历里没能删掉，本地班次已删除。'));
                            }
                        }
                        this.plugin.shiftData.shifts = this.plugin.shiftData.shifts.filter(sh => sh.id !== s.id);
                        await this.plugin.saveDataStore();
                        this.render();
                    });
            });
        }

        menu.showAtMouseEvent(e);
    }

    private getMonthlyWage(start: Moment, end: Moment): number {
        return this.getPay(start, end);
    }

    private getAnnualWage(start: Moment, end: Moment): number {
        return this.getPay(start, end);
    }

    /** Pay for the days from start to end. The 40-hour week does not restart with the month, so whole weeks are read. */
    private getPay(start: Moment, end: Moment, count: (shift: Shift) => boolean = () => true): number {
        const shifts = this.getShiftsInRange(start.clone().startOf('isoWeek'), end.clone().endOf('isoWeek')).filter(count);
        return this.calculateTotalSum(shifts, start.format('YYYY-MM-DD'), end.format('YYYY-MM-DD'));
    }

    /**
     * Pay for the shifts dated from start to end. `shifts` holds the whole weeks around them: hours over 40 are paid
     * on the day they are worked, so a week across two periods gives each its own part. Paid leave is not worked time
     * and adds nothing to the 8 or the 40 hours (Labour Standards Act, art. 32 and 37).
     */
    private calculateTotalSum(shifts: Shift[], start: string, end: string): number {
        const byDate = new Map<string, Shift[]>();
        for (const s of shifts) byDate.set(s.date, [...(byDate.get(s.date) ?? []), s]);

        const premium = Number(this.plugin.settings.overtimeRate) - 1;
        const baseOf = (list: Shift[]) => Math.max(0, ...list.map(s => Number(getStoreWageBand(this.plugin.settings, s.storeName, s.date).baseWage)));
        const weeks = new Map<string, { date: string, hours: number, base: number }[]>();
        let total = 0;

        for (const date of [...byDate.keys()].sort()) {
            const dayShifts = byDate.get(date) ?? [];
            const worked = dayShifts.filter(s => !s.isPaidLeave);
            const hours = workedHours(worked);
            if (date >= start && date <= end) {
                total += dayShifts.reduce((sum, s) => sum + s.calculatedWage, 0);
                // Over 8 hours in the day; a single shift over 8 already has its own premium.
                const alreadyPaid = Math.max(0, ...worked.map(s => workedHours([s]) - 8));
                const extra = hours - 8 - alreadyPaid;
                if (extra > 0) total += extra * baseOf(worked) * premium;
            }
            const weekKey = moment(date).format('GGGG-WW'); // ISO week-year and week: a week across New Year stays one week
            const week = weeks.get(weekKey) ?? [];
            week.push({ date, hours: Math.min(hours, 8), base: baseOf(worked) }); // the hours over 8 are paid above
            weeks.set(weekKey, week);
        }

        for (const days of weeks.values()) {
            let run = 0;
            for (const { date, hours, base } of days) {
                const over = Math.max(0, run + hours - 40) - Math.max(0, run - 40);
                run += hours;
                if (over > 0 && date >= start && date <= end) total += over * base * premium;
            }
        }

        return Math.floor(total + 1e-6);
    }

    private renderTaxStrategyCard(container: HTMLElement, monthly: number, annual: number) {
        const card = container.createDiv({ cls: 'ap-card' });
        const headerRow = card.createDiv({ cls: 'jws-card-head' });
        headerRow.createDiv({ cls: 'ap-label', text: tr('Income alerts', '收入提醒') });
        const infoBtn = headerRow.createEl('button', { text: tr('Rules', '规则'), cls: 'jws-small-btn', attr: { title: tr('Official sources for the 28-hour rule and income thresholds', '28 小时规则和收入门槛的官方出处') } });
        infoBtn.onClickEvent(() => {
            new PolicyExplanationModal(this.plugin.app).open();
        });

        const alerts = (this.plugin.settings.incomeAlerts || []).filter(alert => alert.enabled && alert.amount > 0);
        if (alerts.length === 0) {
            card.createDiv({ cls: 'ap-cap', text: tr('No income alerts set. Add the amounts for this year in Settings → Income Alerts.', '还没设收入提醒。到 设置 → 收入提醒 填今年的金额。') });
        }
        for (const alert of alerts) {
            const current = alert.period === 'annual' ? annual : monthly;
            this.createTaxItem(card, alert.label, current, alert.amount, this.getWallStatus(current, alert.amount));
        }
    }

    private getWallStatus(current: number, wall: number): 'safe' | 'near' | 'danger' {
        const ratio = current / wall;
        if (ratio > 1) return 'danger';
        if (ratio > 0.85) return 'near';
        return 'safe';
    }

    private createTaxItem(container: HTMLElement, label: string, current: number, wall: number, status: 'safe' | 'near' | 'danger') {
        const tone = status === 'danger' ? 'is-danger' : status === 'near' ? 'is-warn' : 'is-good';
        const item = container.createDiv({ cls: 'jws-meter-item' });
        const top = item.createDiv({ cls: 'ap-split jws-meter-top' });
        top.createSpan({ text: label });
        top.createSpan({ cls: `ap-pill ${tone}`, text: status === 'danger' ? tr('over', '超过') : status === 'near' ? tr('close', '接近') : tr('ok', '未到') });
        // The text shows the real share, the bar stops at full.
        const percent = Math.round((current / wall) * 100);
        const meter = item.createDiv({ cls: `ap-meter ${tone}` });
        meter.createDiv({ cls: 'ap-meter-fill' }).setCssProps({ '--ap-value': `${Math.min(100, percent)}%` });
        item.createDiv({ cls: 'ap-cap ap-num', text: `¥${current.toLocaleString()} / ¥${wall.toLocaleString()} (${percent}%)` });
    }

    private renderLegalStatusCard(containerEl: HTMLElement) {
        const card = containerEl.createDiv({ cls: 'ap-card' });
        card.createDiv({ cls: 'ap-label', text: tr('Paid leave and overtime', '带薪假和加班') });

        const leaveBalance = this.plugin.settings.paidLeaveBalance || 0;
        const usedLeave = this.plugin.shiftData.shifts.filter(s => s.isPaidLeave).length;
        const remainingLeave = leaveBalance - usedLeave;
        const leaveItem = card.createDiv({ cls: 'jws-meter-item' });
        const leaveTop = leaveItem.createDiv({ cls: 'ap-split jws-meter-top' });
        leaveTop.createSpan({ text: tr('Paid leave (有給休暇)', '带薪假（有給休暇）') });
        leaveTop.createSpan({ cls: 'ap-num', text: tr(`${remainingLeave} / ${leaveBalance} days left`, `剩 ${remainingLeave} / ${leaveBalance} 天`) });
        const leaveMeter = leaveItem.createDiv({ cls: `ap-meter ${remainingLeave <= 1 ? 'is-danger' : 'is-good'}` });
        leaveMeter.createDiv({ cls: 'ap-meter-fill' }).setCssProps({ '--ap-value': `${leaveBalance > 0 ? Math.max(0, remainingLeave / leaveBalance) * 100 : 0}%` });

        // Weekly overtime (current week)
        const weekShifts = this.getShiftsInRange(moment().startOf('week'), moment().endOf('week'));
        const totalHours = workedHours(weekShifts);
        const otItem = card.createDiv({ cls: 'jws-meter-item' });
        const otTop = otItem.createDiv({ cls: 'ap-split jws-meter-top' });
        otTop.createSpan({ text: tr('This week', '本周') });
        otTop.createSpan({ cls: 'ap-num', text: `${totalHours.toFixed(1)} / 40 h` });
        const otMeter = otItem.createDiv({ cls: `ap-meter ${totalHours > 40 ? 'is-danger' : ''}`.trim() });
        otMeter.createDiv({ cls: 'ap-meter-fill' }).setCssProps({ '--ap-value': `${Math.min(100, (totalHours / 40) * 100)}%` });
        if (totalHours > 40) {
            otItem.createDiv({ cls: 'ap-notice is-danger jws-card-note', text: tr('Weekly overtime: hours over 40 are paid at the overtime rate.', '周加班：超过 40 小时的部分按加班费率计。') });
        }
    }

    private renderWeeklyChart(parent: HTMLElement) {
        parent.createDiv({ cls: 'ap-label', text: tr('Last 7 days', '最近 7 天') });
        const chart = parent.createDiv({ cls: 'jws-day-bars is-wide' });
        const maxHours = 8;
        for (let i = 6; i >= 0; i--) {
            const d = moment().subtract(i, 'days');
            const totalHours = this.getShiftsInRange(d, d).reduce((sum, s) => sum + s.calculatedHours, 0);
            const col = chart.createDiv({ cls: 'jws-day-bar' });
            const bar = col.createDiv({ cls: `jws-day-bar-fill${totalHours > 0 ? '' : ' is-empty'}` });
            bar.setCssProps({ '--jws-bar': `${Math.min(100, (totalHours / maxHours) * 100)}%` });
            bar.setAttribute('title', `${totalHours} h on ${d.format('MM/DD')}`);
            col.createDiv({ cls: 'jws-day-bar-label', text: d.format('dd') });
        }
    }
}

class ShiftShareModal extends Modal {
    private start: Moment;
    private end: Moment;
    private getShifts: (start: Moment, end: Moment) => Shift[];
    private calculateTotal: (start: Moment, end: Moment, count?: (shift: Shift) => boolean) => number;

    constructor(
        app: App,
        start: Moment,
        end: Moment,
        getShifts: (start: Moment, end: Moment) => Shift[],
        calculateTotal: (start: Moment, end: Moment, count?: (shift: Shift) => boolean) => number,
        private plugin: JapanWorkSecretaryPlugin
    ) {
        super(app);
        this.start = start.clone();
        this.end = end.clone();
        this.getShifts = getShifts;
        this.calculateTotal = calculateTotal;
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.empty();
        this.modalEl.addClass('jws-modal');
        this.modalEl.addClass('ap', 'ap-modal');
        this.titleEl.setText(tr('Share or export', '分享或导出'));

        const form = contentEl.createDiv({ cls: 'jws-form-row' });
        const startInput = field(form, tr('Start date', '开始日期')).createEl('input', { attr: { type: 'date', value: this.start.format('YYYY-MM-DD') } });
        const endInput = field(form, tr('End date', '结束日期')).createEl('input', { attr: { type: 'date', value: this.end.format('YYYY-MM-DD') } });

        const preview = contentEl.createEl('textarea', { cls: 'jws-share-preview' });
        preview.readOnly = true;

        const updatePreview = () => {
            const start = moment(startInput.value, 'YYYY-MM-DD');
            const end = moment(endInput.value, 'YYYY-MM-DD');
            preview.value = this.buildShareText(start, end);
        };

        startInput.onchange = updatePreview;
        endInput.onchange = updatePreview;
        updatePreview();

        const actions = contentEl.createDiv({ cls: 'ap-modal-foot' });
        actions.createDiv({ cls: 'ap-foot-note', text: tr('Text for a chat message, an image, a pay note, or a calendar file.', '可以导出聊天用的文字、图片、工资笔记或日历文件。') });
        const closeBtn = actions.createEl('button', { text: tr('Close', '关闭') });
        const noteBtn = actions.createEl('button', { text: tr('Save pay note', '存工资笔记'), attr: { 'aria-label': tr('Save a note with every shift and the pay for this range, to compare with your payslip', '把这段时间的每个班次和工资存成笔记，方便对照工资条') } });
        const icsBtn = actions.createEl('button', { text: tr('Export .ics', '导出 .ics'), attr: { 'aria-label': tr('Save a calendar file for Google Calendar, Outlook or your phone', '存成日历文件，导入 Google 日历、Outlook 或手机') } });
        const imageBtn = actions.createEl('button', { text: tr('Download PNG', '下载 PNG') });
        const copyBtn = actions.createEl('button', { text: tr('Copy text', '复制文字'), cls: 'mod-cta' });

        const range = (): { start: Moment, end: Moment } | null => {
            const start = moment(startInput.value, 'YYYY-MM-DD');
            const end = moment(endInput.value, 'YYYY-MM-DD');
            if (!start.isValid() || !end.isValid() || end.isBefore(start, 'day')) {
                new Notice(tr('Pick a valid date range first.', '请先选有效的日期范围。'));
                return null;
            }
            return { start, end };
        };
        noteBtn.onClickEvent(async () => {
            const r = range();
            if (!r) return;
            const shifts = this.getShifts(r.start, r.end);
            // Sample shifts are left out before the total, so the real shifts keep their overtime.
            const real = shifts.filter(shift => !shift.isSample);
            await this.plugin.savePayNote(real, r.start.format('YYYY-MM-DD'), r.end.format('YYYY-MM-DD'), this.calculateTotal(r.start, r.end, shift => !shift.isSample));
            this.close();
        });
        icsBtn.onClickEvent(async () => {
            const r = range();
            if (!r) return;
            await this.plugin.exportIcs(this.getShifts(r.start, r.end), r.start.format('YYYY-MM-DD'), r.end.format('YYYY-MM-DD'));
        });

        copyBtn.onClickEvent(async () => {
            await this.copyText(preview.value);
            new Notice(tr('Schedule text copied.', '已复制排班文字。'));
        });

        imageBtn.onClickEvent(async () => {
            const start = moment(startInput.value, 'YYYY-MM-DD');
            const end = moment(endInput.value, 'YYYY-MM-DD');
            await this.downloadImage(this.buildShareText(start, end), start, end);
        });

        closeBtn.onClickEvent(() => this.close());
    }

    private buildShareText(start: Moment, end: Moment): string {
        if (!start.isValid() || !end.isValid()) {
            return tr('Invalid date range.', '日期范围无效。');
        }

        if (end.isBefore(start, 'day')) {
            return tr('End date must be after start date.', '结束日期要晚于开始日期。');
        }

        const shifts = this.getShifts(start, end);
        const totalHours = shifts.reduce((sum, shift) => sum + (shift.calculatedHours || 0), 0);
        const totalWage = this.calculateTotal(start, end);
        const lines = [
            `Shifts ${start.format('YYYY/MM/DD')} - ${end.format('YYYY/MM/DD')}`,
            `Total ${Math.round(totalHours * 10) / 10}h / estimated wage ¥${totalWage.toLocaleString()}`,
            ''
        ];

        if (shifts.length === 0) {
            lines.push('No shifts');
            return lines.join('\n');
        }

        const grouped: { [date: string]: Shift[] } = {};
        shifts.forEach(shift => {
            grouped[shift.date] = grouped[shift.date] || [];
            grouped[shift.date].push(shift);
        });

        Object.keys(grouped).sort().forEach(date => {
            lines.push(`${moment(date).format('MM/DD ddd')}`);
            grouped[date]
                .sort((a, b) => a.startTime.localeCompare(b.startTime))
                .forEach(shift => {
                    const label = shift.isPaidLeave
                        ? `Paid leave ${shift.storeName}`
                        : `${shift.startTime}-${shift.endTime} ${shift.storeName}`;
                    lines.push(`  ${label} (${shift.calculatedHours}h / ¥${Number(shift.calculatedWage || 0).toLocaleString()})`);
                });
        });

        return lines.join('\n');
    }

    private async copyText(text: string) {
        await navigator.clipboard.writeText(text);
    }

    private async downloadImage(text: string, start: Moment, end: Moment) {
        const lines = text.split('\n');
        const width = 900;
        const height = Math.max(260, 122 + lines.length * 30);
        const escapedLines = lines.map((line, index) => {
            const y = 72 + index * 30;
            const weight = index === 0 ? '700' : '500';
            const size = index === 0 ? '28' : '20';
            return `<text x="48" y="${y}" font-size="${size}" font-weight="${weight}" fill="#172033">${this.escapeXml(line || ' ')}</text>`;
        }).join('');
        const svg = [
            `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
            '<rect width="100%" height="100%" rx="28" fill="#f8fafc"/>',
            '<rect x="24" y="24" width="852" height="' + (height - 48) + '" rx="22" fill="#ffffff" stroke="#d8dee8"/>',
            '<text x="48" y="42" font-size="14" font-weight="700" fill="#667085">Japan Work Secretary</text>',
            escapedLines,
            '</svg>'
        ].join('');

        const fileStem = `schedule_${start.format('YYYYMMDD')}_${end.format('YYYYMMDD')}`;
        const svgBlob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });

        try {
            const pngBlob = await this.svgBlobToPng(svgBlob, width, height);
            this.downloadBlob(pngBlob, `${fileStem}.png`);
            new Notice(tr('Schedule image exported.', '已导出排班图片。'));
        } catch (error) {
            console.error('PNG export failed; falling back to SVG.', error);
            this.downloadBlob(svgBlob, `${fileStem}.svg`);
            new Notice(tr('PNG export failed; SVG image exported instead.', 'PNG 导出失败，改为导出 SVG。'));
        }
    }

    private svgBlobToPng(svgBlob: Blob, width: number, height: number): Promise<Blob> {
        return new Promise((resolve, reject) => {
            const url = URL.createObjectURL(svgBlob);
            const img = new Image();
            img.onload = () => {
                const canvas = createEl('canvas');
                canvas.width = width;
                canvas.height = height;
                const ctx = canvas.getContext('2d');
                if (!ctx) {
                    URL.revokeObjectURL(url);
                    reject(new Error('Canvas is unavailable.'));
                    return;
                }

                ctx.fillStyle = '#ffffff';
                ctx.fillRect(0, 0, width, height);
                ctx.drawImage(img, 0, 0);
                canvas.toBlob(blob => {
                    URL.revokeObjectURL(url);
                    if (blob) resolve(blob);
                    else reject(new Error('Canvas export failed.'));
                }, 'image/png');
            };
            img.onerror = () => {
                URL.revokeObjectURL(url);
                reject(new Error('SVG render failed.'));
            };
            img.src = url;
        });
    }

    private downloadBlob(blob: Blob, fileName: string) {
        const url = URL.createObjectURL(blob);
        const link = createEl('a');
        link.href = url;
        link.download = fileName;
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    private escapeXml(value: string): string {
        return value
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&apos;');
    }

    onClose() {
        this.contentEl.empty();
    }
}

/**
 * Deleting takes a second click within four seconds, like the rest of the plugin,
 * instead of a browser dialog.
 */
function armDelete(button: HTMLElement, label: string, onDelete: () => Promise<void>) {
    let armed = false;
    button.setAttr('aria-label', label);
    button.onClickEvent(() => {
        if (!armed) {
            armed = true;
            button.addClass('is-armed');
            button.setAttr('aria-label', 'Click again to delete');
            window.setTimeout(() => { armed = false; button.removeClass('is-armed'); button.setAttr('aria-label', label); }, 4000);
            return;
        }
        void onDelete();
    });
}

// ─── Shift modals ─────────────────────────────────────────────────────────────

/** Shared look for the plugin's modals: own class, the glass sheet, title in the header. */
function prepareModal(modal: Modal, plugin: JapanWorkSecretaryPlugin, title: string) {
    modal.modalEl.addClass('jws-modal');
    modal.modalEl.addClass('ap', 'ap-modal');
    modal.titleEl.setText(title);
}

function field(parent: HTMLElement, label: string): HTMLElement {
    const group = parent.createDiv({ cls: 'jws-field' });
    group.createEl('label', { text: label });
    return group;
}

interface BreakEntry { minutes?: number; confirmed: boolean }

/** Break minutes, and whether they are what was actually taken. Returns a reader for the current entry. */
interface BreakReader { (): BreakEntry; setMinutes(minutes?: number): void }

function breakField(parent: HTMLElement, initial: BreakEntry, onChange: () => void): BreakReader {
    const row = field(parent, tr('Break', '休息')).createDiv({ cls: 'jws-break-row' });
    const input = row.createEl('input', { cls: 'ap-num', attr: { type: 'number', min: '0', step: '5', placeholder: tr('min', '分钟'), 'aria-label': tr('Break in minutes', '休息分钟数') } });
    if (initial.minutes !== undefined) input.value = String(initial.minutes);
    let confirmed = initial.confirmed;
    const seg = row.createDiv({ cls: 'ap-seg' });
    const buttons = [false, true].map(value => {
        const button = seg.createEl('button', { text: value ? tr('Confirmed', '已确认') : tr('Not confirmed', '未确认') });
        button.onClickEvent(() => { confirmed = value; paint(); onChange(); });
        return button;
    });
    const paint = () => buttons.forEach((button, i) => {
        const on = (i === 1) === confirmed;
        button.toggleClass('is-active', on);
        button.setAttr('aria-pressed', String(on));
    });
    paint();
    input.addEventListener('input', onChange);
    const read = (() => ({ minutes: input.value.trim() === '' ? undefined : Math.max(0, Number(input.value) || 0), confirmed })) as BreakReader;
    read.setMinutes = minutes => { input.value = minutes === undefined ? '' : String(minutes); };
    return read;
}

/** The store's name as it appears in the store menu, for a name or alias saved on a shift. */
function findStoreName(plugin: JapanWorkSecretaryPlugin, name: string): string {
    const store = normalizeStoreConfigs(plugin.settings.storeConfigs).find(s => s.name === name || s.aliases.includes(name));
    return store?.name ?? name;
}

class EditShiftModal extends Modal {
    private shift: Shift;
    private plugin: JapanWorkSecretaryPlugin;
    private onSave: () => void;

    /** `replaces`: the shift is one day of this weekly rule and joins the records only when it is saved. */
    constructor(app: App, shift: Shift, plugin: JapanWorkSecretaryPlugin, onSave: () => void, private replaces?: RecurringShift) {
        super(app);
        this.shift = shift;
        this.plugin = plugin;
        this.onSave = onSave;
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.empty();
        prepareModal(this, this.plugin, tr('Edit shift', '编辑班次'));

        const form = contentEl.createDiv({ cls: 'jws-form' });
        // What the form shows is what is saved: a 24:00 start shows as 00:00 on the next date.
        const shown = shiftForFields(this.shift.date, this.shift.startTime, this.shift.endTime);
        const dateInput = field(form, tr('Date', '日期')).createEl('input', { attr: { type: 'date', value: shown.date } });
        const timeRow = form.createDiv({ cls: 'jws-form-row' });
        const startInput = field(timeRow, tr('Start', '开始')).createEl('input', { attr: { type: 'time', value: shown.start } });
        const endInput = field(timeRow, tr('End', '结束')).createEl('input', { attr: { type: 'time', value: shown.end } });
        const storeSelect = field(form, tr('Store', '店铺')).createEl('select', { cls: 'dropdown' });
        const storeNames = normalizeStoreConfigs(this.plugin.settings.storeConfigs).map(store => store.name);
        // A store that is no longer in settings (or the sample store) stays selected instead of falling back to the first one.
        (storeNames.includes(this.shift.storeName) ? storeNames : [this.shift.storeName, ...storeNames]).forEach(name => {
            const opt = storeSelect.createEl('option', { text: name });
            opt.value = name;
            if (name === this.shift.storeName) opt.selected = true;
        });

        const readBreak = this.shift.isPaidLeave ? null : breakField(form, { minutes: this.shift.breakMinutes, confirmed: this.shift.breakConfirmed ?? this.shift.breakMinutes !== undefined }, () => updatePreview());

        // The day's commuting allowance stays with an earlier shift at the same store.
        const ownIds = [this.shift.id, this.replaces && buildRecurringInstanceId(this.replaces.id, this.shift.date)];
        const commutingPaid = (date: string, start: string, store: string) => commutingAlreadyPaid(
            shiftsAround(this.plugin.shiftData, this.plugin.settings, date).filter(s => !ownIds.includes(s.id) && s.startTime < start), this.plugin.settings, date, store);

        const preview = contentEl.createDiv({ cls: 'ap-card is-flat jws-preview' });
        const updatePreview = () => {
            const calculator = new WageCalculator(this.plugin.settings);
            const pause = readBreak?.();
            const times = timesFromFields(startInput.value, endInput.value, this.shift);
            const res = calculator.calculateShiftWage(dateInput.value, times.start, times.end, this.shift.isPaidLeave, pause ? pause.minutes : this.shift.breakMinutes, storeSelect.value, pause?.confirmed, commutingPaid(dateInput.value, times.start, storeSelect.value));
            renderWagePreview(preview, res);
        };
        updatePreview();
        [dateInput, startInput, endInput].forEach(el => el.oninput = updatePreview);
        storeSelect.onchange = () => { updatePreview(); updateSyncNote(); };
        // A sample moved to one of the user's own stores is a real shift from then on.
        const staysSample = () => !!this.shift.isSample && !knowsStore(this.plugin.settings, storeSelect.value);

        const foot = contentEl.createDiv({ cls: 'ap-modal-foot' });
        const syncNote = this.plugin.calendarSyncOn() ? foot.createDiv({ cls: 'ap-foot-note' }) : null;
        const updateSyncNote = () => syncNote?.setText(!staysSample() ? tr('Saving also updates the calendar event.', '保存时会同时更新日历事件。') : '');
        updateSyncNote();
        const cancelBtn = foot.createEl('button', { text: tr('Cancel', '取消') });
        cancelBtn.onClickEvent(() => this.close());
        const saveBtn = foot.createEl('button', { text: tr('Save', '保存'), cls: 'mod-cta' });
        saveBtn.onClickEvent(async () => {
            if (!this.plugin.ensureScheduleMutationAllowed()) return;
            const missing = shiftFormProblem(dateInput.value, startInput.value, endInput.value);
            if (missing) {
                new Notice(missing === 'date' ? tr('Pick a date first.', '先选日期。') : tr('Fill in the start and end time.', '填上开始和结束时间。'));
                return;
            }
            const times = timesFromFields(startInput.value, endInput.value, this.shift);
            const pause = readBreak?.();
            // A shift at a store no longer in settings keeps the pay it was saved with: its rate is gone, so it is
            // never worked out again from another store's rate. Only its note-like fields can change here.
            const keepsPay = !knowsStore(this.plugin.settings, storeSelect.value) && this.shift.calculatedWage > 0;
            if (keepsPay) {
                const same = times.start === this.shift.startTime && times.end === this.shift.endTime && dateInput.value === this.shift.date
                    && (!pause || (pause.minutes === this.shift.breakMinutes && pause.confirmed === (this.shift.breakConfirmed ?? this.shift.breakMinutes !== undefined)));
                if (!same) {
                    new Notice(tr(`${storeSelect.value} is no longer in settings, so its pay cannot be worked out again. Add the store back under Stores and hourly rates to change this shift's date, times or break.`, `${storeSelect.value} 已不在设置里，没法重算工资。要改这个班的日期、时间或休息，请先在“店铺和时薪”里加回这家店。`), 10000);
                    return;
                }
            }
            const replacedRule = this.replaces;
            if (this.replaces) {
                const skipped = this.replaces.exceptions ??= [];
                if (!skipped.includes(this.shift.date)) skipped.push(this.shift.date);
                const replacedId = buildRecurringInstanceId(this.replaces.id, this.shift.date);
                if (this.plugin.hasShiftCalendarRecord(replacedId)) this.shift.replaces = replacedId;
                this.plugin.shiftData.shifts.push(this.shift);
                this.replaces = undefined;
            }
            // Deleted on another device while it was open here: saving it is the later choice.
            else if (!this.plugin.shiftData.shifts.includes(this.shift)) this.plugin.shiftData.shifts.push(this.shift);
            this.shift.date = dateInput.value;
            this.shift.startTime = times.start;
            this.shift.endTime = times.end;
            this.shift.storeName = storeSelect.value;
            if (!staysSample()) delete this.shift.isSample;
            if (pause) {
                this.shift.breakMinutes = pause.minutes;
                this.shift.breakConfirmed = pause.confirmed;
            }

            if (!keepsPay) {
                const calculator = new WageCalculator(this.plugin.settings);
                const res = calculator.calculateShiftWage(this.shift.date, this.shift.startTime, this.shift.endTime, this.shift.isPaidLeave, this.shift.breakMinutes, this.shift.storeName, this.shift.breakConfirmed, commutingPaid(this.shift.date, this.shift.startTime, this.shift.storeName));
                this.shift.calculatedHours = res.totalHours;
                this.shift.calculatedWage = res.wageAmount;
            }

            await this.plugin.saveDataStore();
            new Notice(tr('Shift updated.', '班次已更新。'));

            // Calendar sync uses macOS Calendar; elsewhere the shift is only saved.
            if (!this.shift.isSample && this.plugin.calendarSyncOn()) {
                try {
                    await this.plugin.syncShiftToCalendar(this.shift);
                    new Notice(tr('Synced to calendar.', '已同步到日历。'));
                } catch (e) {
                    new Notice(tr(`Calendar sync failed: ${errorMessage(e)}`, `日历同步失败：${errorMessage(e)}`));
                }
            }

            this.close();
            this.onSave();
            // The weekly event of that day is replaced by this shift's own.
            if (replacedRule && await this.plugin.syncChangedRule(replacedRule.id)) this.onSave();
        });
    }

    onClose() {
        this.contentEl.empty();
    }
}

function renderWagePreview(el: HTMLElement, res: WageResult) {
    const wage = res.wageAmount;
    const hours = res.totalHours;
    el.empty();
    const left = el.createDiv();
    left.createDiv({ cls: 'ap-cap', text: tr('Estimated wage', '预计工资') });
    left.createDiv({ cls: 'jws-preview-value ap-num', text: `¥${wage.toLocaleString()}` });
    const right = el.createDiv({ cls: 'jws-preview-right' });
    right.createDiv({ cls: 'ap-cap', text: tr('Hours', '工时') });
    right.createDiv({ cls: 'jws-preview-value ap-num', text: `${hours} h` });
    if (res.ifBreak) el.createDiv({ cls: 'ap-cap jws-break-unconfirmed', text: breakUnconfirmedText(res.ifBreak) });
}

class QuickAddShiftModal extends Modal {
    private date: string;
    private plugin: JapanWorkSecretaryPlugin;
    private onSave: () => void;
    private getShifts?: (start: Moment, end: Moment) => Shift[];

    constructor(app: App, date: string, plugin: JapanWorkSecretaryPlugin, onSave: () => void, getShifts?: (start: Moment, end: Moment) => Shift[]) {
        super(app);
        this.date = date;
        this.plugin = plugin;
        this.onSave = onSave;
        this.getShifts = getShifts;
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.empty();
        prepareModal(this, this.plugin, tr('Add shift', '记一班'));
        const kicker = contentEl.createDiv({ cls: 'ap-modal-kicker' });
        const paintKicker = () => kicker.setText(moment(this.date).format(tr('dddd, MMM D YYYY', 'YYYY年M月D日 dddd')));
        paintKicker();

        // The shifts this person works most, one tap each: store, times and break filled in.
        const known = (rows: ShiftPattern[]) => rows.filter(p => knowsStore(this.plugin.settings, p.storeName));
        const patterns = known(recentPatterns(this.plugin.shiftData.shifts, 12)).slice(0, 4);
        // The form starts from what is usually worked on this weekday, else from the most worked shift.
        const weekday = moment(this.date).day();
        const usual = known(recentPatterns(this.plugin.shiftData.shifts.filter(s => moment(s.date).day() === weekday), 12))[0] ?? patterns[0];
        const chips = patterns.length > 0 ? contentEl.createDiv({ cls: 'jws-quick-chips', attr: { role: 'group', 'aria-label': tr('Usual shifts', '常用班次') } }) : null;

        const form = contentEl.createDiv({ cls: 'jws-form' });
        // The day picked; a usual shift starting at 24:00 fills in the next date's 00:00, so the form shows what is saved.
        const picked = this.date;
        const first = usual ? shiftForFields(picked, usual.startTime, usual.endTime) : { date: picked, start: '17:00', end: '22:00' };
        this.date = first.date;
        const dateInput = field(form, tr('Date', '日期')).createEl('input', { attr: { type: 'date', value: first.date } });
        const timeRow = form.createDiv({ cls: 'jws-form-row' });
        const startInput = field(timeRow, tr('Start', '开始')).createEl('input', { attr: { type: 'time', value: first.start } });
        const endInput = field(timeRow, tr('End', '结束')).createEl('input', { attr: { type: 'time', value: first.end } });
        let chosen = picked;
        const storeSelect = field(form, tr('Store', '店铺')).createEl('select', { cls: 'dropdown' });
        normalizeStoreConfigs(this.plugin.settings.storeConfigs).forEach(store => {
            const opt = storeSelect.createEl('option', { text: store.name });
            opt.value = store.name;
        });
        if (usual) storeSelect.value = findStoreName(this.plugin, usual.storeName);
        const readBreak = breakField(form, { minutes: usual?.breakMinutes, confirmed: false }, () => updatePreview());

        const chipButtons: HTMLButtonElement[] = [];
        const paintChips = () => chipButtons.forEach((button, i) => {
            const p = patterns[i];
            const on = startInput.value === timeForField(p.startTime) && endInput.value === timeForField(p.endTime) && storeSelect.value === findStoreName(this.plugin, p.storeName) && readBreak().minutes === p.breakMinutes;
            button.toggleClass('is-active', on);
            button.setAttr('aria-pressed', String(on));
        });
        patterns.forEach(p => {
            if (!chips) return;
            const button = chips.createEl('button', { cls: `jws-quick-chip ${getStoreColorClass(this.plugin.settings, p.storeName)}`, attr: { title: `${p.storeName} ${p.startTime}–${p.endTime}${p.breakMinutes ? ` · ${tr(`${p.breakMinutes} min break`, `休息 ${p.breakMinutes} 分钟`)}` : ''}` } });
            button.createSpan({ cls: 'jws-store-swatch' });
            button.createSpan({ cls: 'jws-quick-store', text: getStoreShortName(this.plugin.settings, p.storeName) });
            button.createSpan({ cls: 'jws-quick-time ap-num', text: `${shortTime(p.startTime)}–${shortTime(p.endTime)}` });
            button.onClickEvent(() => {
                const f = shiftForFields(chosen, p.startTime, p.endTime);
                startInput.value = f.start;
                endInput.value = f.end;
                if (f.date !== dateInput.value) { dateInput.value = f.date; this.date = f.date; paintKicker(); }
                storeSelect.value = findStoreName(this.plugin, p.storeName);
                readBreak.setMinutes(p.breakMinutes);
                updatePreview();
                saveBtn?.focus();
            });
            chipButtons.push(button);
        });
        dateInput.addEventListener('change', () => {
            if (!moment(dateInput.value, 'YYYY-MM-DD', true).isValid()) return;
            this.date = dateInput.value;
            chosen = dateInput.value;
            paintKicker();
            updatePreview();
        });

        const preview = contentEl.createDiv({ cls: 'ap-card is-flat jws-preview' });
        const check = contentEl.createDiv({ cls: 'ap-notice jws-peak-check' });
        let saveBtn: HTMLButtonElement | null = null;

        // Show what this shift does to the busiest 7 days before it is saved.
        const updatePreview = () => {
            const calculator = new WageCalculator(this.plugin.settings);
            const pause = readBreak();
            const around = shiftsAround(this.plugin.shiftData, this.plugin.settings, this.date);
            const times = timesFromFields(startInput.value, endInput.value);
            const res = calculator.calculateShiftWage(this.date, times.start, times.end, false, pause.minutes, storeSelect.value, pause.confirmed, commutingAlreadyPaid(around, this.plugin.settings, this.date, storeSelect.value));
            renderWagePreview(preview, res);

            if (!this.getShifts) {
                check.hide();
                return;
            }
            const anchor = moment(this.date, 'YYYY-MM-DD');
            const tracker = new HoursTracker(parseVacationPeriods(this.plugin.settings.vacationPeriods || []));
            // Split at midnight, from the day before the earliest week, as the time card and the hours sheet count.
            // A night shift is also worked the next day, whose own seven days reach one day further.
            const existing = this.getShifts(anchor.clone().subtract(7, 'days'), anchor.clone().add(7, 'days')).flatMap(splitByDay);
            const candidate = { id: 'candidate', date: this.date, startTime: times.start, endTime: times.end, storeName: storeSelect.value, calculatedHours: res.totalHours, calculatedWage: res.wageAmount } as Shift;
            const pieces = splitByDay(candidate);
            const withCandidate = [...existing, ...pieces];
            const result = tracker.checkPeakAroundDates(withCandidate, pieces.map(piece => piece.date));
            // The whole day with this shift, other shifts that day included.
            const dayTotal = Math.round(workedHours(withCandidate.filter(s => s.date === this.date)) * 100) / 100;
            const nextDayOver = tracker.findVacationDaysOverLimit(withCandidate).find(day => day.date !== this.date && pieces.some(piece => piece.date === day.date));
            const range = `${moment(result.peakWindowStart).format('M/D')}–${moment(result.peakWindowEnd).format('M/D')}`;
            check.empty();
            check.removeClass('is-good', 'is-warn', 'is-danger');
            const text = check.createDiv();
            const vacationDay = tracker.isVacationDay(this.date);
            const nightOver = isOverlongVacationNight(candidate, tracker);
            const showWeek = !vacationDay || (result.mixesVacation && (nightOver || dayTotal <= 8));
            let danger = result.isOverLimit || nightOver || !!nextDayOver;
            if (result.isOverLimit) {
                text.createEl('strong', { text: tr(`This makes ${result.totalHoursLast7Days} h in ${range}.`, `这样 ${range} 共 ${result.totalHoursLast7Days} 小时。`) });
                text.appendText(tr(' That is over 28 h in 7 days. ', '这样 7 天内会超过 28 小时。'));
            } else if (vacationDay && dayTotal > 8) {
                danger = true;
                text.createDiv({ text: tr(`Long-break day: ${dayTotal} h that day is over 8 h.`, `长假日：当天共 ${dayTotal} 小时，超过 8 小时。`, `長期休業中のこの日の勤務時間は合計${dayTotal}時間で、8時間を超えています。`) });
            } else if (!showWeek && !nightOver) {
                text.appendText(tr('Long-break day: up to 8 h per day.', '长假日：每天最多 8 小时。'));
            }
            if (!result.isOverLimit && showWeek) {
                text.appendText(tr(
                    `Busiest 7 days with this shift: ${formatHMWords(result.totalHoursLast7Days, false)} in ${range} (${formatHMWords(result.remainingHours, false)} left). `,
                    `加上这班，最忙的 7 天（${range}）共 ${formatHMWords(result.totalHoursLast7Days, true)}，还剩 ${formatHMWords(result.remainingHours, true)}。`,
                    `この勤務を含めると、勤務時間が最も長い7日間（${range}）の合計は${formatHM(result.totalHoursLast7Days)}です（残り${formatHM(result.remainingHours)}）。`
                ));
            }
            if (result.mixesVacation && (result.isOverLimit || showWeek)) appendMixedWeekNote(text);
            if (nightOver) text.createDiv({ text: vacationNightWarning(candidate.calculatedHours) });
            if (nextDayOver) {
                const next = moment(nextDayOver.date).format('M/D');
                text.createDiv({ text: tr(`Long-break day ${next}: ${nextDayOver.hours} h that day is over 8 h.`, `长假日 ${next}：当天共 ${nextDayOver.hours} 小时，超过 8 小时。`, `長期休業中の${next}の勤務時間は合計${nextDayOver.hours}時間で、8時間を超えています。`) });
            }
            check.addClass(danger ? 'is-danger' : showWeek && result.totalHoursLast7Days / 28 >= 0.85 ? 'is-warn' : 'is-good');
            saveBtn?.setText(result.isOverLimit ? tr('Save anyway', '仍然保存') : tr('Save', '保存'));
            paintChips();
        };

        const foot = contentEl.createDiv({ cls: 'ap-modal-foot' });
        if (this.plugin.calendarSyncOn()) {
            const calendar = this.plugin.settings.calendarName.trim() || 'Work';
            foot.createDiv({ cls: 'ap-foot-note', text: tr(`Saving also adds it to “${calendar}” in macOS Calendar.`, `保存后也会写入 macOS 日历“${calendar}”。`) });
        } else if (Platform.isMacOS) {
            foot.createDiv({ cls: 'ap-foot-note', text: tr('Saved in your vault only. Settings can add shifts to macOS Calendar.', '只存在库里。设置里可以打开写入 macOS 日历。') });
        }
        const cancelBtn = foot.createEl('button', { text: tr('Cancel', '取消') });
        cancelBtn.onClickEvent(() => this.close());
        saveBtn = foot.createEl('button', { text: tr('Save', '保存'), cls: 'mod-cta' });
        updatePreview();
        [startInput, endInput].forEach(el => el.oninput = updatePreview);
        storeSelect.onchange = updatePreview;

        saveBtn.onClickEvent(async () => {
            if (!this.plugin.ensureScheduleMutationAllowed()) return;
            const { start, end } = timesFromFields(startInput.value, endInput.value);
            // An emptied date or time is not saved as the last one shown.
            const missing = shiftFormProblem(dateInput.value, startInput.value, endInput.value);
            if (missing) {
                new Notice(missing === 'date' ? tr('Pick a date first.', '先选日期。') : tr('Fill in the start and end time.', '填上开始和结束时间。'));
                return;
            }
            this.date = dateInput.value;

            const around = shiftsAround(this.plugin.shiftData, this.plugin.settings, this.date);
            const [clash] = overlappingShifts(around, { date: this.date, startTime: start, endTime: end });
            if (clash) {
                new Notice(overlapText(clash));
                return;
            }

            const calculator = new WageCalculator(this.plugin.settings);
            const pause = readBreak();
            const res = calculator.calculateShiftWage(this.date, start, end, false, pause.minutes, storeSelect.value, pause.confirmed, commutingAlreadyPaid(around, this.plugin.settings, this.date, storeSelect.value));

            const newShift = {
                breakMinutes: pause.minutes,
                breakConfirmed: pause.confirmed,
                id: crypto.randomUUID(),
                date: this.date,
                startTime: start,
                endTime: end,
                storeName: storeSelect.value,
                calculatedHours: res.totalHours,
                calculatedWage: res.wageAmount,
                isPaidLeave: false,
                isSynced: false
            };

            this.plugin.shiftData.shifts.push(newShift);
            await this.plugin.saveDataStore();
            new Notice(tr('Shift added.', '已记一班。'));

            // Calendar sync uses macOS Calendar; elsewhere the shift is only saved.
            if (this.plugin.calendarSyncOn()) {
                try {
                    await this.plugin.syncShiftToCalendar(newShift);
                    new Notice(tr('Synced to calendar.', '已同步到日历。'));
                } catch (e) {
                    new Notice(tr(`Calendar sync failed: ${errorMessage(e)}`, `日历同步失败：${errorMessage(e)}`));
                }
            }

            this.close();
            this.onSave();
        });
    }

    onClose() {
        this.contentEl.empty();
    }
}
