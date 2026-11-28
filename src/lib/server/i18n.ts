/**
 * Server-side translation for user-facing API messages.
 *
 * The reader is the writer at the other end of the browser, so the message
 * follows the workspace's stored interface language (the same kv value the
 * client mirrors). Deep provider/runtime errors stay English; only the
 * validation and workflow messages defined here are localized.
 */
import { translate, type MessageKey, type TranslationParams } from '$lib/i18n/translate';
import { getLocale } from './runtime-state';

export function st(key: MessageKey, params?: TranslationParams): string {
	return translate(getLocale(), key, params);
}