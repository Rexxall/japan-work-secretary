import { getLanguage } from 'obsidian';

/** Follows Settings → General → Language. Currency and time zone never depend on it. */
export function isZh(): boolean {
	return getLanguage().toLowerCase().startsWith('zh');
}

/** Japanese falls back to English when a translation is not supplied. */
export function tr(en: string, zh: string, ja?: string): string {
	if (ja !== undefined && getLanguage().toLowerCase().startsWith('ja')) return ja;
	return isZh() ? zh : en;
}
