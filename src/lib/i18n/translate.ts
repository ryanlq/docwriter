import en from './locales/en.json';
import zhCN from './locales/zh-CN.json';

/** Locale identifiers. English is the source language; every other catalog
 * must mirror its keys exactly. */
export const LOCALE_IDS = ['en', 'zh-CN'] as const;
export type Locale = (typeof LOCALE_IDS)[number];

export type MessageKey = keyof typeof en;
export type TranslationParams = Record<string, string | number>;

const enDict: Record<string, string> = en;
// The annotation makes a missing Chinese key a TypeScript error, so the
// dictionaries cannot drift apart silently.
const zhDict: Record<MessageKey, string> = zhCN;

const catalogs: Record<Locale, Record<string, string>> = {
	en: enDict,
	'zh-CN': zhDict as Record<string, string>
};

export function isLocale(value: unknown): value is Locale {
	return typeof value === 'string' && (LOCALE_IDS as readonly string[]).includes(value);
}

function interpolate(raw: string, params?: TranslationParams): string {
	if (!params) return raw;
	let out = raw;
	for (const [name, value] of Object.entries(params)) {
		out = out.split(`{${name}}`).join(String(value));
	}
	return out;
}

/** Pure translation used by both the client and the server. Falls back to
 * English and finally to the key itself, so a typo is visible but harmless. */
export function translate(locale: Locale, key: MessageKey, params?: TranslationParams): string {
	const dict = catalogs[locale] ?? enDict;
	const raw = dict[key] ?? enDict[key] ?? String(key);
	return interpolate(raw, params);
}

/** Plural-aware lookup. English needs `key_one` / `key_other`; Chinese uses
 * `key_other` (or the bare key when a pair was not defined). */
export function translatePlural(
	locale: Locale,
	key: string,
	count: number,
	params?: TranslationParams
): string {
	const dict = catalogs[locale] ?? enDict;
	const suffix = locale === 'en' && count === 1 ? '_one' : '_other';
	const withSuffix = key + suffix;
	const fullKey =
		Object.prototype.hasOwnProperty.call(dict, withSuffix) || withSuffix in enDict
			? withSuffix
			: key;
	return translate(locale, fullKey as MessageKey, { count, ...params });
}

/** For the guard script and tests. */
export function messageKeys(): MessageKey[] {
	return Object.keys(enDict) as MessageKey[];
}

export function hasMessage(key: string): boolean {
	return Object.prototype.hasOwnProperty.call(enDict, key);
}