import { App, Platform, PluginSettingTab, Setting, SettingDefinitionItem, SettingGroupItem, SettingPage, apiVersion } from 'obsidian';
import { feedbackUrl, platformName, type FeedbackKind } from './feedback';
import { moment } from './time';
import { aiLang } from './ai/kit';
import { DEFAULT_AI } from './ai/migrate';
import type { AiSlot, ModelCacheData } from './vendor/rex-ai-kit/index';
import { renderAiSettings } from './vendor/rex-ai-kit/settingsUI';
import { tr } from './i18n';
import { watchSettingGroups } from './settingGroups';
import JapanWorkSecretaryPlugin from './main';
import { StoreConfig, cloneDefaultStoreConfigs, normalizeStoreConfigs } from './data';

import { DEFAULT_INCOME_ALERTS, INCOME_ALERT_SOURCES, INCOME_RULES_YEAR, IncomeAlert, countOutdatedAlerts, replaceOutdatedAlerts } from './incomeAlerts';
export { DEFAULT_INCOME_ALERTS, migrateIncomeAlerts } from './incomeAlerts';
export type { IncomeAlert } from './incomeAlerts';

export interface JapanWorkSecretarySettings {
	/** AI service for reading schedules. The key stays in Obsidian's Keychain; only its name is stored. */
	ai: AiSlot & { grantExpiry?: string };
	/** Model lists fetched by Check or Refresh, so opening the settings needs no request. */
	modelCache?: ModelCacheData;
	/** How the user appears on a shared roster, comma separated. Empty reads every shift, as before 1.10. */
	rosterNames: string;
	/** Add, change and remove shifts in macOS Calendar as they are saved. Off for a new install. */
	syncToCalendar: boolean;
	calendarName: string;
	storeConfigs: StoreConfig[];
	baseWage: number;
	morningWage: number; // 05:00～09:00
	eveningWage: number; // 17:00～22:00
	nightWage: number; // 22:00～05:00 (深夜)
	holidayBonus: number; // store allowance on Sundays and public holidays (日祝手当), per hour
	/** Weekday the employer set as the statutory rest day (法定休日), 0 = Sunday; -1 when none is set. */
	statutoryRestDay: number;
	/** Pay rate for work on that day; the legal minimum is 1.35. */
	restDayWorkRate: number;
	commutingAllowance: number; // 交通费 (每日)
	incomeAlerts: IncomeAlert[];
	vacationPeriods: string[]; // "YYYY-MM-DD~YYYY-MM-DD"
	eventTitlePrefix: string;
	exportFolder: string;
	/** Added to the cssclasses of the pay notes the plugin writes. Empty adds none. */
	noteCssClass: string;
	/** This month's hours and wage on the dashboard in Didot italic: the plugin's one signature detail. */
	serifNumbers: boolean;
	/** Overview look: the original cards, or a time card for the busiest 7 days. */
	overviewLook: 'cards' | 'timecard';
	// Legacy toggles from 1.1.x, migrated into incomeAlerts on load.
	taxWall88k?: boolean;
	taxWall103k?: boolean;
	taxWall130k?: boolean;
	overtimeRate: number; // e.g. 1.25
	paidLeaveBalance: number; // Days
	payrollStartDay: number; // e.g., 21
	customHolidays: string[]; // YYYY-MM-DD
	holidayCache: { [date: string]: string };
	holidayCacheUpdatedAt: number;
}

export const DEFAULT_SETTINGS: JapanWorkSecretarySettings = {
	ai: { ...DEFAULT_AI },
	rosterNames: '',
	syncToCalendar: false,
	calendarName: 'Work',
	storeConfigs: cloneDefaultStoreConfigs(),
	baseWage: 1370,
	morningWage: 1510,
	eveningWage: 1440,
	nightWage: 1720,
	holidayBonus: 50,
	statutoryRestDay: -1,
	restDayWorkRate: 1.35,
	commutingAllowance: 0,
	incomeAlerts: DEFAULT_INCOME_ALERTS.map(alert => ({ ...alert })),
	vacationPeriods: [],
	eventTitlePrefix: '打工',
	exportFolder: 'Japan Work Secretary',
	noteCssClass: '',
	serifNumbers: true,
	overviewLook: 'cards',
	overtimeRate: 1.25,
	paidLeaveBalance: 10,
	payrollStartDay: 21,
	customHolidays: [],
	holidayCache: {},
	holidayCacheUpdatedAt: 0,
}

