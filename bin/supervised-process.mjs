import { once } from 'node:events';

export const RESTART_REQUEST = 'docwriter:restart-request';
export const SHUTDOWN_REQUEST = 'docwriter:shutdown-request';

/**
 * Forward a child restart request to the launcher that owns the process.
 * @param {import('node:child_process').ChildProcess} child
 * @param {() => void} onRestart
 */
export function watchForRestart(child, onRestart) {
	child.on('message', (message) => {
		if (message && typeof message === 'object' && 'type' in message && message.type === RESTART_REQUEST) {
			onRestart();
		}
	});
}

/**
 * Ask the server to flush and close, then wait for it to exit. The timeout is
 * the final guard for a stuck WebSocket or filesystem write.
 * @param {import('node:child_process').ChildProcess | null} child
 * @param {number} [timeoutMs]
 */
export async function stopChild(child, timeoutMs = 10_000) {
	if (!child || child.exitCode !== null || child.signalCode !== null) return;
	const exited = once(child, 'exit');
	let timer;
	try {
		const sent = child.send({ type: SHUTDOWN_REQUEST }, (error) => {
			if (error) {
				try { child.kill('SIGTERM'); } catch { /* already gone */ }
			}
		});
		if (!sent) child.kill('SIGTERM');
	} catch {
		try { child.kill('SIGTERM'); } catch { /* already gone */ }
	}

	const result = await Promise.race([
		exited.then(() => ({ timedOut: false })),
		new Promise((resolveStop) => {
			timer = setTimeout(() => resolveStop({ timedOut: true }), timeoutMs);
		})
	]);
	if (timer) clearTimeout(timer);
	if (!result.timedOut) return;

	console.error(`[docwriter] Server did not stop within ${Math.round(timeoutMs / 1000)} s; forcing it closed.`);
	try { child.kill('SIGKILL'); } catch { /* already gone */ }
	await Promise.race([
		exited,
		new Promise((resolveKill) => setTimeout(resolveKill, 3_000))
	]);
}

/**
 * Remove browser-opening flags when a supervisor restarts the same server.
 * @param {string[]} args
 * @returns {string[]}
 */
export function withoutOpenBrowserArgs(args) {
	const result = [];
	for (let i = 0; i < args.length; i++) {
		const arg = args[i];
		if (arg === '--open' || arg === '-o') {
			const next = args[i + 1];
			if (next && !next.startsWith('-')) i++;
			continue;
		}
		if (arg.startsWith('--open=')) continue;
		result.push(arg);
	}
	return result;
}
