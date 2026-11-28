#!/usr/bin/env node
/**
 * Isolated workspace restart checks for the production CLI, Vite preview, and
 * dev:workspace launchers, including their real npm script entries. Uses
 * temporary homes, workspaces, and ports only.
 */
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync
} from 'node:fs';
import { createConnection, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright';
import { setDefaultWorkspace } from '../bin/workspace-config.mjs';
import { openFile, REPO_ROOT } from './harness.mjs';

const MODES = process.env.E2E_LAUNCHER
	? [process.env.E2E_LAUNCHER]
	: ['preview', 'start', 'dev'];
const VALID_MODES = new Set(['preview', 'start', 'dev', 'npm-preview', 'npm-start', 'npm-dev']);
for (const mode of MODES) {
	if (!VALID_MODES.has(mode)) throw new Error(`Unknown E2E_LAUNCHER: ${mode}`);
}

function freePort() {
	return new Promise((resolvePort, reject) => {
		const server = createServer();
		server.once('error', reject);
		server.listen(0, '127.0.0.1', () => {
			const port = server.address().port;
			server.close(() => resolvePort(port));
		});
	});
}

async function waitFor(check, label, timeoutMs = 60_000) {
	const deadline = Date.now() + timeoutMs;
	let lastError;
	while (Date.now() < deadline) {
		try {
			const value = await check();
			if (value) return value;
		} catch (error) {
			lastError = error;
		}
		await sleep(250);
	}
	throw new Error(`Timed out waiting for ${label}${lastError ? `: ${lastError.message}` : ''}`);
}

async function getJson(url, init) {
	const response = await fetch(url, { ...init, signal: AbortSignal.timeout(2_000) });
	const body = await response.json();
	if (!response.ok) throw new Error(`${url} returned ${response.status}: ${JSON.stringify(body)}`);
	return body;
}

function canConnect(port) {
	return new Promise((resolveConnect) => {
		const socket = createConnection({ host: '127.0.0.1', port });
		const done = (ok) => {
			socket.destroy();
			resolveConnect(ok);
		};
		socket.once('connect', () => done(true));
		socket.once('error', () => done(false));
		socket.setTimeout(500, () => done(false));
	});
}

function launcherCommand(mode, httpPort) {
	const npmLaunched = mode.startsWith('npm-');
	const launcher = npmLaunched ? mode.slice(4) : mode;
	let script;
	let args;

	if (launcher === 'preview') {
		script = 'bin/docwriter-preview.mjs';
		args = ['--host', '127.0.0.1', '--port', String(httpPort), '--strictPort'];
	} else if (launcher === 'start') {
		script = 'bin/docwriter.js';
		args = ['--no-open', '--host', '127.0.0.1', '--port', String(httpPort)];
	} else {
		script = 'bin/docwriter-dev.js';
		args = ['--no-open', '--host', '127.0.0.1', '--port', String(httpPort)];
	}

	if (npmLaunched) {
		if (!process.env.npm_execpath) {
			throw new Error('npm-launched E2E modes must be started through npm.');
		}
		const npmScript = launcher === 'preview' ? 'preview' : launcher === 'start' ? 'start' : 'dev:workspace';
		return [process.env.npm_execpath, 'run', npmScript, '--', ...args];
	}
	return [script, ...args];
}

function isolatedEnv(home, workspace, httpPort, wsPort) {
	const env = {
		...process.env,
		HOME: home,
		USERPROFILE: home,
		DOCWRITER_WS_PORT: String(wsPort),
		PUBLIC_DOCWRITER_WS_PORT: String(wsPort),
		DOCWRITER_NEW_SESSION: '1',
		NO_COLOR: '1'
	};
	delete env.DOCWRITER_ROOT;
	return env;
}

function captureLogs(child, mode) {
	const logs = [];
	const collect = (chunk) => {
		logs.push(chunk.toString());
		if (logs.length > 400) logs.shift();
		if (process.env.E2E_VERBOSE) process.stdout.write(chunk);
	};
	child.stdout?.on('data', collect);
	child.stderr?.on('data', collect);
	return () => {
		if (process.env.E2E_VERBOSE) return;
		const text = logs.join('');
		const useful = text
			.split('\n')
			.filter((line) => /workspace|Restart requested|Y.Doc sync listening|onAuthenticate|failed|error/i.test(line))
			.slice(-30)
			.join('\n');
		if (useful) console.error(`  ${mode} server log:\n${useful}`);
	};
}

async function stopTree(child) {
	if (!child || child.exitCode !== null || child.signalCode !== null) return;
	const exited = once(child, 'exit');
	if (process.platform === 'win32') {
		spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
	} else {
		child.kill('SIGTERM');
	}
	await Promise.race([exited, sleep(10_000)]);
}

async function waitForPortsClosed(httpPort, wsPort) {
	await waitFor(
		async () => !(await canConnect(httpPort)) && !(await canConnect(wsPort)),
		'test server ports to close',
		15_000
	);
}

async function waitForEditorText(page, text) {
	await page.waitForFunction(
		(snippet) => (document.querySelector('.tiptap-content')?.textContent ?? '').includes(snippet),
		text,
		{ timeout: 30_000 }
	);
}

async function openWorkspaceSettings(page) {
	let lastError;
	for (let attempt = 0; attempt < 3; attempt++) {
		try {
			await page.getByRole('button', { name: 'Settings', exact: true }).click({ timeout: 10_000 });
			const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
			await dialog.waitFor({ state: 'visible', timeout: 5_000 });
			await dialog.getByRole('button', { name: 'Workspace', exact: true }).click({ timeout: 5_000 });
			await dialog.getByRole('heading', { name: 'Workspace', exact: true }).waitFor({ timeout: 5_000 });
			return dialog;
		} catch (error) {
			// Vite can finish a pending full reload just after the restart navigation.
			lastError = error;
		}
	}
	throw lastError;
}

async function waitForWorkspacePath(dialog, path) {
	await dialog.locator('code.path').waitFor({ state: 'visible' });
	await dialog.page().waitForFunction(
		(expected) => Array.from(document.querySelectorAll('[role="dialog"] code.path'))
			.some((node) => node.textContent?.trim() === expected),
		path,
		{ timeout: 60_000 }
	);
}

async function restartFromSettings(page, dialog) {
	// A restarted Vite process has no in-memory transform cache. On Windows the
	// replacement document can take over a minute to cold-compile; keep waiting
	// for the navigation commit rather than treating that as a failed restart.
	const navigation = page.waitForEvent('framenavigated', { timeout: 120_000 });
	await dialog.getByRole('button', { name: 'Restart & apply', exact: true }).click();
	// Vite may keep the load event open while it recompiles, so accept the
	// navigation commit itself. The panel's disappearance is a fallback for a
	// reload that commits just as the event waiter is attached.
	await Promise.race([
		navigation.then(() => 'navigation'),
		dialog.waitFor({ state: 'detached', timeout: 120_000 }).then(() => 'detached')
	]);
	await page.waitForLoadState('domcontentloaded');
}

async function runLauncher(mode, browser) {
	const npmLaunched = mode.startsWith('npm-');
	const tempRoot = mkdtempSync(join(tmpdir(), `docwriter-restart-${mode}-`));
	const home = join(tempRoot, 'home');
	const workspaceA = join(tempRoot, 'workspace a');
	const workspaceB = join(tempRoot, 'workspace b');
	const configPath = join(home, '.docwriter', 'config.json');
	const httpPort = await freePort();
	const wsPort = await freePort();
	const origin = `http://127.0.0.1:${httpPort}`;
	let child;
	let context;
	let page;
	const pageErrors = [];
	const browserLogs = [];
	const startedAt = Date.now();
	const browserLog = (line) => {
		const stamped = `[+${Date.now() - startedAt}ms] ${line}`;
		browserLogs.push(stamped);
		if (browserLogs.length > 200) browserLogs.shift();
		if (process.env.E2E_VERBOSE) console.log(`  [browser] ${stamped}`);
	};
	let showLogs = () => {};

	try {
		mkdirSync(home, { recursive: true });
		mkdirSync(workspaceA, { recursive: true });
		mkdirSync(workspaceB, { recursive: true });
		writeFileSync(join(workspaceA, 'note.md'), '# Restart fixture\n\nOriginal text.\n');
		writeFileSync(join(workspaceB, 'second.md'), '# Second workspace\n\nTarget file.\n');
		setDefaultWorkspace(workspaceA, configPath);

		const [script, ...args] = launcherCommand(mode, httpPort);
		child = spawn(process.execPath, [resolve(REPO_ROOT, script), ...args], {
			cwd: npmLaunched ? REPO_ROOT : workspaceA,
			env: {
				...isolatedEnv(home, workspaceA, httpPort, wsPort),
				...(npmLaunched ? { npm_config_cache: join(home, '.npm') } : {})
			},
			stdio: ['ignore', 'pipe', 'pipe']
		});
		showLogs = captureLogs(child, mode);

		await waitFor(async () => (await getJson(`${origin}/api/workspace`)).currentWorkspace === workspaceA, `${mode} startup`);
		await getJson(`${origin}/api/session`, {
			method: 'PUT',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ locale: 'en' })
		});
		const firstSession = await getJson(`${origin}/api/session`);

		context = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'en-US' });
		await context.addInitScript(() => {
			localStorage.setItem('docwriter.showFilesPane', 'true');
			localStorage.setItem('docwriter-locale', 'en');
		});
		page = await context.newPage();
		page.setDefaultNavigationTimeout(60_000);
		page.on('pageerror', (error) => pageErrors.push(error.message));
		page.on('console', (message) => {
			browserLog(`[${message.type()}] ${message.text()}`);
		});
		page.on('framenavigated', (frame) => {
			if (frame !== page.mainFrame()) return;
			browserLog(`[navigation] ${frame.url()}`);
		});
		page.on('requestfailed', (request) => {
			browserLog(`[request-failed:${request.resourceType()}] ${request.url()} ${request.failure()?.errorText}`);
		});
		await page.goto(origin, { waitUntil: 'domcontentloaded' });
		await openFile(page, 'note.md');
		await waitForEditorText(page, 'Original text.');

		const editor = page.locator('.tiptap-content');
		await editor.click();
		await page.keyboard.press('Control+End');
		await page.keyboard.type('Flushed before restart.');

		let dialog = await openWorkspaceSettings(page);
		await dialog.getByLabel('Default workspace', { exact: true }).fill(workspaceB);
		await restartFromSettings(page, dialog);

		await waitFor(
			async () => {
				const settings = await getJson(`${origin}/api/workspace`);
				const session = await getJson(`${origin}/api/session`);
				return settings.currentWorkspace === workspaceB && session.serverInstanceId !== firstSession.serverInstanceId;
			},
			`${mode} to switch to workspace B`
		);
		if (!readFileSync(join(workspaceA, 'note.md'), 'utf8').includes('Flushed before restart.')) {
			throw new Error(`${mode} did not flush the live editor before restart`);
		}

		dialog = await openWorkspaceSettings(page);
		await waitForWorkspacePath(dialog, workspaceB);
		if (process.env.E2E_SCREENSHOT_DIR) {
			mkdirSync(process.env.E2E_SCREENSHOT_DIR, { recursive: true });
			await page.screenshot({
				path: join(process.env.E2E_SCREENSHOT_DIR, `${mode}-workspace-b.png`),
				fullPage: true
			});
		}
		await dialog.getByRole('button', { name: 'Close settings', exact: true }).click();
		await openFile(page, 'second.md');
		await waitForEditorText(page, 'Second workspace');
		const secondSession = await getJson(`${origin}/api/session`);

		if (npmLaunched) {
			if (pageErrors.length > 0) throw new Error(`${mode} browser errors: ${pageErrors.join('; ')}`);
			console.log(`PASS ${mode}: actual npm entry, saved default, live flush, same ports, browser reload`);
			return;
		}

		dialog = await openWorkspaceSettings(page);
		await dialog.getByRole('button', { name: 'Clear default', exact: true }).click();
		await dialog.getByText('Default workspace cleared.', { exact: false }).waitFor();
		await restartFromSettings(page, dialog);
		await waitFor(
			async () => {
				const settings = await getJson(`${origin}/api/workspace`);
				const session = await getJson(`${origin}/api/session`);
				return settings.currentWorkspace === workspaceA && settings.defaultWorkspace === null && session.serverInstanceId !== secondSession.serverInstanceId;
			},
			`${mode} to clear the default and return to workspace A`
		);

		dialog = await openWorkspaceSettings(page);
		await waitForWorkspacePath(dialog, workspaceA);
		if (JSON.parse(readFileSync(configPath, 'utf8')).defaultWorkspace !== undefined) {
			throw new Error(`${mode} left a cleared default in the global config`);
		}
		if (mode === 'start') {
			if (!existsSync(join(workspaceA, '.docwriter', 'server.pid'))) {
				throw new Error('start did not recreate the lock in workspace A');
			}
			if (existsSync(join(workspaceB, '.docwriter', 'server.pid'))) {
				throw new Error('start left the lock behind in workspace B');
			}
		}
		if (pageErrors.length > 0) throw new Error(`${mode} browser errors: ${pageErrors.join('; ')}`);
		console.log(`PASS ${mode}: saved default, live flush, same ports, browser reload, clear default`);
	} catch (error) {
		showLogs();
		if (pageErrors.length > 0) console.error(`  ${mode} browser errors: ${pageErrors.join('; ')}`);
		if (browserLogs.length > 0) {
			console.error(`  ${mode} recent browser log:\n${browserLogs.slice(-80).join('\n')}`);
		}
		if (page && process.env.E2E_SCREENSHOT_DIR) {
			await page.screenshot({
				path: join(process.env.E2E_SCREENSHOT_DIR, `${mode}-failure.png`),
				fullPage: true
			}).catch(() => {});
		}
		throw error;
	} finally {
		await context?.close();
		await stopTree(child);
		if (child) await waitForPortsClosed(httpPort, wsPort);
		rmSync(tempRoot, { recursive: true, force: true });
	}
}

