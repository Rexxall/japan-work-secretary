import { tr } from './i18n';

export interface LegacyAlertSettings {
	incomeAlerts?: IncomeAlert[];
	taxWall88k?: boolean;
	taxWall103k?: boolean;
	taxWall130k?: boolean;
}

export interface IncomeAlert {
	label: string;
	amount: number; // JPY
	period: 'monthly' | 'annual';
	enabled: boolean;
}

/** The year whose rules the default amounts follow. */
export const INCOME_RULES_YEAR = 2026;

/**
 * Defaults for the most common case: a student aged 19 to 22 whose parent claims them, earning wages only.
 * Amounts are the 2026 lines on wage income; every alert counts the calendar year.
 */
export const DEFAULT_INCOME_ALERTS: IncomeAlert[] = [
	// 日本年金機構: under ¥1.5M a year for a health insurance dependant aged 19–22 other than a spouse, from 1 October 2025.
	{ label: tr('Health insurance dependant (19–22)', '社保扶养（19–22 岁）'), amount: 1500000, period: 'annual', enabled: false },
	// 国税庁: the parent keeps the full deduction for a relative aged 19–22 earning up to ¥1.59M in wages (2026).
	{ label: tr("Parent's tax deduction (19–22)", '父母税扶养（19–22 岁）'), amount: 1590000, period: 'annual', enabled: false },
	// 国税庁: no income tax on wages up to ¥1.78M with no other income (2026).
	{ label: tr('Own income tax', '本人所得税'), amount: 1780000, period: 'annual', enabled: false }
];

/** Where the defaults come from, linked under the list in settings. */
export const INCOME_ALERT_SOURCES = [
	{ label: tr('Income tax', '所得税'), url: 'https://www.nta.go.jp/users/gensen/2026kiso/index.htm' },
	{ label: tr("Parent's deduction", '父母扶养'), url: 'https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/1177.htm' },
	{ label: tr('Health insurance', '社保扶养'), url: 'https://www.nenkin.go.jp/oshirase/taisetu/2025/202508/0819.html' }
];

/** The three alerts that versions up to 1.9.x created, in both languages. 1.1.x switches map onto these by position. */
const OLD_DEFAULTS = [
	{ labels: ['Monthly income alert', '月收入提醒'], amount: 88000, period: 'monthly' },
	{ labels: ['Annual income alert 1', '年收入提醒 1'], amount: 1030000, period: 'annual' },
	{ labels: ['Annual income alert 2', '年收入提醒 2'], amount: 1300000, period: 'annual' }
] as const;

const oldDefaultIndex = (alert: IncomeAlert) => OLD_DEFAULTS.findIndex(old =>
	old.amount === alert.amount && old.period === alert.period && (old.labels as readonly string[]).includes(alert.label));

/** Alerts from saved settings; 1.1.x stored three on/off switches (taxWall88k, taxWall103k, taxWall130k) instead. */
export function migrateIncomeAlerts(settings: LegacyAlertSettings): IncomeAlert[] {
	// An empty list is one the user cleared on purpose; only settings without the list get the defaults.
	// Saved amounts are never changed here, old defaults included.
	if (Array.isArray(settings.incomeAlerts)) {
		return settings.incomeAlerts.map(alert => ({
			label: alert.label || 'Income alert',
			amount: Number(alert.amount) || 0,
			period: alert.period === 'annual' ? 'annual' : 'monthly',
			enabled: !!alert.enabled
		}));
	}
	const legacy = [settings.taxWall88k, settings.taxWall103k, settings.taxWall130k];
	// 1.1.x switches stood for these amounts; keep them, and offer the current lines in settings.
	if (legacy.some(value => typeof value === 'boolean')) {
		return OLD_DEFAULTS.map((old, index) => ({
			label: tr(old.labels[0], old.labels[1]),
			amount: old.amount,
			period: old.period,
			enabled: !!legacy[index]
		}));
	}
	return DEFAULT_INCOME_ALERTS.map(alert => ({ ...alert }));
}

/** How many alerts are an untouched default from before 2026: same name, amount and period. */
export function countOutdatedAlerts(alerts: IncomeAlert[]): number {
	return alerts.filter(alert => oldDefaultIndex(alert) >= 0).length;
}

/**
 * Replaces each untouched old default with the lines it stood for now, keeping whether it was on.
 * ¥88,000 a month (the social insurance wage test, removed on 1 October 2026) is dropped;
 * ¥1.03M becomes the parent's deduction and own income tax lines; ¥1.3M becomes the dependant line.
 * Alerts the user renamed or changed stay as they are, and a line already in the list is not added again.
 */
export function replaceOutdatedAlerts(alerts: IncomeAlert[]): IncomeAlert[] {
	const [dependant, parent, ownTax] = DEFAULT_INCOME_ALERTS;
	const successors: IncomeAlert[][] = [[], [parent, ownTax], [dependant]];
	const out: IncomeAlert[] = [];
	const present = (line: IncomeAlert) => [...out, ...alerts.filter(a => oldDefaultIndex(a) < 0)]
		.some(a => a.amount === line.amount && a.period === line.period);
	for (const alert of alerts) {
		const index = oldDefaultIndex(alert);
		if (index < 0) { out.push(alert); continue; }
		for (const line of successors[index]) {
			if (!present(line)) out.push({ ...line, enabled: alert.enabled });
		}
	}
	return out;
}
