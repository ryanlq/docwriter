import { EventEmitter } from 'node:events';
import type { ChildProcess } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';
import {
	RESTART_REQUEST,
	SHUTDOWN_REQUEST,
	stopChild,
	watchForRestart,
	withoutOpenBrowserArgs
} from '../../../bin/supervised-process.mjs';

type FakeChild = ChildProcess & {
	send: ReturnType<typeof vi.fn>;
	kill: ReturnType<typeof vi.fn>;
};

function fakeChild(): FakeChild {
	return Object.assign(new EventEmitter(), {
		exitCode: null,
		signalCode: null,
		send: vi.fn((_message: unknown, callback?: (error: Error | null) => void) => {
			callback?.(null);
			return true;
		}),
		kill: vi.fn(() => true)
	}) as unknown as FakeChild;
}

describe('supervised process protocol', () => {
	it('forwards only restart requests from the HTTP child', () => {
		const child = fakeChild();
		const onRestart = vi.fn();
		watchForRestart(child, onRestart);

		child.emit('message', null);
		child.emit('message', { type: 'unrelated' });
		expect(onRestart).not.toHaveBeenCalled();

		child.emit('message', { type: RESTART_REQUEST });
		expect(onRestart).toHaveBeenCalledOnce();
	});

	it('asks the child to shut down and waits for its exit', async () => {
		const child = fakeChild();
		child.send.mockImplementation((_message: unknown, callback?: (error: Error | null) => void) => {
			callback?.(null);
			queueMicrotask(() => child.emit('exit', 0, null));
			return true;
		});

		await stopChild(child, 1_000);

		expect(child.send).toHaveBeenCalledWith(
			{ type: SHUTDOWN_REQUEST },
			expect.any(Function)
		);
		expect(child.kill).not.toHaveBeenCalled();
	});

	it('removes browser-opening flags without changing server ports', () => {
		expect(
			withoutOpenBrowserArgs([
				'--host',
				'127.0.0.1',
				'--port',
				'4173',
				'--open',
				'/docs',
				'--strictPort',
				'-o',
				'/other',
				'--open=/preview'
			])
		).toEqual(['--host', '127.0.0.1', '--port', '4173', '--strictPort']);
	});
});
