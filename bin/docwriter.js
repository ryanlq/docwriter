#!/usr/bin/env node
/**
 * docwriter — AI-assisted markdown editor CLI
 *
 * Usage:
 *   docwriter [options] [directory]
 *
 * Options:
 *   -p, --port <number>   Port to listen on (default: 7723, or next free port)
 *       --host [addr]     Bind address (default: 127.0.0.1; bare --host → 0.0.0.0)
 *       --no-open         Don't open a browser window on start
 *   -w, --watch           Reload the UI when workspace files change on disk
 *       --restart         Auto-restart the server if it crashes
 *       --root <dir>      Workspace root (default: saved UI folder, then cwd)
 *       --version         Print version and exit
 *       --api-key <key>   Anthropic API key (overrides ANTHROPIC_API_KEY env var)
 *       --model <name>    Fallback model ID, used only when the app sends no model
 *       --new-session     Clear the persisted AI session — start a fresh conversation
 *   -h, --help            Show this help
 *
 * Auth:
 *   If you have a Claude.ai subscription, just run `docwriter` — no API key needed.
 *   The tool uses credentials stored by `claude login` automatically.
 *   To use the API instead: set ANTHROPIC_API_KEY or pass --api-key.
 *
 * Examples:
 *   docwriter                     # open the saved default, or cwd
 *   docwriter ~/projects/mybook   # open a specific directory
 *   docwriter --port 8080 --watch # custom port + live file-watch
 *   docwriter --host              # expose to your local network (0.0.0.0)
 */

import { createServer } from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, extname, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync, watch as fsWatch } from 'node:fs';
import { resolveWorkspaceRoot } from './workspace-config.mjs';
import { stopChild, watchForRestart } from './supervised-process.mjs';

// ---------------------------------------------------------------------------
// Argument parsing (no external deps, pure stdlib)
// ---------------------------------------------------------------------------
const argv = process.argv.slice(2);

// Subcommand: `docwriter doctor [workspace] [flags]` — inspect and repair a
// workspace's .docwriter state (orphans, pending proposals, threads,
// seq gaps). See bin/docwriter-doctor.js.
if (argv[0] === 'doctor') {
	const { spawnSync } = await import('node:child_process');
	const doctorPath = join(dirname(fileURLToPath(import.meta.url)), 'docwriter-doctor.js');
	const res = spawnSync(process.execPath, [doctorPath, ...argv.slice(1)], { stdio: 'inherit' });
	process.exit(res.status ?? 0);
}

let portArg = null;
let hostArg = '127.0.0.1';
let openBrowser = true;
let watchFlag = false;
let restartFlag = false;
let rootArg = null;
let apiKey = null;
let modelArg = null;
let newSession = false;
let showHelp = false;
let showVersion = false;

for (let i = 0; i < argv.length; i++) {
	const a = argv[i];
	if (a === '-h' || a === '--help') {
		showHelp = true;
	} else if (a === '--version') {
		showVersion = true;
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
		portArg = parseInt(argv[++i] ?? '', 10);
	} else if (a.startsWith('--port=')) {
		portArg = parseInt(a.slice(7), 10);
	} else if (a === '-p' && argv[i + 1] && !argv[i + 1].startsWith('-')) {
		portArg = parseInt(argv[++i], 10);
	} else if (a === '--host') {
		// bare --host → expose to network; --host <addr> → specific address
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
	} else if (a === '-w' || a === '--watch') {
		watchFlag = true;
	} else if (a === '--restart') {
		restartFlag = true;
	} else if (a === '--root') {
		rootArg = argv[++i];
	} else if (a.startsWith('--root=')) {
		rootArg = a.slice(7);
	} else if (!a.startsWith('-')) {
		// Positional: workspace directory
		rootArg = a;
	}
}

// Read version from package.json (next to bin/).
const __dirnameEarly = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(join(__dirnameEarly, '..', 'package.json'), 'utf8'));

if (showVersion) {
	console.log(pkg.version);
	process.exit(0);
}

