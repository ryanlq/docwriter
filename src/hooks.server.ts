/**
 * SvelteKit server hooks — runs once at server startup.
 *
 * Handles one-shot CLI flags that are communicated via environment variables:
 *   DOCWRITER_NEW_SESSION=1   — clear the persisted SDK session ID so the
 *                               next render starts a fresh conversation.
 */
import type { Handle } from '@sveltejs/kit';
import { randomUUID } from 'node:crypto';
import { getRules, getSessionId, setSessionId } from '$lib/server/runtime-state';
import { stampWorkspaceDir } from '$lib/server/document-files';
import { syncRulesToClaudeMemory } from '$lib/server/claude-memory';
import { installBundledSkills } from '$lib/server/skills-install';
import { createWsServer } from '$lib/server/ws-server';
import { loadGlobalKeys, loadRepoEnv } from '$lib/server/api-keys';
import { failInterruptedStyleRun } from '$lib/server/style-analysis/interrupted-run';
import { installShutdownHandlers } from '$lib/server/shutdown';

// Load repo .env, then ~/.docwriter/keys.env into process.env so provider API
// keys are available before any render path reads process.env.<KEY>. The
// global store does not override repo .env or real shell env.
loadRepoEnv();
loadGlobalKeys();

// A fresh UUID per server process. Clients compare this against the one they
// last synced with; a mismatch means they're talking to a different server
// instance than the one their in-memory Y.Docs were synced against, so
// those Y.Docs must be discarded before the WebSocket provider attaches —
// otherwise stale client state syncs up and the server flushes it back to
// disk, silently overwriting external edits made while docwriter was down.
// Stashed on globalThis so the same module scope survives Vite HMR.
const SERVER_INSTANCE_ID_KEY = '__docwriterServerInstanceId';
const globalAny = globalThis as unknown as Record<string, string | undefined>;
if (!globalAny[SERVER_INSTANCE_ID_KEY]) {
	globalAny[SERVER_INSTANCE_ID_KEY] = randomUUID();
	// A style pass only exists in memory, so one that was running when the
	// process stopped can never finish. Mark it failed before anything reads
	// the profile, or the status pill sits on "Analyzing references" for good.
	// Inside this guard so Vite HMR re-executions never re-run it: mid-session
	// there may be a genuinely live pass this must not touch.
	failInterruptedStyleRun();
	// Name the workspace this .docwriter belongs to (and warn if the folder
	// was moved/copied), so a stale state dir elsewhere is identifiable.
	stampWorkspaceDir();
}

// Install DocWriter's bundled project skill(s) into the workspace's
// `.claude/skills/` dir so the SDK picks them up via the 'project'
// settingSource. Idempotent — only overwrites the built-in skill files.
installBundledSkills();

// Start the Hocuspocus WebSocket Y.Doc sync server on a separate port
// alongside Vite's HTTP server. Module-scope singleton guard keeps Vite
// HMR (which re-executes this file on save) from double-binding.
const WS_PORT = parseInt(process.env.DOCWRITER_WS_PORT ?? '', 10) || 3001;
// Same interface as the HTTP server: loopback unless `--host` set HOST.
// (Hocuspocus would otherwise bind 0.0.0.0 and expose Y.Doc sync to the LAN.)
const WS_ADDRESS = process.env.HOST || '127.0.0.1';
let wsServer: ReturnType<typeof createWsServer> | null = (globalThis as unknown as { __docwriterWsServer?: ReturnType<typeof createWsServer> }).__docwriterWsServer ?? null;
if (!wsServer) {
	try {
		wsServer = createWsServer(WS_PORT, WS_ADDRESS);
		// `listen()` is async and reports failures (EADDRINUSE, EACCES) via the
		// http server's 'error' event, NOT the promise — an uncaught event
		// crashed the whole app at boot when the WS port was taken. Degrade to
		// "no live sync" with a clear, actionable message instead.
		wsServer.httpServer.on('error', (err: NodeJS.ErrnoException) => {
			if (err.code === 'EADDRINUSE') {
				console.error(
					`[docwriter] Y.Doc sync port ${WS_PORT} is already in use — real-time editing is disabled. ` +
						`Stop the other docwriter/dev-server instance, or set DOCWRITER_WS_PORT to a free port.`
				);
			} else {
				console.error(`[docwriter] Y.Doc WebSocket server failed: ${err.message}`);
			}
		});
		// Start the underlying HTTP server OURSELVES with `host`: Hocuspocus v3
		// passes its `address` option through to net.listen(), which only knows
		// `host` — the value is silently ignored and the socket binds 0.0.0.0.
		// (Verified: config.address honored, `get address()` still reports `::`.)
		// The WS upgrade handler is already attached to this server, so skipping
		// hocuspocus.listen() loses nothing we use (no onListen extensions).
		wsServer.httpServer.listen({ port: WS_PORT, host: WS_ADDRESS }, () => {
			console.log(`[docwriter] Y.Doc sync listening on ws://${WS_ADDRESS}:${WS_PORT}`);
		});
		(globalThis as unknown as { __docwriterWsServer?: ReturnType<typeof createWsServer> }).__docwriterWsServer = wsServer;
	} catch (err) {
		console.error('[docwriter] failed to start Y.Doc WebSocket server:', err);
	}
}

installShutdownHandlers();

// Safety-net re-sync of rules → .claude/CLAUDE.md on every server boot.
// Catches the rare case where a previous mutation landed the DB write
// but crashed before the file write — without this, the drift would
// persist until the next rule edit. Cheap: hash-checked, no-ops when
// the file already matches.
try {
	syncRulesToClaudeMemory(getRules());
} catch {
	/* fresh workspace or DB not yet initialized — ignore */
}

// Run at module load (= server startup), not per-request.
if (process.env.DOCWRITER_NEW_SESSION === '1') {
	try {
		if (getSessionId()) {
			// Overwrite with an empty session; the next query() will create a new one.
			setSessionId('');
			console.log('[docwriter] --new-session: cleared persisted session ID');
		}
	} catch {
		// Fresh workspace or early DB init failure — ignore.
	}
}

// Reject cross-origin mutations. Docwriter's API has no cookie auth (the WS
// uses a process-local instance token), but any random page in the user's
// browser could otherwise POST to 127.0.0.1:7723 — run hooks, edit docs via
// the bridge endpoints, dismiss state. Browsers attach Origin to cross-site
// (and same-origin) POSTs; CLI/curl requests carry none and pass.
// GET/HEAD stay unrestricted (all reads; the SSE bus is a GET).
export const handle: Handle = async ({ event, resolve }) => {
	const method = event.request.method;
	if (method !== 'GET' && method !== 'HEAD') {
		const origin = event.request.headers.get('origin');
		if (origin) {
			const host = event.request.headers.get('host') ?? '';
			let sameHost = false;
			try {
				const parsed = new URL(origin);
				sameHost = parsed.host === host;
			} catch {
				sameHost = false;
			}
			if (!sameHost) {
				return new Response('cross-origin request rejected', { status: 403 });
			}
		}
	}
	return resolve(event);
};