async function verifyUnsupervisedFallback() {
	const tempRoot = mkdtempSync(join(tmpdir(), 'docwriter-restart-unsupervised-'));
	const workspace = join(tempRoot, 'workspace');
	const httpPort = await freePort();
	const wsPort = await freePort();
	const origin = `http://127.0.0.1:${httpPort}`;
	let child;
	try {
		mkdirSync(workspace, { recursive: true });
		child = spawn(process.execPath, [join(REPO_ROOT, 'build', 'index.js')], {
			cwd: workspace,
			env: {
				...isolatedEnv(join(tempRoot, 'home'), workspace, httpPort, wsPort),
				PORT: String(httpPort),
				HOST: '127.0.0.1',
				ORIGIN: origin
			},
			stdio: ['ignore', 'pipe', 'pipe']
		});
		const showLogs = captureLogs(child, 'unsupervised');
		try {
			await waitFor(async () => (await getJson(`${origin}/api/workspace`)).currentWorkspace === workspace, 'unsupervised startup');
			const before = await getJson(`${origin}/api/session`);
			const response = await fetch(`${origin}/api/workspace/restart`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: '{}',
				signal: AbortSignal.timeout(2_000)
			});
			const body = await response.json();
			if (response.status !== 503 || body.error !== 'restartUnavailable') {
				throw new Error(`unsupervised restart returned ${response.status}: ${JSON.stringify(body)}`);
			}
			const after = await getJson(`${origin}/api/session`);
			if (after.serverInstanceId !== before.serverInstanceId) {
				throw new Error('unsupervised restart stopped the server instead of returning 503');
			}
			console.log('PASS unsupervised: restart API returns 503 and keeps the server running');
		} catch (error) {
			showLogs();
			throw error;
		}
	} finally {
		await stopTree(child);
		if (child) await waitForPortsClosed(httpPort, wsPort);
		rmSync(tempRoot, { recursive: true, force: true });
	}
}

const browser = await chromium.launch({
	headless: true,
	...(process.platform === 'win32' ? { channel: process.env.E2E_BROWSER_CHANNEL || 'msedge' } : {})
});
try {
	for (const mode of MODES) await runLauncher(mode, browser);
	await verifyUnsupervisedFallback();
} finally {
	await browser.close();
}