/** Reads a value by a dotted path such as "storeConfigs.0.wageBands.1.baseWage". */
function readPath(root: unknown, path: string): unknown {
	return path.split('.').reduce<unknown>((value, part) => (value && typeof value === 'object' ? (value as Record<string, unknown>)[part] : undefined), root);
}

function writePath(root: object, path: string, value: unknown) {
	const parts = path.split('.');
	const last = parts.pop();
	const target = parts.reduce<unknown>((obj, part) => (obj && typeof obj === 'object' ? (obj as Record<string, unknown>)[part] : undefined), root);
	if (last && target && typeof target === 'object') (target as Record<string, unknown>)[last] = value;
}

const asText = (value: unknown) => (typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '');
const lines = (value: unknown) => asText(value).split('\n').map(line => line.trim()).filter(Boolean);
/** Keys whose stored value is a list but whose control is one text box. */
const LIST_KEYS = new Set(['customHolidays', 'vacationPeriods']);

const bandLabels = () => [
	{ key: 'baseWage', label: tr('Base wage (09:00–17:00)', '基本时薪（09:00–17:00）') },
	{ key: 'morningWage', label: tr('Morning wage (05:00–09:00)', '早班时薪（05:00–09:00）') },
	{ key: 'eveningWage', label: tr('Evening wage (17:00–22:00)', '晚班时薪（17:00–22:00）') },
	{ key: 'nightWage', label: tr('Late-night wage (22:00–05:00)', '深夜时薪（22:00–05:00）') },
	{ key: 'holidayBonus', label: tr('Store bonus on Sundays and public holidays, per hour', '店铺周日和节假日津贴（每小时）') },
	{ key: 'commutingAllowance', label: tr('Daily commuting allowance', '每日交通费') }
];

const KIT_CLS = 'ap ap-settings';
/** Marks each group's last row so the kit rounds its lower corners where Obsidian lays rows out flat under their headings. */
/** Sub-pages render outside the tab's container, so their groups carry the kit classes themselves. */
function kitPage<K extends string>(items: SettingDefinitionItem<K>[]): SettingDefinitionItem<K>[] {
	const out: SettingDefinitionItem<K>[] = [];
	let loose: SettingGroupItem<K>[] = [];
	const flush = () => {
		if (loose.length) out.push({ type: 'group', cls: KIT_CLS, items: loose });
		loose = [];
	};
	for (const item of items) {
		if ('type' in item && (item.type === 'group' || item.type === 'list')) {
			flush();
			out.push({ ...item, cls: [item.cls, KIT_CLS].filter(Boolean).join(' ') });
		} else {
			loose.push(item as SettingGroupItem<K>);
		}
	}
	flush();
	return out;
}

export class JapanWorkSecretarySettingTab extends PluginSettingTab {
	plugin: JapanWorkSecretaryPlugin;

	constructor(app: App, plugin: JapanWorkSecretaryPlugin) {
		super(app, plugin);
		this.plugin = plugin;
		this.containerEl.addClass('jws-settings', 'ap', 'ap-settings');
		plugin.register(() => this.hide());
	}

	private stopGroups: (() => void) | null = null;

	/** Marks group edges while the tab is open; started on every display, stopped on hide and unload. */
	private watchGroups(): void {
		if (this.stopGroups) return;
		this.stopGroups = watchSettingGroups(this.containerEl);
	}

	hide(): void {
		this.stopGroups?.();
		this.stopGroups = null;
		super.hide();
	}

