import { App, Modal } from 'obsidian';
import { tr } from './i18n';
import type JapanWorkSecretaryPlugin from './main';
import { ParsedShiftDraft, isRosterNameMatch, sameMomentKey, shiftTimeProblem, splitRosterNames } from './aiParser';
import { Shift, normalizeStoreConfigs } from './data';
import { isOverlongVacationNight, splitByDay } from './declaration';
import { HoursTracker, parseVacationPeriods } from './hoursTracker';
import { commutingAlreadyPaid, expandShiftsInRange, overlappingShifts, sameStore, shiftsAround } from './shiftRange';
import { moment } from './time';
import { WageCalculator } from './wageCalculator';
import { breakUnconfirmedText } from './ruleNotes';

interface ReviewRow extends ParsedShiftDraft {
    keep: boolean;
}

/** Same date, times and store as a shift that is already saved. */
export function isDuplicateShift(existing: Shift[], draft: ParsedShiftDraft): boolean {
    const key = sameMomentKey(draft);
    return existing.some(s => s.storeName === draft.storeName && ((s.date === draft.date && s.startTime === draft.startTime && s.endTime === draft.endTime) || sameMomentKey(s) === key));
}

/**
 * With roster names set, a row is the user's when the name read for it is one of them. A row the model
 * returned without a name is kept, since it was asked for the user's shifts only. Without names, every row is.
 */
export function isOwnRow(draft: ParsedShiftDraft, names: string[]): boolean {
    if (!names.length || !draft.matchedName) return true;
    return isRosterNameMatch(draft.matchedName, names);
}

/** The notice when nothing was read. With roster names set, it points at the name setting, the usual cause. */
export function noShiftsMessage(names: string[]): string {
    if (!names.length) return tr('No shifts found.', '没有找到班次。');
    return tr(`No shifts found for ${names.join(', ')}. Check that “My name on the roster” is written the way the roster writes it.`, `没有找到 ${names.join('、')} 的班次。看一下“我在班表上的名字”是否和班表上的写法一样。`);
}

/** The shift a new one runs into, as the form's notice and the roster check name it. */
export function overlapText(other: Pick<Shift, 'date' | 'startTime' | 'endTime' | 'storeName'>): string {
    const which = `${moment(other.date, 'YYYY-MM-DD').format('M/D')} ${other.startTime}–${other.endTime} ${other.storeName}`;
    return tr(`Overlaps ${which}`, `和 ${which} 时间重叠`, `${which} と時間が重なっています`);
}

/** Rows that start ticked: the user's own, with times that make a real shift, and not already saved. */
export function initialKeep(existing: Shift[], draft: ParsedShiftDraft, names: string[]): boolean {
    return isOwnRow(draft, names) && !shiftTimeProblem(draft) && !isDuplicateShift(existing, draft);
}

/**
 * Shows what the AI read before anything is saved. Each row can be corrected or
 * left out; duplicates and rows that overlap a saved shift at the same store start
 * unticked, and rows that would break the 28-hour or vacation 8-hour rule are marked.
 */
export class ShiftReviewModal extends Modal {
    private rows: ReviewRow[];
    private saved = false;
    private names: string[];

    constructor(app: App, private plugin: JapanWorkSecretaryPlugin, drafts: ParsedShiftDraft[], private source: string, private onConfirm: (drafts: ParsedShiftDraft[]) => Promise<void>) {
        super(app);
        this.names = splitRosterNames(plugin.settings.rosterNames);
        this.rows = drafts.map(draft => ({ ...draft, keep: initialKeep(plugin.shiftData.shifts, draft, this.names) }));
        // A roster read again after its times changed: which of the two is right is the user's call.
        for (const row of this.rows) if (this.overlapsSaved(row).some(s => sameStore(plugin.settings, s.storeName, row.storeName))) row.keep = false;
    }

    /** Saved and weekly shifts this row runs into, apart from the ones it repeats. */
    private overlapsSaved(row: ParsedShiftDraft): Shift[] {
        const around = shiftsAround(this.plugin.shiftData, this.plugin.settings, row.date);
        return isDuplicateShift(around, row) ? [] : overlappingShifts(around, row);
    }

