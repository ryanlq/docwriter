import type { Locale } from './translate';

export function formatNumber(locale: Locale, value: number): string {
	return value.toLocaleString(locale);
}

export function formatDate(
	locale: Locale,
	value: Date | number,
	options?: Intl.DateTimeFormatOptions
): string {
	return new Date(value).toLocaleDateString(locale, options);
}

export function formatTime(
	locale: Locale,
	value: Date | number,
	options?: Intl.DateTimeFormatOptions
): string {
	return new Date(value).toLocaleTimeString(locale, options);
}