	getSettingDefinitions(): SettingDefinitionItem[] {
		this.watchGroups();
		const settings = this.plugin.settings;
		settings.storeConfigs = normalizeStoreConfigs(settings.storeConfigs);
		const money = (key: string, name: string, desc?: string) => ({ name, desc, control: { type: 'number' as const, key, min: 0, step: 1 } });
		const holidayUpdatedText = settings.holidayCacheUpdatedAt ? new Date(settings.holidayCacheUpdatedAt).toLocaleString() : tr('never', '从未');
		const weekdays: Record<string, string> = { '-1': tr('Not set', '未设') };
		moment.weekdays().forEach((name, day) => { weekdays[String(day)] = name; });

		return [
			{
				type: 'list',
				heading: tr('Stores and hourly rates', '店铺和时薪'),
				emptyState: tr('Each store can override the default wage bands below.', '每家店可以单独设时薪，覆盖下面的默认值。'),
				addItem: { name: tr('Add store', '加一家店'), action: () => {
					const name = tr(`Store ${settings.storeConfigs.length + 1}`, `店铺 ${settings.storeConfigs.length + 1}`);
					const base = settings.storeConfigs[0] ?? cloneDefaultStoreConfigs()[0];
					settings.storeConfigs.push({ ...base, id: `store-${Date.now().toString(36)}`, name, shortName: name, aliases: [name], colorClass: '' });
					void this.saveAndUpdate();
				} },
				onDelete: index => {
					if (settings.storeConfigs.length <= 1) return;
					settings.storeConfigs.splice(index, 1);
					void this.saveAndUpdate();
				},
				items: settings.storeConfigs.map((store, i) => ({
					type: 'page' as const,
					name: store.name,
					desc: tr(`${(store.wageBands || []).length} wage band(s)`, `${(store.wageBands || []).length} 个时薪段`),
					items: kitPage([
						{ name: tr('Store name', '店名'), control: { type: 'text' as const, key: `storeConfigs.${i}.name` } },
						{ name: tr('Aliases', '别名'), desc: tr('Other names or abbreviations for this store, comma separated. Used when reading schedules.', '这家店的其他叫法或简称，用逗号隔开。读排班时用。'), control: { type: 'text' as const, key: `storeConfigs.${i}.aliases` } },
						{ name: tr('Short label', '简称'), desc: tr('Shown on small calendar chips.', '显示在日历的小胶囊上。'), control: { type: 'text' as const, key: `storeConfigs.${i}.shortName` } },
						{
							type: 'list' as const,
							heading: tr('Wage bands', '时薪段'),
							addItem: { name: tr('Add wage band', '加时薪段'), action: () => {
								const bands = store.wageBands || [];
								const latest = bands[bands.length - 1];
								if (latest) bands.push({ ...latest, effectiveFrom: moment().format('YYYY-MM-DD') });
								store.wageBands = bands;
								void this.saveAndUpdate();
							} },
							onDelete: (bandIndex: number) => {
								if ((store.wageBands || []).length <= 1) return;
								store.wageBands?.splice(bandIndex, 1);
								void this.saveAndUpdate();
							},
							items: (store.wageBands || []).map((band, j) => ({
								type: 'page' as const,
								name: band.effectiveFrom === '0000-01-01' ? tr('Wage band from the start', '最初的时薪段') : tr(`Wage band from ${band.effectiveFrom}`, `${band.effectiveFrom} 起的时薪段`),
								desc: tr(`Base ¥${band.baseWage}`, `基本 ¥${band.baseWage}`),
								items: kitPage([
									{ name: tr('Effective from', '生效日期'), desc: tr('YYYY-MM-DD. Earlier shifts keep the older band.', '格式 YYYY-MM-DD。这天之前的班次仍按旧时薪。'), control: { type: 'text' as const, key: `storeConfigs.${i}.wageBands.${j}.effectiveFrom`, validate: (v: string) => (!v.trim() || /^\d{4}-\d{2}-\d{2}$/.test(v.trim()) ? undefined : tr('Use YYYY-MM-DD.', '请按 YYYY-MM-DD 填写。')) } },
									...bandLabels().map(({ key, label }) => money(`storeConfigs.${i}.wageBands.${j}.${key}`, label))
								])
							}))
						}
					])
				}))
			},
			{
				type: 'group',
				heading: tr('Default wage bands', '默认时薪段'),
				items: [
					{ name: tr('Across the day', '一天里的时薪'), render: (setting: Setting) => this.drawBandStrip(setting) },
					...bandLabels().map(({ key, label }) => money(key, label))
				]
			},
			{
				type: 'group',
				heading: tr('AI for reading schedules', 'AI 读班表'),
				items: [
					{
						type: 'page',
						name: tr('AI service', 'AI 服务'),
						desc: tr('Optional. Only used when you read shifts from selected text or from images in a note; the text or image is sent to this service then, with your names on the roster (below) so it can find your rows; nothing else. Wages, limits and the calendar work without it.', '可不设。只在“从选中文字／笔记图片读取班次”时使用，那时才把这段文字或图片，连同下面“我在班表上的名字”（用来找出你的班），发给这个服务；别的不发。工资、工时上限和日历都不需要它。'),
						displayValue: () => `${this.plugin.ai.provider(settings.ai).name} · ${settings.ai.model}`,
						status: () => (this.plugin.ai.hasKey(settings.ai) ? null : 'warning'),
						page: () => new AiServicePage(this)
					},
					{ name: tr('My name on the roster', '我在班表上的名字'), desc: tr('Only these names’ shifts are read from a whole-store roster. They are sent to the AI service with the roster. Comma separated.', '整店班表只读这些名字的班。读班表时会随班表一起发给 AI 服务。用逗号隔开。'), aliases: ['roster', 'name', 'シフト表', '名字', '班表'], control: { type: 'text', key: 'rosterNames', placeholder: tr('For example Li, リ, 李', '例如 李, リ, Li') } }
				]
			},
			{
				type: 'group',
				heading: tr('macOS Calendar', 'macOS 日历'),
				items: [
					{ name: tr('Add shifts to macOS Calendar', '把班次写进 macOS 日历'), desc: tr('Each shift you save, change or delete is added, updated or removed in Calendar right away; the first time, macOS asks for permission. Off: shifts stay in your vault; the ⋯ menu can still sync, and the share window can export .ics.', '保存、修改、删除班次时，马上在日历里加上、更新或删掉；第一次会弹出 macOS 的权限请求。关掉时班次只存在库里；⋯ 菜单仍可手动同步，分享窗口可导出 .ics。'), aliases: ['calendar', 'sync', '日历', '同步', 'カレンダー'], visible: () => Platform.isMacOS, control: { type: 'toggle', key: 'syncToCalendar' } },
					{ name: tr('macOS Calendar name', 'macOS 日历名称'), desc: tr('Target calendar in macOS Calendar. Changing it syncs into the new calendar; existing events in the previous calendar are not removed automatically.', '写入 macOS 日历里的哪个日历。改了以后同步到新日历，旧日历里已有的事件不会自动删除。'), control: { type: 'text', key: 'calendarName', placeholder: DEFAULT_SETTINGS.calendarName } },
					{ name: tr('Event title prefix', '事件标题前缀'), desc: tr('Calendar events are titled "<prefix>: <store>". Existing events are matched by a hidden marker, so changing this only renames them on the next sync.', '日历事件标题为“前缀: 店名”。已有事件靠隐藏标记识别，改前缀只会在下次同步时改名。'), control: { type: 'text', key: 'eventTitlePrefix', placeholder: DEFAULT_SETTINGS.eventTitlePrefix } },
				]
			},
			{ name: tr('Export folder', '导出文件夹'), desc: tr('Where pay notes and .ics calendar files are saved.', '工资笔记和 .ics 日历文件的保存位置。'), control: { type: 'folder', key: 'exportFolder', placeholder: DEFAULT_SETTINGS.exportFolder } },
			{ name: tr('Note CSS class', '笔记样式类'), desc: tr("Added to each pay note's cssclasses so a CSS snippet in your vault can style it; the plugin ships no style for it. Leave empty to add none.", '写进每篇工资笔记的 cssclasses，让库里的 CSS 片段给它换样子；插件本身不带这个样式。留空就不加。'), aliases: ['css', 'cssclasses'], control: { type: 'text', key: 'noteCssClass', placeholder: tr('For example pay-note', '例如 pay-note') } },
			{ name: tr('Serif numbers', '数字用衬线'), desc: tr("This month's hours and wage in Didot italic; Georgia where Didot is not installed.", '本月工时和工资用 Didot 斜体；没装 Didot 的系统用 Georgia。'), aliases: ['font', 'Didot', '字体', '衬线'], control: { type: 'toggle', key: 'serifNumbers' } },
			{ name: tr('Overview look', '总览样式'), desc: tr('Time card: how long you can still work in the busiest 7 days on top, then each shift of those days and this month’s pay.', '工时卡：最上面是最忙 7 天还能接多久，下面是这几天的每一班和本月工资。'), aliases: ['look', 'time card', '工时卡', '外观'], control: { type: 'dropdown', key: 'overviewLook', options: { cards: tr('Cards', '卡片'), timecard: tr('Time card', '工时卡') } } },
			{
				type: 'group',
				heading: tr('Payroll and holidays', '工资月与节假日'),
				items: [
					{ name: tr('Payroll month starts on day', '工资月从几号开始'), desc: tr('For example 21 for a 21st-to-20th cycle. Use 1 for calendar months.', '例如 21 表示 21 日到次月 20 日。按自然月填 1。'), control: { type: 'number', key: 'payrollStartDay', min: 1, max: 28, step: 1 } },
					{ name: tr('Extra holidays', '额外假日'), desc: tr('One date (YYYY-MM-DD) per line, paid like a public holiday.', '每行一个日期（YYYY-MM-DD），按法定假日计薪。'), control: { type: 'textarea', key: 'customHolidays', placeholder: '2026-05-01\n2026-12-31' } },
					{ name: tr('Japanese public holidays', '日本法定假日'), desc: tr(`Downloaded from holidays-jp.github.io and cached for a week. Last updated: ${holidayUpdatedText}`, `从 holidays-jp.github.io 下载，缓存一周。上次更新：${holidayUpdatedText}`), render: (setting: Setting) => {
						setting.addButton(button => button.setButtonText(tr('Refresh now', '立即刷新')).onClick(async () => {
							await this.plugin.refreshHolidayCache(true);
							this.update();
						}));
					} }
				]
			},
			{
				type: 'list',
				heading: tr('Income alerts', '收入提醒'),
				emptyState: tr('Income thresholds for tax, social insurance and dependants change from year to year. Enter the amounts that apply to you this year. The plugin only reminds you; it does not work out tax.', '税、社保和扶养的收入门槛每年会变。请填今年适用于你的金额。本插件只做提醒，不计算税额。'),
				addItem: { name: tr('Add income alert', '加收入提醒'), action: () => {
					settings.incomeAlerts.push({ label: tr('Income alert', '收入提醒'), amount: 0, period: 'annual', enabled: true });
					void this.saveAndUpdate();
				} },
				onDelete: index => { settings.incomeAlerts.splice(index, 1); void this.saveAndUpdate(); },
				items: settings.incomeAlerts.map((alert, i) => ({
					type: 'page' as const,
					name: alert.label || tr(`Alert ${i + 1}`, `提醒 ${i + 1}`),
					desc: `${alert.enabled ? '' : tr('Off · ', '已关 · ')}¥${alert.amount.toLocaleString()} ${alert.period === 'annual' ? tr('a year', '每年') : tr('a month', '每月')}`,
					items: kitPage([
						{ name: tr('On', '启用'), control: { type: 'toggle' as const, key: `incomeAlerts.${i}.enabled` } },
						{ name: tr('Name', '名称'), control: { type: 'text' as const, key: `incomeAlerts.${i}.label` } },
						{ name: tr('Amount (yen)', '金额（日元）'), control: { type: 'number' as const, key: `incomeAlerts.${i}.amount`, min: 0, step: 1 } },
						{ name: tr('Period', '周期'), desc: tr('Annual counts the calendar year (January to December).', '每年按自然年（1 月到 12 月）计算。'), control: { type: 'dropdown' as const, key: `incomeAlerts.${i}.period`, options: { monthly: tr('Monthly', '每月'), annual: tr('Annual', '每年') } } }
					])
				}))
			},
			{
				type: 'group',
				items: [
					{
						name: tr(`${INCOME_RULES_YEAR} rules`, `按 ${INCOME_RULES_YEAR} 年规则`),
						desc: this.incomeSourcesDesc(),
						aliases: ['tax', 'dependant', '扶养', '所得税', '社保']
					},
					{
						name: tr('Older default amounts', '旧的默认金额'),
						desc: tr('¥88,000 a month, ¥1.03M and ¥1.3M a year are the lines before 2026. Updating keeps what you renamed or changed.', '每月 8.8 万、每年 103 万和 130 万是 2026 年以前的线。改成现行值时，你改过名字或金额的提醒不动。'),
						visible: () => countOutdatedAlerts(settings.incomeAlerts) > 0,
						render: (setting: Setting) => {
							setting.addButton(button => button.setButtonText(tr('Use current amounts', '改成现行值')).onClick(() => {
								settings.incomeAlerts = replaceOutdatedAlerts(settings.incomeAlerts);
								void this.saveAndUpdate();
								this.plugin.refreshDashboards();
							}));
						}
					}
				]
			},
			{
				type: 'group',
				heading: tr('Hour limits', '工时上限'),
				items: [
					{ name: tr('Long vacations (8 hours a day)', '长假（每天 8 小时）'), desc: tr('One period per line, such as 2026-08-01~2026-09-30. These days are checked against 8 hours each instead of the 28-hour week; a week that mixes term and vacation days counts all its hours toward 28. Use the dates in your school calendar; days you simply have no class do not count.', '每行一段，例如 2026-08-01~2026-09-30。这些日子按每天 8 小时检查，不按每周 28 小时；学期日和长假日混在一起的一周，全部工时都算进 28 小时。请按学校校历填写，只是没课的日子不算长假。'), control: { type: 'textarea', key: 'vacationPeriods', placeholder: '2026-08-01~2026-09-30' } }
				]
			},
			{
				type: 'group',
				heading: tr('Overtime and leave', '加班与休假'),
				items: [
					{ name: tr('Overtime rate', '加班费率'), desc: tr('Multiplier for work over 8 hours a day or 40 hours a week. The legal minimum is 1.25.', '每天超过 8 小时或每周超过 40 小时部分的倍率。法定最低 1.25。'), control: { type: 'number', key: 'overtimeRate', min: 1, step: 0.01 } },
					// The statutory rest day premium is set by law and separate from any store bonus on Sundays.
					{ name: tr('Statutory rest day (法定休日)', '法定休日'), desc: tr('The weekly rest day your employer set in the work rules. Work on that day is paid at the rate below on top of the time bands. Leave it unset if your contract names none.', '雇主在就业规则里定的每周法定休日。在这一天上班，按下面的倍率另加休日劳动割增。合同里没写就保持“未设”。'), control: { type: 'dropdown', key: 'statutoryRestDay', options: weekdays } },
					{ name: tr('Rest day work rate', '休日劳动倍率'), desc: tr('The legal minimum is 1.35.', '法定最低 1.35。'), control: { type: 'number', key: 'restDayWorkRate', min: 1, step: 0.01 } },
					{ name: tr('Paid leave balance', '剩余带薪假'), desc: tr('Days of paid leave (有給休暇) you have left.', '还剩几天带薪假（有給休暇）。'), control: { type: 'number', key: 'paidLeaveBalance', min: 0, step: 0.5 } }
				]
			},
			{
				name: tr('Feedback', '反馈'),
				aliases: ['feedback', 'bug', 'issue', '问题', '建议'],
				render: setting => this.renderFeedback(setting)
			}
		];
	}

