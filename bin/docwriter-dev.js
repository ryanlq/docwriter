#!/usr/bin/env node

import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { resolveWorkspaceRoot } from './workspace-config.mjs';
import { stopChild, watchForRestart } from './supervised-process.mjs';

const argv = process.argv.slice(2);
let portArg = null;
let hostArg = '127.0.0.1';
let openBrowser = true;
let rootArg = null;
let apiKey = null;
let modelArg = null;
let newSession = false;
let showHelp = false;

for (let i = 0; i < argv.length; i++) {
	const a = argv[i];
	if (a === '-h' || a === '--help') {
		showHelp = true;
	} else if (a === '--api-key') {
		apiKey = argv[++i];
	} else if (a.startsWith('--api-key=')) {
		apiKey = a.slice(10);
	} else if (a === '--model') {
		modelArg = argv[++i];
	} else if (a.startsWith('--model=')) {
		modelArg = a.slice(8);
	} else if (a === '--new-session') {
		newSession = true;
	} else if (a === '-p' || a === '--port') {
		portArg = argv[++i];
	} else if (a.startsWith('--port=')) {
		portArg = a.slice(7);
	} else if (a === '--host') {
		const next = argv[i + 1];
		if (next && !next.startsWith('-') && !/^\d+$/.test(next)) {
			hostArg = next;
			i++;
		} else {
			hostArg = '0.0.0.0';
		}
	} else if (a.startsWith('--host=')) {
		hostArg = a.slice(7) || '0.0.0.0';
	} else if (a === '--no-open') {
		openBrowser = false;
	} else if (!a.startsWith('-')) {
		rootArg = a;
	}
}

if (showHelp) {
	console.log(`
docwriter dev — run the app in Vite watch mode against another workspace

Usage: npm run dev:workspace -- [options] [directory]

Options:
  -p, --port <number>   Dev server port (default: 5173)
      --host [addr]     Bind addr (bare --host → 0.0.0.0)
      --no-open         Don't open a browser window
      --api-key <key>   Anthropic API key (overrides ANTHROPIC_API_KEY)
      --model <name>    Fallback model ID, used only when the app sends no model
      --new-session     Start with a fresh AI conversation
  -h, --help            Show this help

Launch order:
  A directory argument wins, then DOCWRITER_ROOT, then the folder saved in
  Settings, then the current directory.

Example:
  npm run dev:workspace -- --new-session /Users/shreyashankar/Documents/projects/ai-evals-for-engineers
`.trim());
	process.exit(0);
}

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkgRoot = join(__dirname, '..');
const viteBin = join(pkgRoot, 'node_modules', 'vite', 'bin', 'vite.js');
/** @type {import('node:child_process').ChildProcess | null} */
let child = null;
let firstSpawn = true;
let restarting = false;
let stopping = false;

function spawnDevServer() {
	const docwriterRoot = resolveWorkspaceRoot(rootArg, process.env.DOCWRITER_ROOT);
	mkdirSync(docwriterRoot, { recursive: true });
	const viteArgs = ['dev', '--host', hostArg, '--port', portArg || '5173'];
	if (openBrowser && firstSpawn) viteArgs.push('--open');
	firstSpawn = false;

	console.log(`\n  docwriter dev  http://${hostArg === '0.0.0.0' ? 'localhost' : hostArg}:${portArg || '5173'}`);
	console.log(`  workspace      ${docwriterRoot}`);
	if (modelArg) console.log(`  model          ${modelArg}`);
	if (newSession) console.log('  session        new (cleared persisted context)');
	console.log('');

	const next = spawn(process.execPath, [viteBin, ...viteArgs], {
		cwd: pkgRoot,
		env: {
			...process.env,
			DOCWRITER_ROOT: docwriterRoot,
			...(apiKey ? { ANTHROPIC_API_KEY: apiKey } : {}),
			...(modelArg ? { DOCWRITER_DEFAULT_MODEL: modelArg } : {}),
			...(newSession ? { DOCWRITER_NEW_SESSION: '1' } : {})
		},
		stdio: ['inherit', 'inherit', 'inherit', 'ipc']
	});
	child = next;
	next.on('error', (error) => {
		console.error('[docwriter] Development server failed to start:', error.message);
		process.exit(1);
	});
	next.on('exit', (code, signal) => {
		if (restarting) return;
		if (stopping || signal === 'SIGINT' || signal === 'SIGTERM') process.exit(0);
		process.exit(code ?? 1);
	});
	watchForRestart(next, () => void restartDevServer());
}

async function restartDevServer() {
	if (restarting || stopping || !child) return;
	restarting = true;
	console.log('[docwriter] Restart requested; flushing the current workspace...');
	await new Promise((resolveDelay) => setTimeout(resolveDelay, 300));
	const previous = child;
	child = null;
	await stopChild(previous);
	if (stopping) return;
	spawnDevServer();
	restarting = false;
}

for (const signal of ['SIGINT', 'SIGTERM']) {
	process.on(signal, () => {
		stopping = true;
		if (child && !child.killed) child.kill(signal);
	});
}

spawnDevServer();