if (showHelp) {
	console.log(`
docwriter ${pkg.version} — AI-assisted markdown editor

Usage: docwriter [options] [directory]

Options:
  -p, --port <number>   Port (default: 7723 or next free)
      --host [addr]     Bind addr (bare --host → 0.0.0.0 for LAN access)
      --no-open         Don't open browser on start
  -w, --watch           Reload UI when workspace files change
      --restart         Auto-restart server on crash
      --root <dir>      Workspace root (default: saved UI folder, then cwd)
      --version         Print version and exit
      --api-key <key>   Anthropic API key (overrides ANTHROPIC_API_KEY)
      --model <name>    Fallback model ID, used only when the app sends no model
      --new-session     Start a fresh AI conversation (clear persisted session)
  -h, --help            Show this help

Auth:
  Claude.ai subscription: just run docwriter — no API key needed.
  API key: set ANTHROPIC_API_KEY env var or pass --api-key.

Launch order:
  A directory argument or --root wins, then DOCWRITER_ROOT, then the folder
  saved in Settings, then the current directory.

Examples:
  docwriter
  docwriter ~/projects/mybook
  docwriter --port 8080 --watch
  docwriter --host --watch          # LAN + live reload
  docwriter --new-session           # fresh conversation on start
  docwriter doctor [dir]            # inspect/repair .docwriter state
`.trim());
	process.exit(0);
}

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------
const __dirname = __dirnameEarly;
const pkgRoot = join(__dirname, '..');
const buildDir = join(pkgRoot, 'build');
const serverEntry = join(buildDir, 'index.js');

let docwriterRoot = resolveWorkspaceRoot(rootArg, process.env.DOCWRITER_ROOT);
let stateDir = join(docwriterRoot, '.docwriter');
let lockPath = join(stateDir, 'server.pid');

function readLockPid() {
	try {
		const n = parseInt(readFileSync(lockPath, 'utf8').trim(), 10);
		return Number.isInteger(n) && n > 0 ? n : null;
	} catch {
		return null;
	}
}

function pidAlive(pid) {
	try {
		process.kill(pid, 0);
		return true;
	} catch (err) {
		return err.code === 'EPERM'; // exists, owned by another user
	}
}

function releaseLock() {
	try {
		if (readLockPid() === process.pid) unlinkSync(lockPath);
	} catch {
		/* best-effort */
	}
}

/** Switch the lock only after the previous server has released its SQLite
 * handle. The controlled-restart path calls this again with the newly saved
 * default workspace. */
function acquireWorkspaceLock(nextRoot) {
	releaseLock();
	docwriterRoot = nextRoot;
	stateDir = join(docwriterRoot, '.docwriter');
	lockPath = join(stateDir, 'server.pid');

	const priorPid = readLockPid();
	if (priorPid && priorPid !== process.pid && pidAlive(priorPid)) {
		console.error(
			`\n[docwriter] another instance (pid ${priorPid}) is already serving ${docwriterRoot}.` +
				`\n  Stop it first, or delete ${lockPath} if you are sure it is stale.\n`
		);
		return false;
	}
	mkdirSync(stateDir, { recursive: true });
	writeFileSync(lockPath, String(process.pid));
	return true;
}

if (!acquireWorkspaceLock(docwriterRoot)) process.exit(1);
process.on('exit', releaseLock);

// Ensure we have a built server.
if (!existsSync(serverEntry)) {
	console.error('[docwriter] No build found — running npm run build...');
	const { execSync } = await import('node:child_process');
	execSync('npm run build', { cwd: pkgRoot, stdio: 'inherit' });
}

// ---------------------------------------------------------------------------
// Port selection
// ---------------------------------------------------------------------------
async function getFreePort(preferred, host) {
	const bindHost = host || '127.0.0.1';
	return new Promise((resolve) => {
		const s = createServer();
		s.listen(preferred ?? 7723, bindHost, () => {
			const port = s.address().port;
			s.close(() => resolve(port));
		});
		s.on('error', () => {
			// Preferred port busy — pick a random free one.
			const s2 = createServer();
			s2.listen(0, bindHost, () => {
				const port = s2.address().port;
				s2.close(() => resolve(port));
			});
		});
	});
}

/** True when `port` can be bound right now on `host` (default loopback).
 * MUST probe the same host the child will bind: on Windows, 0.0.0.0:PORT and
 * 127.0.0.1:PORT can coexist, so probing the wildcard said "free" while the
 * child died with EADDRINUSE on 127.0.0.1. Used to fail fast on an explicit
 * --port instead of letting the child die after the browser was pointed at it. */
async function isPortFree(portToCheck, host) {
	const bindHost = host || '127.0.0.1';
	return new Promise((resolve) => {
		const s = createServer();
		s.once('error', () => resolve(false));
		s.listen(portToCheck, bindHost, () => s.close(() => resolve(true)));
	});
}