	/** The official pages behind the defaults, and who they are for. */
	private incomeSourcesDesc(): DocumentFragment {
		const frag = createFragment();
		frag.appendText(tr(
			'Defaults are for a student aged 19–22 whose parent claims them, earning wages only. Other ages, a spouse, or no parent in Japan claiming you: the lines differ, so check these pages: ',
			'默认值按“19–22 岁、由父母扶养、只有打工收入的学生”。其他年龄、配偶，或者在日本没人扶养你，线都不同，请看这几页：'
		));
		INCOME_ALERT_SOURCES.forEach((source, index) => {
			if (index) frag.appendText(' · ');
			frag.createEl('a', { text: source.label, href: source.url });
		});
		return frag;
	}

	/** The last row: report a problem or suggest a feature on GitHub, with only the three versions in the link. */
	private renderFeedback(setting: Setting): void {
		const row = setting.settingEl;
		row.empty();
		row.addClass('jws-feedback');
		const env = { pluginVersion: this.plugin.manifest.version, obsidianVersion: apiVersion, os: platformName(Platform) };
		const link = (label: string, kind: FeedbackKind) => {
			const button = row.createEl('button', { text: label, cls: 'jws-feedback-link', attr: { type: 'button' } });
			button.addEventListener('click', () => { window.open(feedbackUrl('Rexxall/japan-work-secretary', kind, env)); });
		};
		link(tr('Report a problem', '报告问题'), 'bug');
		link(tr('Suggest a feature', '功能建议'), 'feature');
	}

