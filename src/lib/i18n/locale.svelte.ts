/**
 * Reactive locale state. Kept in a `.svelte.ts` module so `t()` reads the
 * underlying `$state` and every component that calls it re-renders when the
 * language changes.
 *
 * Server rendering always starts in English; the page calls `initLocale`
 * after `/api/session` resolves, which mirrors how the theme is restored.
 */
import {
	LOCALE_IDS,
	translate,
	translatePlural,
	type Locale,
	type MessageKey,
	type TranslationParams,
	isLocale
} from './translate';

export const LOCALES: ReadonlyArray<{ id: Locale; label: string }> = [
	{ id: 'en', label: 'English' },
	{ id: 'zh-CN', label: '简体中文' }
];

const STORAGE_KEY = 'docwriter-locale';

let current = $state<Locale>('en');

export function getLocale(): Locale {
	return current;
}

function applyHtmlLang() {
	if (typeof document !== 'undefined') {
		document.documentElement.lang = current;
	}
}

/** Switch language. `persist` writes the choice to the server (and the
 * session API stores it in the workspace database). */
export function setLocale(next: Locale, opts: { persist?: boolean } = {}) {
	if (!isLocale(next)) return;
	current = next;
	applyHtmlLang();
	if (typeof window !== 'undefined') {
		try {
			window.localStorage.setItem(STORAGE_KEY, next);
		} catch {
			// Private mode / disabled storage: language still applies for this tab.
		}
	}
	if (opts.persist) void persistLocale(next);
}

async function persistLocale(next: Locale) {
	try {
		await fetch('/api/session', {
			method: 'PUT',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ locale: next })
		});
	} catch (e) {
		console.error('Failed to save interface language:', e);
	}
}

function detectFromNavigator(): Locale {
	if (typeof navigator === 'undefined') return 'en';
	const candidates = navigator.languages?.length ? navigator.languages : [navigator.language];
	for (const tag of candidates) {
		if (/^zh\b|^zh[-_]/i.test(tag ?? '')) return 'zh-CN';
	}
	return 'en';
}

/** Apply the locale stored in the workspace, or detect it on first run and
 * save the detection so the choice stays stable afterwards. */
export function initLocale(stored: unknown) {
	if (isLocale(stored)) {
		setLocale(stored, { persist: false });
		return;
	}
	setLocale(detectFromNavigator(), { persist: true });
}

export function t(key: MessageKey, params?: TranslationParams): string {
	return translate(current, key, params);
}

export function tn(key: string, count: number, params?: TranslationParams): string {
	return translatePlural(current, key, count, params);
}

export { LOCALE_IDS };
export type { Locale, MessageKey, TranslationParams };