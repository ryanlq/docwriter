import { closeDb } from './db';
import { flushAllDirtyMarkdown } from './ydoc-persistence';
import { closeWsServer } from './ws-server';

const SHUTDOWN_REQUEST = 'docwriter:shutdown-request';
const RESTART_REQUEST = 'docwriter:restart-request';

type ShutdownHolder = {
	installed?: boolean;
	exiting?: boolean;
	restartRequested?: boolean;
	shutdownPromise?: Promise<void>;
};

function holder(): ShutdownHolder {
	const globalAny = globalThis as unknown as {
		__docwriterShutdownState?: ShutdownHolder;
	};
	return (globalAny.__docwriterShutdownState ??= {});
}

async function runShutdown(): Promise<void> {
	const failed = flushAllDirtyMarkdown();
	if (failed.length > 0) {
		console.warn(`[docwriter] ${failed.length} document(s) could not be flushed before shutdown.`);
	}
	await closeWsServer();
	closeDb();
}

/** Flush documents, close collaboration, then close SQLite exactly once. */
export function shutdownServer(): Promise<void> {
	const state = holder();
	if (state.shutdownPromise) return state.shutdownPromise;
	state.shutdownPromise = runShutdown();
	return state.shutdownPromise;
}

function exitAfterShutdown(code: number): void {
	const state = holder();
	if (state.exiting) return;
	state.exiting = true;
	void shutdownServer().finally(() => process.exit(code));
}

/** True when this server is attached to a launcher that can restart it. */
export function requestSupervisedRestart(): boolean {
	const state = holder();
	if (!process.send || state.restartRequested) return false;
	try {
		const sent = process.send({ type: RESTART_REQUEST }, (error) => {
			if (error) state.restartRequested = false;
		});
		if (!sent) return false;
		state.restartRequested = true;
		return true;
	} catch {
		return false;
	}
}

/** Install the child side of the launcher IPC protocol and graceful signals. */
export function installShutdownHandlers(): void {
	const state = holder();
	if (state.installed) return;
	state.installed = true;

	process.on('message', (message) => {
		if (message && typeof message === 'object' && 'type' in message && message.type === SHUTDOWN_REQUEST) {
			exitAfterShutdown(0);
		}
	});
	process.once('SIGINT', () => exitAfterShutdown(130));
	process.once('SIGTERM', () => exitAfterShutdown(143));
	// Do not leave a server behind if its supervising launcher disappears.
	process.once('disconnect', () => exitAfterShutdown(0));
}