	getControlValue(key: string): unknown {
		const value = readPath(this.plugin.settings, key);
		if (LIST_KEYS.has(key) && Array.isArray(value)) return value.join('\n');
		if (key.endsWith('.aliases') && Array.isArray(value)) return value.join(', ');
		if (key === 'statutoryRestDay') return String(this.plugin.settings.statutoryRestDay);
		if (key.endsWith('.effectiveFrom')) return value === '0000-01-01' ? '' : value;
		return value;
	}

	async setControlValue(key: string, value: unknown): Promise<void> {
		const settings = this.plugin.settings;
		const field = key.split('.').pop() ?? key;
		if ((key === 'calendarName' || key === 'eventTitlePrefix') && !this.plugin.ensureScheduleMutationAllowed()) return;
		let next: unknown = value;
		if (LIST_KEYS.has(key)) next = lines(value);
		else if (field === 'aliases') next = asText(value).split(',').map(alias => alias.trim()).filter(Boolean);
		else if (key === 'statutoryRestDay') next = Number(value);
		else if (field === 'effectiveFrom') next = asText(value).trim() || '0000-01-01';
		else if (field === 'period') next = value === 'annual' ? 'annual' : 'monthly';
		else if (key === 'exportFolder') next = asText(value).trim() || DEFAULT_SETTINGS.exportFolder;
		else if (key === 'payrollStartDay') next = Math.min(28, Math.max(1, Math.floor(Number(value)) || 21));
		else if (key === 'overtimeRate' || key === 'restDayWorkRate') { const rate = Number(value); if (!(rate >= 1)) return; next = rate; }
		else if (typeof value === 'number') next = Math.max(0, value);
		else if (typeof value === 'string' && field !== 'label') next = value.trim();
		writePath(settings, key, next);
		// A renamed store keeps its old name as an alias, so shifts saved under it still match.
		const storeMatch = /^storeConfigs\.(\d+)\.name$/.exec(key);
		if (storeMatch) {
			const store = settings.storeConfigs[Number(storeMatch[1])];
			if (store) store.aliases = Array.from(new Set([store.name, ...store.aliases].filter(Boolean)));
		}
		if (key.startsWith('storeConfigs.')) settings.storeConfigs = normalizeStoreConfigs(settings.storeConfigs);
		await this.plugin.saveSettings();
		this.plugin.refreshDashboards();
		// Names, dates and amounts show on list entries and in the band strip.
		if (/name|label|amount|period|enabled|effectiveFrom|Wage$/.test(field)) this.update();
	}