let port;
if (isNaN(portArg) || !portArg) {
	port = await getFreePort(undefined, hostArg);
} else if (portArg < 1 || portArg > 65535) {
	console.error(`[docwriter] invalid --port ${portArg} (expected 1-65535)`);
	process.exit(1);
} else if (!(await isPortFree(portArg, hostArg))) {
	console.error(`\n[docwriter] port ${portArg} is already in use.`);
	console.error(
		process.platform === 'win32'
			? `  Find the process:  netstat -ano | findstr :${portArg}`
			: `  Find the process:  lsof -i :${portArg}`
	);
	console.error('  Stop it, or pass a different --port (omit --port to auto-pick).\n');
	process.exit(1);
} else {
	port = portArg;
}
const origin = `http://${hostArg === '0.0.0.0' ? 'localhost' : hostArg}:${port}`;

// The Y.Doc sync WebSocket server needs its own port. Prefer 3001 but fall
// back to any free port (e.g. when another docwriter / dev server instance
// already holds it). An explicit DOCWRITER_WS_PORT env var wins — and is
// prechecked, since a busy explicit value used to kill the WS server at boot.
const wsPortEnv = parseInt(process.env.DOCWRITER_WS_PORT ?? '', 10);
let wsPort;
if (wsPortEnv) {
	if (!(await isPortFree(wsPortEnv, hostArg))) {
		console.error(
			`\n[docwriter] DOCWRITER_WS_PORT=${wsPortEnv} is already in use — stop the process holding it, or unset DOCWRITER_WS_PORT to auto-pick.\n`
		);
		process.exit(1);
	}
	wsPort = wsPortEnv;
} else {
	wsPort = await getFreePort(3001, hostArg);
}

/** True when a Claude Code login exists on disk (what the SDK actually
 * reads). The old banner claimed "claude.ai subscription" whenever no API
 * key was set — true or not — so a first-run with no credential looked
 * healthy right up to the first silent, auth-less turn. */
function hasClaudeLogin() {
	if (process.env.CLAUDE_CODE_OAUTH_TOKEN) return true;
	if (existsSync(join(homedir(), '.claude', '.credentials.json'))) return true;
	if (process.platform === 'darwin') {
		try {
			return (
				spawnSync('security', ['find-generic-password', '-s', 'Claude Code-credentials'], {
					stdio: 'ignore'
				}).status === 0
			);
		} catch {
			return false;
		}
	}
	return false;
}

const hasApiKey = !!(apiKey || process.env.ANTHROPIC_API_KEY);
const authLabel = hasApiKey
	? 'api key'
	: hasClaudeLogin()
		? 'claude.ai subscription (login found)'
		: 'not configured — set an API key or run `claude /login`';

console.log(`\n  docwriter  ${origin}`);
console.log(`  workspace  ${docwriterRoot}`);
console.log(`  state      ${join(docwriterRoot, '.docwriter')}`);
console.log(`  auth       ${authLabel}`);
// State follows the workspace directory, not the shell's cwd. When both
// have a .docwriter, someone inspecting "the database" will likely open
// the wrong (stale) one — say so up front.
if (resolve(process.cwd()) !== docwriterRoot && existsSync(join(process.cwd(), '.docwriter'))) {
	console.log(
		`  note       a different .docwriter exists in ${process.cwd()} — this session's state lives in ${join(docwriterRoot, '.docwriter')}`
	);
}
if (modelArg) console.log(`  model      ${modelArg}`);
if (watchFlag) console.log('  watch      on (file changes → browser reload)');
if (restartFlag) console.log('  restart    on crash');
if (newSession) console.log('  session    new (cleared persisted context)');
console.log('');

// ---------------------------------------------------------------------------
// Server spawn (wrapped in restart loop if --restart)
// ---------------------------------------------------------------------------
const MAX_CONSECUTIVE_CRASHES = 10;
let consecutiveCrashes = 0;
let childStartedAt = 0;
let restarting = false;
let shuttingDown = false;
/** @type {import('node:child_process').ChildProcess | null} */
let server = null;

