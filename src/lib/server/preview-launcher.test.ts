import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { planPreviewLaunch } from '../../../bin/docwriter-preview.mjs';
import { setDefaultWorkspace } from '../../../bin/workspace-config.mjs';

let tempDir: string;
let configPath: string;

beforeEach(() => {
	tempDir = mkdtempSync(join(tmpdir(), 'docwriter-preview-launch-'));
	configPath = join(tempDir, '.docwriter', 'config.json');
});

afterEach(() => {
	rmSync(tempDir, { recursive: true, force: true });
});

describe('preview launcher', () => {
	it('routes npm run preview through the workspace-aware launcher', () => {
		const packageJson = JSON.parse(
			readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')
		) as { scripts: Record<string, string> };
		expect(packageJson.scripts.preview).toBe('node bin/docwriter-preview.mjs');
	});

	it('uses the saved default and forwards Vite preview options', () => {
		const saved = join(tempDir, 'saved workspace');
		mkdirSync(saved);
		setDefaultWorkspace(saved, configPath);
		const viteArgs = ['--port', '4199', '--host', '127.0.0.1', '--strictPort'];

		expect(
			planPreviewLaunch(viteArgs, { cwd: tempDir, envRoot: undefined, configPath })
		).toEqual({ workspace: resolve(saved), viteArgs });
	});

	it('prefers DOCWRITER_ROOT over the saved default', () => {
		const saved = join(tempDir, 'saved');
		const fromEnv = join(tempDir, 'env');
		setDefaultWorkspace(saved, configPath);

		expect(
			planPreviewLaunch([], { cwd: tempDir, envRoot: fromEnv, configPath }).workspace
		).toBe(resolve(fromEnv));
	});

	it('prefers an explicit directory over the environment and saved default', () => {
		const saved = join(tempDir, 'saved');
		const fromEnv = join(tempDir, 'env');
		const explicit = join(tempDir, 'explicit workspace');
		setDefaultWorkspace(saved, configPath);

		for (const args of [['--root', explicit], [explicit]]) {
			const plan = planPreviewLaunch(args, { cwd: tempDir, envRoot: fromEnv, configPath });
			expect(plan.workspace).toBe(resolve(explicit));
			expect(plan.viteArgs).toEqual([]);
		}
	});

	it('does not mistake Vite option values for a workspace directory', () => {
		const saved = join(tempDir, 'saved');
		setDefaultWorkspace(saved, configPath);
		const viteArgs = [
			'--host',
			'0.0.0.0',
			'--open',
			'/docs',
			'--outDir',
			'dist',
			'--port=4199'
		];

		expect(
			planPreviewLaunch(viteArgs, { cwd: tempDir, envRoot: undefined, configPath })
		).toEqual({ workspace: resolve(saved), viteArgs });
	});
});