	/** Saves the AI slot changed on its own page and refreshes the entry. */
	async saveAi(slot: AiSlot & { grantExpiry?: string }): Promise<void> {
		this.plugin.settings.ai = slot;
		await this.plugin.saveSettings();
		this.update();
	}

	private async saveAndUpdate() {
		this.plugin.settings.storeConfigs = normalizeStoreConfigs(this.plugin.settings.storeConfigs);
		await this.plugin.saveSettings();
		this.update();
	}

	/** One strip for the whole day, so a missing or odd band is easy to spot. */
	private drawBandStrip(setting: Setting) {
		const settings = this.plugin.settings;
		setting.settingEl.addClass('jws-band-row');
		setting.infoEl.remove();
		const band = setting.controlEl.createDiv({ cls: 'jws-band' });
		const strip = band.createDiv({ cls: 'jws-band-strip' });
		[
			{ name: tr('Morning', '早班'), wage: settings.morningWage, hours: 4, cls: 'is-morning' },
			{ name: tr('Base', '基本'), wage: settings.baseWage, hours: 8, cls: 'is-base' },
			{ name: tr('Evening', '晚班'), wage: settings.eveningWage, hours: 5, cls: 'is-evening' },
			{ name: tr('Night', '深夜'), wage: settings.nightWage, hours: 7, cls: 'is-night' }
		].forEach(part => {
			const seg = strip.createDiv({ cls: `jws-band-seg ${part.cls}` });
			seg.setCssProps({ '--jws-grow': String(part.hours) });
			seg.createDiv({ cls: 'jws-band-wage', text: `¥${Number(part.wage).toLocaleString()}` });
			seg.createDiv({ cls: 'jws-band-name', text: part.name });
		});
		const ticks = band.createDiv({ cls: 'jws-band-ticks' });
		['05:00', '09:00', '17:00', '22:00', '05:00'].forEach(tick => ticks.createSpan({ text: tick }));
	}
}