function spawnServer() {
	childStartedAt = Date.now();
	const next = spawn(process.execPath, [serverEntry], {
		cwd: pkgRoot,
		env: {
			...process.env,
			DOCWRITER_ROOT: docwriterRoot,
			PORT: String(port),
			HOST: hostArg,
			ORIGIN: origin,
			// Same value twice: the server binds DOCWRITER_WS_PORT, and the
			// browser reads PUBLIC_DOCWRITER_WS_PORT via $env/dynamic/public
			// to know where to connect.
			DOCWRITER_WS_PORT: String(wsPort),
			PUBLIC_DOCWRITER_WS_PORT: String(wsPort),
			// Auth: --api-key overrides the env var (or inherits it if not passed).
			...(apiKey ? { ANTHROPIC_API_KEY: apiKey } : {}),
			// CLI model default; render endpoint reads this as fallback.
			...(modelArg ? { DOCWRITER_DEFAULT_MODEL: modelArg } : {}),
			// Signals hooks.server.ts to clear the persisted session on startup.
			...(newSession ? { DOCWRITER_NEW_SESSION: '1' } : {})
		},
		stdio: ['inherit', 'inherit', 'inherit', 'ipc']
	});
	server = next;

	next.on('error', (err) => {
		console.error('[docwriter] Server error:', err.message);
		if (!restartFlag) {
			releaseLock();
			process.exit(1);
		}
	});

	next.on('exit', (code, signal) => {
		if (shuttingDown) {
			// We asked it to stop; the exit status is expected, not a crash.
			releaseLock();
			process.exit(0);
		}
		if (restarting) return;
		// A run that survived a minute wasn't a crash loop — reset the count
		// so a long-lived server that eventually dies still gets restarted.
		if (Date.now() - childStartedAt > 60_000) consecutiveCrashes = 0;
		consecutiveCrashes++;
		if (!restartFlag) {
			releaseLock();
			process.exit(code ?? 1);
		}
		if (consecutiveCrashes > MAX_CONSECUTIVE_CRASHES) {
			console.error(
				`[docwriter] Server crashed ${MAX_CONSECUTIVE_CRASHES} times in a row — giving up. Fix the error above, then restart.`
			);
			releaseLock();
			process.exit(1);
		}
		// Exponential backoff (1 s → 30 s cap): a crash-on-boot bug used to
		// respawn every second forever, spamming the terminal.
		const delayMs = Math.min(1000 * 2 ** (consecutiveCrashes - 1), 30_000);
		console.error(
			`[docwriter] Server exited (${code ?? signal}) — restarting in ${Math.round(delayMs / 1000)} s (attempt ${consecutiveCrashes}/${MAX_CONSECUTIVE_CRASHES})...`
		);
		server = null;
		setTimeout(() => {
			if (!shuttingDown && !restarting) spawnServer();
		}, delayMs);
	});

	watchForRestart(next, () => void restartServer());
	return next;
}

/** Parent-owned controlled restart: the HTTP child only asks; it never kills
 * itself or its supervisor. Ports stay fixed while the workspace and lock are
 * re-resolved from the launch precedence. */
async function restartServer() {
	if (restarting || shuttingDown || !server) return;
	restarting = true;
	console.log('[docwriter] Restart requested; flushing the current workspace...');
	// Let the HTTP response reach the browser before the server closes.
	await new Promise((resolveDelay) => setTimeout(resolveDelay, 300));
	const previous = server;
	server = null;
	await stopChild(previous);
	if (shuttingDown) return;

	consecutiveCrashes = 0;
	stopWorkspaceWatcher();
	const nextRoot = resolveWorkspaceRoot(rootArg, process.env.DOCWRITER_ROOT);
	if (!acquireWorkspaceLock(nextRoot)) process.exit(1);
	console.log(`\n  workspace  ${docwriterRoot}`);
	console.log(`  state      ${stateDir}\n`);
	startWorkspaceWatcher();
	spawnServer();
	restarting = false;
}

spawnServer();

// Ask the child to flush and close, but don't exit before it does: the child
// owns the SQLite handle and the websocket listener. IPC is also used on
// Windows, where forwarding SIGTERM would terminate without running cleanup.
for (const sig of ['SIGINT', 'SIGTERM']) {
	process.on(sig, () => {
		if (shuttingDown) return;
		shuttingDown = true;
		stopWorkspaceWatcher();
		const current = server;
		if (!current) {
			releaseLock();
			process.exit(0);
		}
		void stopChild(current, 5_000).finally(() => {
			releaseLock();
			process.exit(0);
		});
	});
}

// ---------------------------------------------------------------------------
// Browser open (after the server has had a moment to bind)
// ---------------------------------------------------------------------------
await new Promise((r) => setTimeout(r, 900));

if (openBrowser) {
	// `start` is a cmd.exe builtin, not an executable: spawning it directly
	// fails with ENOENT on Windows. Route through `cmd /c start` instead, with
	// an empty title argument so `start` does not treat the URL as a title.
	// A failure to open the browser must never crash the server.
	const open =
		process.platform === 'win32'
			? spawn('cmd', ['/c', 'start', '', origin], { detached: true, stdio: 'ignore' })
			: spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [origin], {
					detached: true,
					stdio: 'ignore'
				});
	open.on('error', () => {});
	open.unref();
}

