#!/usr/bin/env node

import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolveWorkspaceRoot } from './workspace-config.mjs';
import { stopChild, watchForRestart, withoutOpenBrowserArgs } from './supervised-process.mjs';

const OPTIONS_WITH_VALUES = new Set([
	'-p',
	'--port',
	'--outDir',
	'--base',
	'--mode',
	'-c',
	'--config'
]);
const OPTIONS_WITH_OPTIONAL_VALUES = new Set(['--host', '-o', '--open']);

/**
 * Resolve the writing workspace while leaving Vite preview options intact.
 * @param {string[]} argv
 * @param {{ cwd?: string, envRoot?: string, configPath?: string }} [options]
 */
export function planPreviewLaunch(
	argv,
	{ cwd = process.cwd(), envRoot = process.env.DOCWRITER_ROOT, configPath } = {}
) {
	let rootArg = null;
	const viteArgs = [];

	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === '--') {
			viteArgs.push(...argv.slice(i + 1));
			break;
		}
		if (arg === '--root') {
			if (i + 1 >= argv.length) throw new TypeError('--root requires a directory.');
			rootArg = argv[++i];
			continue;
		}
		if (arg.startsWith('--root=')) {
			rootArg = arg.slice('--root='.length);
			continue;
		}
		if (OPTIONS_WITH_VALUES.has(arg)) {
			viteArgs.push(arg);
			if (i + 1 < argv.length) viteArgs.push(argv[++i]);
			continue;
		}
		if (OPTIONS_WITH_OPTIONAL_VALUES.has(arg)) {
			viteArgs.push(arg);
			const next = argv[i + 1];
			if (next && !next.startsWith('-')) viteArgs.push(argv[++i]);
			continue;
		}
		if (arg.startsWith('-')) {
			viteArgs.push(arg);
			continue;
		}
		rootArg = arg;
	}

	return {
		workspace: resolveWorkspaceRoot(rootArg, envRoot, configPath, cwd),
		viteArgs
	};
}

function main() {
	/** @type {import('node:child_process').ChildProcess | null} */
	let child = null;
	let firstSpawn = true;
	let restarting = false;
	let stopping = false;

	function spawnPreview() {
		const plan = planPreviewLaunch(process.argv.slice(2));
		mkdirSync(plan.workspace, { recursive: true });
		const viteArgs = firstSpawn ? plan.viteArgs : withoutOpenBrowserArgs(plan.viteArgs);
		firstSpawn = false;

		const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
		const viteBin = join(packageRoot, 'node_modules', 'vite', 'bin', 'vite.js');
		console.log(`\n  docwriter preview`);
		console.log(`  workspace  ${plan.workspace}\n`);

		const next = spawn(process.execPath, [viteBin, 'preview', ...viteArgs], {
			cwd: packageRoot,
			env: { ...process.env, DOCWRITER_ROOT: plan.workspace },
			stdio: ['inherit', 'inherit', 'inherit', 'ipc']
		});
		child = next;
		next.on('error', (error) => {
			console.error('[docwriter] Preview failed to start:', error.message);
			process.exit(1);
		});
		next.on('exit', (code, signal) => {
			if (restarting) return;
			if (stopping) process.exit(0);
			process.exit(code ?? (signal ? 0 : 1));
		});
		watchForRestart(next, () => void restartPreview());
	}

	async function restartPreview() {
		if (restarting || stopping || !child) return;
		restarting = true;
		console.log('[docwriter] Restart requested; flushing the current workspace...');
		// Let the HTTP response reach the browser before the server closes.
		await new Promise((resolveDelay) => setTimeout(resolveDelay, 300));
		const previous = child;
		child = null;
		await stopChild(previous);
		if (stopping) return;
		try {
			spawnPreview();
			restarting = false;
		} catch (error) {
			console.error('[docwriter] Preview restart failed:', error);
			process.exit(1);
		}
	}

	/** @param {NodeJS.Signals} signal */
	function forwardSignal(signal) {
		stopping = true;
		if (child && !child.killed) child.kill(signal);
	}

	try {
		spawnPreview();
		process.on('SIGINT', () => forwardSignal('SIGINT'));
		process.on('SIGTERM', () => forwardSignal('SIGTERM'));
	} catch (error) {
		console.error(`[docwriter] ${error instanceof Error ? error.message : String(error)}`);
		process.exit(1);
	}
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
	main();
}