/**
 * The shared "AI service" group: provider, Keychain key with Check, model list. Claude Code and Codex on
 * this computer are offered too; they read text only, so photos of a roster need an API provider.
 * Nothing is requested until the user presses Check or Refresh.
 */
class AiServicePage extends SettingPage {
	private ui: { destroy(): void } | null = null;
	private stopGroups: (() => void) | null = null;

	constructor(private tab: JapanWorkSecretarySettingTab) {
		super();
		this.title = tr('AI service', 'AI 服务');
	}

	display(): void {
		const el = this.containerEl;
		this.ui?.destroy();
		el.empty();
		el.addClass('jws-settings', 'ap', 'ap-settings');
		this.ui = renderAiSettings(el, {
			app: this.tab.app,
			client: this.tab.plugin.ai,
			slot: this.tab.plugin.settings.ai,
			scene: 'cheap',
			lang: aiLang(),
			// The page title already says AI service.
			heading: false,
			allowLocalAgents: true,
			onChange: slot => this.tab.saveAi(slot)
		});
		this.stopGroups?.();
		this.stopGroups = watchSettingGroups(el);
	}

	hide(): void {
		this.ui?.destroy();
		this.ui = null;
		this.stopGroups?.();
		this.stopGroups = null;
		super.hide();
	}
}