// ---------------------------------------------------------------------------
// File watcher (--watch)
// ---------------------------------------------------------------------------
/** @type {import('node:fs').FSWatcher | null} */
let workspaceWatcher = null;
/** @type {ReturnType<typeof setTimeout> | null} */
let watchDebounce = null;

function stopWorkspaceWatcher() {
	if (watchDebounce) clearTimeout(watchDebounce);
	watchDebounce = null;
	try {
		workspaceWatcher?.close();
	} catch {
		/* already closed */
	}
	workspaceWatcher = null;
}

function startWorkspaceWatcher() {
	if (!watchFlag || workspaceWatcher) return;
	// Debounce: coalesce rapid saves (including multi-file `git pull`s) into
	// one reload after 150 ms without losing the individual changed paths.
	const pendingFiles = new Set();
	let pendingUnnamedChange = false;

	// Server-managed state (.docwriter/*) must never trigger reloads — the
	// server writes there on every keystroke/settings change. Note fs.watch
	// filenames are RELATIVE to the workspace root, so anchor with (^|sep).
	const IGNORE_RE =
		/(^|[/\\])\.docwriter[/\\]|(^|[/\\])\.git[/\\]|node_modules[/\\]|\.svelte-kit[/\\]/;

	// Keep this aligned with the writing/source files users can open and the
	// generated outputs DocWriter can preview. In particular, the documented
	// Overleaf workflow relies on .tex/.bib changes from `git pull` reaching
	// the browser, while PDF/HTML/image changes need to refresh open previews.
	const SOURCE_EXTS = new Set([
		'.md',
		'.markdown',
		'.txt',
		'.json',
		'.yaml',
		'.yml',
		'.tex',
		'.ltx',
		'.sty',
		'.cls',
		'.bib'
	]);
	const PREVIEW_EXTS = new Set([
		'.pdf',
		'.html',
		'.htm',
		'.svg',
		'.png',
		'.jpg',
		'.jpeg',
		'.gif',
		'.webp'
	]);
	const WATCH_EXTS = new Set([...SOURCE_EXTS, ...PREVIEW_EXTS]);

	function scheduleReload(filename) {
		const changedFile =
			typeof filename === 'string'
				? filename
				: filename == null
					? ''
					: filename.toString();
		if (IGNORE_RE.test(changedFile)) return;
		const ext = changedFile ? extname(changedFile).toLowerCase() : '';
		if (changedFile && !WATCH_EXTS.has(ext)) return;

		if (changedFile) pendingFiles.add(changedFile);
		else pendingUnnamedChange = true;

		clearTimeout(watchDebounce);
		watchDebounce = setTimeout(async () => {
			const files = [...pendingFiles];
			const unnamedChange = pendingUnnamedChange;
			const sourceFiles = files.filter((file) =>
				SOURCE_EXTS.has(extname(file).toLowerCase())
			);
			pendingFiles.clear();
			pendingUnnamedChange = false;
			try {
				if (sourceFiles.length > 0 || unnamedChange) {
					await fetch(`http://127.0.0.1:${port}/api/live`, {
						method: 'POST',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({
							event: 'reload',
							...(sourceFiles.length === 1 && !unnamedChange
								? { file: sourceFiles[0] }
								: {}),
							...(sourceFiles.length > 0 ? { files: sourceFiles } : {})
						})
					});
				}

				// The main UI reload above refreshes source tabs and the file
				// tree. Preview windows listen for preview_ready separately so
				// an externally rebuilt PDF/HTML/image refreshes in place too.
				await Promise.all(
					files
						.filter((file) => PREVIEW_EXTS.has(extname(file).toLowerCase()))
						.map((file) =>
							fetch(`http://127.0.0.1:${port}/api/live`, {
								method: 'POST',
								headers: { 'Content-Type': 'application/json' },
								body: JSON.stringify({
									event: 'preview_ready',
									path: resolve(docwriterRoot, file)
								})
							})
						)
				);
			} catch {
				// Server may be restarting — ignore.
			}
		}, 150);
	}

	try {
		workspaceWatcher = fsWatch(docwriterRoot, { recursive: true }, (_event, filename) => {
			scheduleReload(filename);
		});
		console.log(`[docwriter] Watching ${docwriterRoot} for changes...`);
	} catch (err) {
		console.warn('[docwriter] --watch: could not start file watcher:', err.message);
	}
}

startWorkspaceWatcher();
