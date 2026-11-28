import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import {
	getDefaultWorkspace,
	resolveWorkspaceRoot,
	setDefaultWorkspace
} from '../../../bin/workspace-config.mjs';
import {
	normalizeDefaultWorkspace,
	readWorkspaceSettings,
	saveWorkspaceDefault,
	WorkspaceSettingsError
} from './workspace-settings';

let tempDir: string;
let configPath: string;

beforeEach(() => {
	tempDir = mkdtempSync(join(tmpdir(), 'docwriter-workspace-config-'));
	configPath = join(tempDir, '.docwriter', 'config.json');
});

afterEach(() => {
	rmSync(tempDir, { recursive: true, force: true });
});

describe('workspace launch precedence', () => {
	it('uses the launch directory when no default is saved', () => {
		expect(resolveWorkspaceRoot(null, undefined, configPath, tempDir)).toBe(resolve(tempDir));
	});

	it('uses the saved default before the launch directory', () => {
		const saved = join(tempDir, 'saved');
		mkdirSync(saved);
		setDefaultWorkspace(saved, configPath);
		expect(resolveWorkspaceRoot(null, undefined, configPath, tempDir)).toBe(resolve(saved));
	});

	it('prefers DOCWRITER_ROOT over the saved default', () => {
		const saved = join(tempDir, 'saved');
		const fromEnv = join(tempDir, 'env');
		setDefaultWorkspace(saved, configPath);
		expect(resolveWorkspaceRoot(null, fromEnv, configPath, tempDir)).toBe(resolve(fromEnv));
	});

	it('prefers an explicit directory over DOCWRITER_ROOT and the saved default', () => {
		const saved = join(tempDir, 'saved');
		const fromEnv = join(tempDir, 'env');
		const explicit = join(tempDir, 'explicit');
		setDefaultWorkspace(saved, configPath);
		expect(resolveWorkspaceRoot(explicit, fromEnv, configPath, tempDir)).toBe(resolve(explicit));
	});

	it('resolves relative explicit directories against the launch directory', () => {
		expect(resolveWorkspaceRoot('writing', undefined, configPath, tempDir)).toBe(join(tempDir, 'writing'));
	});

	it('ignores malformed config and relative saved paths', () => {
		mkdirSync(dirname(configPath), { recursive: true });
		writeFileSync(configPath, '{broken');
		expect(getDefaultWorkspace(configPath)).toBeNull();
		expect(resolveWorkspaceRoot(null, undefined, configPath, tempDir)).toBe(resolve(tempDir));

		writeFileSync(configPath, JSON.stringify({ defaultWorkspace: 'relative/folder' }));
		expect(getDefaultWorkspace(configPath)).toBeNull();
	});
});

describe('global workspace config', () => {
	it('preserves unknown settings when saving and clearing the default', () => {
		mkdirSync(dirname(configPath), { recursive: true });
		writeFileSync(configPath, JSON.stringify({ theme: 'dark', future: { enabled: true } }));
		const saved = join(tempDir, 'saved');
		setDefaultWorkspace(saved, configPath);

		expect(JSON.parse(readFileSync(configPath, 'utf8'))).toEqual({
			theme: 'dark',
			future: { enabled: true },
			defaultWorkspace: resolve(saved)
		});

		setDefaultWorkspace(null, configPath);
		expect(JSON.parse(readFileSync(configPath, 'utf8'))).toEqual({
			theme: 'dark',
			future: { enabled: true }
		});
	});

	it('rejects a relative path in the shared writer', () => {
		expect(() => setDefaultWorkspace('relative/folder', configPath)).toThrow(TypeError);
	});
});

describe('workspace settings validation', () => {
	it('accepts an existing absolute folder and trims the input', () => {
		expect(normalizeDefaultWorkspace(`  ${tempDir}  `)).toBe(resolve(tempDir));
	});

	it('rejects empty, relative, and non-string paths', () => {
		for (const value of ['', '   ', 'relative/folder', 42, {}]) {
			expect(() => normalizeDefaultWorkspace(value)).toThrowError(
				expect.objectContaining({ code: 'invalidPath' })
			);
		}
	});

	it('rejects missing folders and files', () => {
		expect(() => normalizeDefaultWorkspace(join(tempDir, 'missing'))).toThrowError(
			expect.objectContaining({ code: 'notFound' })
		);
		const file = join(tempDir, 'note.md');
		writeFileSync(file, 'note');
		expect(() => normalizeDefaultWorkspace(file)).toThrowError(
			expect.objectContaining({ code: 'notDirectory' })
		);
	});

	it('saves outside the workspace database and can clear the value', () => {
		const saved = join(tempDir, 'saved');
		mkdirSync(saved);
		const settings = saveWorkspaceDefault(saved, configPath);
		expect(settings.defaultWorkspace).toBe(resolve(saved));
		expect(settings.currentWorkspace).toBe(resolve(process.env.DOCWRITER_ROOT || process.cwd()));
		expect(readWorkspaceSettings(configPath).defaultWorkspace).toBe(resolve(saved));
		expect(saveWorkspaceDefault(null, configPath).defaultWorkspace).toBeNull();
	});

	it('uses the public error type for invalid values', () => {
		try {
			normalizeDefaultWorkspace('relative/folder');
			expect.unreachable();
		} catch (err) {
			expect(err).toBeInstanceOf(WorkspaceSettingsError);
		}
	});
});
