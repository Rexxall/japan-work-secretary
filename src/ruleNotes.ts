/** Short explanations shown next to a check, with the official page they rest on. */
import { tr } from './i18n';
import { formatHM, formatHMWords } from './overview';

export const ISA_STUDENT_WORK_URL = 'https://www.moj.go.jp/isa/applications/procedures/nyuukokukanri07_00003.html';

export function vacationNightWarning(hours: number): string {
    const [h, m] = formatHM(hours).split(':').map(Number);
    const durationJa = `${h}時間${m ? `${m}分` : ''}`;
    return tr(
        `Long vacation: this ${formatHMWords(hours, false)} shift is over 8 h. Overnight shifts count toward their start date.`,
        `长假期间，这班工作 ${formatHMWords(hours, true)}，超过 8 小时。跨夜班按开工日计。`,
        `長期休業中のこの勤務は${durationJa}で、1日8時間を超えています。日をまたぐ勤務は、始めた日の分として数えます。`
    );
}

/** The official page does not say how a week that crosses into the long vacation is counted. */
export function appendMixedWeekNote(el: HTMLElement) {
    el.createEl('strong', { text: tr('Needs checking. ', '需核实：', 'ご確認ください。') });
    el.appendText(tr('These 7 days mix term days and the long vacation, and the official page does not say how such a week is counted. Until it does, every hour counts toward 28 h. ', '这 7 天学期日和长假混在一起，官方页面没写这种周怎么算。在拿到依据前，全部工时都算进 28 小时。', 'この7日間には授業期間と長期休業期間の両方が含まれます。公式ページにはこの場合の計算方法が明記されていないため、すべての勤務時間を週28時間の上限に算入しています。'));
    el.createEl('a', { text: tr('Official rule', '官方规定', '公式ページ'), href: ISA_STUDENT_WORK_URL, attr: { target: '_blank', rel: 'noopener' } });
}

/** One line under a wage preview: hours and pay if the unconfirmed break was taken. */
export function breakUnconfirmedText(ifBreak: { breakMinutes: number; totalHours: number; wageAmount: number }): string {
    return tr(`Break not confirmed, so counted as scheduled. With a ${ifBreak.breakMinutes}-min break: ${ifBreak.totalHours} h · ¥${ifBreak.wageAmount.toLocaleString()}.`, `休息未确认，按排班时长算。扣 ${ifBreak.breakMinutes} 分钟休息是 ${ifBreak.totalHours} 小时 · ¥${ifBreak.wageAmount.toLocaleString()}。`);
}
