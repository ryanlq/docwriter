#!/usr/bin/env node
/**
 * Guard rails for the interface dictionaries.
 *
 *  1. en / zh-CN must have exactly the same keys.
 *  2. Every key must interpolate the same placeholder set in both languages.
 *  3. Every literal `t('key')` / `tn('key')` / `st('key')` /
 *     `translate(locale, 'key')` reference must exist in en.json.
 *
 * Unused keys are reported as warnings only: a few are referenced through
 * plural pairs or composed keys. Exits 1 on a real error.
 */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const en = JSON.parse(fs.readFileSync(path.join(root, 'src/lib/i18n/locales/en.json'), 'utf8'));
const zh = JSON.parse(fs.readFileSync(path.join(root, 'src/lib/i18n/locales/zh-CN.json'), 'utf8'));

const errors = [];
const warnings = [];

const enKeys = new Set(Object.keys(en));
const zhKeys = new Set(Object.keys(zh));

for (const key of enKeys) if (!zhKeys.has(key)) errors.push(`missing zh-CN key: ${key}`);
for (const key of zhKeys) if (!enKeys.has(key)) errors.push(`extra zh-CN key (not in en): ${key}`);

const placeholders = (value) => {
	const found = new Set();
	for (const match of String(value).matchAll(/\{(\w+)\}/g)) found.add(match[1]);
	return [...found].sort().join(',');
};
for (const key of enKeys) {
	if (!zhKeys.has(key)) continue;
	const a = placeholders(en[key]);
	const b = placeholders(zh[key]);
	if (a !== b) errors.push(`placeholder mismatch for ${key}: en={${a}} zh={${b}}`);
}

// Collect every key referenced from source.
const srcRoot = path.join(root, 'src');
const files = [];
(function walk(dir) {
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		const p = path.join(dir, entry.name);
		if (entry.isDirectory()) walk(p);
		else if (/\.(svelte|ts)$/.test(entry.name) && !/\.test\.ts$/.test(entry.name)) files.push(p);
	}
})(srcRoot);

const used = new Set();
const keyPatterns = [
	/(?:^|[^\w.$])t\(\s*'([^']+)'/g,
	/(?:^|[^\w.$])tn\(\s*'([^']+)'/g,
	/(?:^|[^\w.$])st\(\s*'([^']+)'/g,
	/translate(?:Plural)?\(\s*[^,]+,\s*'([^']+)'/g
];
for (const file of files) {
	if (file.includes(`${path.sep}i18n${path.sep}`)) continue;
	const source = fs.readFileSync(file, 'utf8');
	for (const pattern of keyPatterns) {
		for (const match of source.matchAll(pattern)) {
			const key = match[1];
			used.add(key);
			const isPlural = key.endsWith('_one') || key.endsWith('_other');
			const base = key.replace(/_(one|other)$/, '');
			const isPluralBase = enKeys.has(`${key}_one`) && enKeys.has(`${key}_other`);
			if (!enKeys.has(key) && !(isPlural && enKeys.has(base)) && !isPluralBase) {
				errors.push(`unknown key ${key} in ${path.relative(root, file)}`);
			}
		}
	}
}

for (const key of enKeys) {
	if (key.endsWith('_one') || key.endsWith('_other')) continue;
	if (!used.has(key)) warnings.push(`unused en key: ${key}`);
}

const total = enKeys.size;
if (warnings.length) {
	console.log(`i18n: ${warnings.length} warning(s)`);
	for (const w of warnings.slice(0, 20)) console.log('  ! ' + w);
	if (warnings.length > 20) console.log(`  … ${warnings.length - 20} more`);
}
if (errors.length) {
	console.error(`i18n: ${errors.length} error(s)`);
	for (const e of errors) console.error('  × ' + e);
	process.exit(1);
}
console.log(`i18n: ${total} keys, en/zh-CN aligned`);