    /** The shifts within a week of any of these dates, weekly ones included. A row with a misread year does not stretch the range. */
    private shiftsNear(dates: string[], kept: Shift[]): Shift[] {
        const data = { shifts: [...this.plugin.shiftData.shifts, ...kept], recurringShifts: this.plugin.shiftData.recurringShifts };
        const ranges: { start: string; end: string }[] = [];
        for (const date of [...new Set(dates)].sort()) {
            const start = moment(date, 'YYYY-MM-DD').subtract(7, 'days').format('YYYY-MM-DD');
            const end = moment(date, 'YYYY-MM-DD').add(7, 'days').format('YYYY-MM-DD');
            const last = ranges[ranges.length - 1];
            if (last && start <= last.end) last.end = end;
            else ranges.push({ start, end });
        }
        return ranges.flatMap(range => expandShiftsInRange(data, this.plugin.settings, moment(range.start), moment(range.end)));
    }

    onOpen() {
        this.modalEl.addClass('jws-modal', 'jws-review-modal');
        this.modalEl.addClass('ap', 'ap-modal');
        this.setTitle(tr('Check shifts before saving', '保存前核对班次'));
        this.render();
    }

    private render() {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.createDiv({ cls: 'ap-modal-kicker', text: tr(`Read from ${this.source}. Fix anything the AI got wrong, then save.`, `读自${this.source}。AI 读错的地方改好再保存。`) });

        const calculator = new WageCalculator(this.plugin.settings);
        const tracker = new HoursTracker(parseVacationPeriods(this.plugin.settings.vacationPeriods));
        const stores = normalizeStoreConfigs(this.plugin.settings.storeConfigs).map(store => store.name);
        const kept = this.rows.filter(row => row.keep);
        const asShift = (row: ReviewRow): Shift => {
            const wage = calculator.calculateShiftWage(row.date, row.startTime, row.endTime, false, undefined, row.storeName);
            return { id: `draft-${this.rows.indexOf(row)}`, date: row.date, startTime: row.startTime, endTime: row.endTime, storeName: row.storeName, breakConfirmed: false, calculatedHours: wage.totalHours, calculatedWage: wage.wageAmount };
        };
        // Split at midnight and with the weekly shifts, as the dashboard counts.
        const withKept = this.shiftsNear(kept.map(row => row.date), kept.map(asShift)).flatMap(splitByDay);
        const vacationOver = new Set(tracker.findVacationDaysOverLimit(withKept).map(day => day.date));

        const list = contentEl.createDiv({ cls: 'jws-review-list' });
        this.rows.forEach(row => {
            const item = list.createDiv({ cls: `jws-review-row${row.keep ? '' : ' is-off'}` });
            const check = item.createEl('input', { attr: { type: 'checkbox', 'aria-label': tr('Save this shift', '保存这个班次') } });
            // Times that cannot be read have no hours or pay to save.
            const problem = shiftTimeProblem(row);
            check.checked = row.keep;
            check.disabled = problem === 'unreadable';
            check.onchange = () => { row.keep = check.checked; this.render(); };

            const fields = item.createDiv({ cls: 'jws-review-fields' });
            const date = fields.createEl('input', { attr: { type: 'date', value: row.date, 'aria-label': tr('Date', '日期') } });
            const start = fields.createEl('input', { attr: { type: 'time', value: row.startTime, 'aria-label': tr('Start', '开始') } });
            const end = fields.createEl('input', { attr: { type: 'time', value: row.endTime, 'aria-label': tr('End', '结束') } });
            const store = fields.createEl('select', { attr: { 'aria-label': tr('Store', '店铺') } });
            const options = stores.includes(row.storeName) ? stores : [row.storeName, ...stores];
            options.forEach(name => {
                const option = store.createEl('option', { text: name });
                option.value = name;
                option.selected = name === row.storeName;
            });
            const commit = () => {
                row.date = date.value || row.date;
                row.startTime = start.value || row.startTime;
                row.endTime = end.value || row.endTime;
                row.storeName = store.value;
                this.render();
            };
            [date, start, end, store].forEach(input => { input.onchange = commit; });

            const info = item.createDiv({ cls: 'jws-review-info' });
            if (row.matchedName) {
                const own = isOwnRow(row, this.names);
                info.createSpan({ cls: own ? 'ap-pill jws-review-name' : 'ap-pill is-warn jws-review-name', text: row.matchedName, attr: { title: `${row.matchedName} · ${own ? tr('name read on the roster', '班表上读到的名字') : tr('not one of your roster names', '不是你设置的名字')}` } });
            }
            if (problem) info.createSpan({ cls: 'ap-pill is-warn jws-review-problem', text: problem === 'empty' ? tr('Start and end are the same', '开始和结束一样') : tr(`Check the times: ${row.startTime}–${row.endTime}`, `核对时间：${row.startTime}–${row.endTime}`) });
            const earlier = this.rows.slice(0, this.rows.indexOf(row)).filter(other => other.keep).map(asShift);
            const sameDay = [...shiftsAround(this.plugin.shiftData, this.plugin.settings, row.date), ...earlier];
            const wage = calculator.calculateShiftWage(row.date, row.startTime, row.endTime, false, undefined, row.storeName, undefined, commutingAlreadyPaid(sameDay, this.plugin.settings, row.date, row.storeName));
            if (problem !== 'unreadable') info.createSpan({ cls: 'ap-num', text: `${wage.totalHours.toFixed(2)} h · ¥${Math.round(wage.wageAmount).toLocaleString()}` });
            if (wage.ifBreak) info.createSpan({ cls: 'ap-pill is-warn ap-num', text: tr(`${wage.ifBreak.totalHours.toFixed(2)} h with break`, `扣休息 ${wage.ifBreak.totalHours.toFixed(2)} 小时`), attr: { title: breakUnconfirmedText(wage.ifBreak) } });
            if (isDuplicateShift(this.plugin.shiftData.shifts, row)) info.createSpan({ cls: 'ap-pill', text: tr('Already saved', '已存在') });
            if (Math.abs(moment(row.date, 'YYYY-MM-DD').diff(moment(), 'days')) > 183) info.createSpan({ cls: 'ap-pill is-warn', text: tr(`Check the year: ${row.date.slice(0, 4)}`, `核对年份：${row.date.slice(0, 4)}`, `年をご確認ください：${row.date.slice(0, 4)}`) });
            const saved = this.overlapsSaved(row);
            const clashes = [...saved, ...overlappingShifts(this.rows.filter(other => other !== row && other.keep && row.keep), row)];
            for (const other of clashes) info.createSpan({ cls: 'ap-pill is-danger', text: overlapText(other) });
            if (!row.keep && saved.some(s => sameStore(this.plugin.settings, s.storeName, row.storeName))) {
                item.addClass('is-clash');
                info.createSpan({ cls: 'ap-cap', text: tr('Not ticked. Tick it to keep both, or change the shift already there.', '没有勾选。两条都要就勾上；时间改了，请去改已有的那条。', 'チェックは外れています。両方残す場合はチェックし、時間の変更なら登録済みの勤務を直してください。') });
            }
            if (row.keep) {
                const shift = asShift(row);
                // A shift of zero hours can have no pieces (24:00–00:00).
                const pieces = splitByDay(shift).map(piece => piece.date);
                const dates = pieces.length ? pieces : [row.date];
                if (dates.some(date => vacationOver.has(date)) || isOverlongVacationNight(shift, tracker)) info.createSpan({ cls: 'ap-pill is-danger', text: tr('Over 8 h that day', '当天超过 8 小时') });
                const peak = tracker.checkPeakAroundDates(withKept, dates);
                if (peak.isOverLimit) {
                    info.createSpan({ cls: 'ap-pill is-danger', text: tr(`${peak.totalHoursLast7Days} h in 7 days`, `7 天 ${peak.totalHoursLast7Days} 小时`) });
                    if (peak.mixesVacation) info.createSpan({ cls: 'ap-pill is-warn', text: tr('Needs checking', '需核实'), attr: { title: tr('Term days and the long vacation in one week; every hour counts toward 28 h.', '学期日和长假在同一周，全部工时都算进 28 小时。') } });
                }
            }
        });

        if (this.rows.length === 0) list.createDiv({ cls: 'ap-muted', text: tr('No shifts were found.', '没有找到班次。') });

        const foot = contentEl.createDiv({ cls: 'ap-modal-foot' });
        foot.createDiv({ cls: 'ap-foot-note', text: tr('Pay is an estimate before overtime. Breaks are deducted once you confirm them on the shift.', '工资是不含加班的估算。在班次里确认休息后才会扣除。') });
        const cancel = foot.createEl('button', { text: tr('Cancel', '取消') });
        cancel.onclick = () => this.close();
        const save = foot.createEl('button', { text: tr(kept.length === 1 ? 'Save 1 shift' : `Save ${kept.length} shifts`, `保存 ${kept.length} 个班次`), cls: 'mod-cta' });
        save.disabled = kept.length === 0 || this.saved;
        save.onclick = async () => {
            // While Calendar sync runs nothing can be saved; the window stays open with what was corrected.
            if (!this.plugin.ensureScheduleMutationAllowed()) return;
            this.saved = true;
            save.disabled = true;
            this.close();
            await this.onConfirm(kept.map(({ keep: _keep, ...draft }) => draft));
        };
    }

    onClose() { this.contentEl.empty(); }
}
