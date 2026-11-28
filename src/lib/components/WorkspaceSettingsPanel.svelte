<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { t } from '$lib/i18n/locale.svelte';
	import { reloadForServerInstanceChange } from '$lib/yjs-doc';

	interface WorkspaceSettings {
		currentWorkspace: string;
		defaultWorkspace: string | null;
	}

	let currentWorkspace = $state('');
	let defaultWorkspace = $state<string | null>(null);
	let draft = $state('');
	let loading = $state(true);
	let saving = $state(false);
	let restarting = $state(false);
	let error = $state<string | null>(null);
	let saved = $state(false);
	let cleared = $state(false);
	let restartAbort: AbortController | null = null;

	const dirty = $derived(draft.trim() !== (defaultWorkspace ?? ''));

	onMount(() => {
		void load();
	});

	onDestroy(() => {
		restartAbort?.abort();
	});

	async function load() {
		loading = true;
		error = null;
		try {
			const response = await fetch('/api/workspace');
			if (!response.ok) throw new Error('load failed');
			const settings = (await response.json()) as WorkspaceSettings;
			currentWorkspace = settings.currentWorkspace;
			defaultWorkspace = settings.defaultWorkspace;
			draft = settings.defaultWorkspace ?? '';
		} catch {
			error = 'loadFailed';
		} finally {
			loading = false;
		}
	}

	async function save(value: string | null): Promise<boolean> {
		if (saving) return false;
		saving = true;
		error = null;
		saved = false;
		cleared = false;
		try {
			const response = await fetch('/api/workspace', {
				method: 'PUT',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ defaultWorkspace: value })
			});
			const result = (await response.json()) as WorkspaceSettings & { error?: string };
			if (!response.ok) {
				error = result.error ?? 'saveFailed';
				return false;
			}
			currentWorkspace = result.currentWorkspace;
			defaultWorkspace = result.defaultWorkspace;
			draft = result.defaultWorkspace ?? '';
			saved = value !== null;
			cleared = value === null;
			return true;
		} catch {
			error = 'saveFailed';
			return false;
		} finally {
			saving = false;
		}
	}

	function sleep(ms: number, signal: AbortSignal): Promise<void> {
		return new Promise((resolveDelay, reject) => {
			if (signal.aborted) {
				reject(new DOMException('Aborted', 'AbortError'));
				return;
			}
			const timer = setTimeout(() => {
				signal.removeEventListener('abort', onAbort);
				resolveDelay();
			}, ms);
			const onAbort = () => {
				clearTimeout(timer);
				reject(new DOMException('Aborted', 'AbortError'));
			};
			signal.addEventListener('abort', onAbort, { once: true });
		});
	}

	async function waitForNewServer(previousId: string, signal: AbortSignal): Promise<boolean> {
		const deadline = Date.now() + 90_000;
		while (Date.now() < deadline) {
			const controller = new AbortController();
			const onAbort = () => controller.abort();
			signal.addEventListener('abort', onAbort, { once: true });
			const timeout = setTimeout(() => controller.abort(), 1_500);
			try {
				const response = await fetch('/api/session', {
					cache: 'no-store',
					signal: controller.signal
				});
				if (response.ok) {
					const session = (await response.json()) as { serverInstanceId?: string };
					if (session.serverInstanceId && session.serverInstanceId !== previousId) return true;
				}
			} catch {
				// Connection failures are expected while the parent stops and respawns.
				if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
			} finally {
				clearTimeout(timeout);
				signal.removeEventListener('abort', onAbort);
			}
			await sleep(500, signal);
		}
		return false;
	}

	async function restartAndApply() {
		if (loading || saving || restarting) return;
		restarting = true;
		error = null;
		saved = false;
		cleared = false;
		const controller = new AbortController();
		restartAbort = controller;
		try {
			if (dirty && !(await save(draft.trim()))) return;
			const response = await fetch('/api/workspace/restart', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: '{}'
			});
			const result = (await response.json().catch(() => ({}))) as {
				error?: string;
				serverInstanceId?: string;
			};
			if (!response.ok) {
				error = result.error === 'restartUnavailable' ? 'restartUnavailable' : 'restartFailed';
				return;
			}
			if (!result.serverInstanceId) {
				error = 'restartFailed';
				return;
			}
			if (!(await waitForNewServer(result.serverInstanceId, controller.signal))) {
				error = 'restartTimedOut';
				return;
			}
			reloadForServerInstanceChange();
		} catch {
			if (!controller.signal.aborted) error = 'restartFailed';
		} finally {
			restartAbort = null;
			restarting = false;
		}
	}

	function errorMessage() {
		switch (error) {
			case 'loadFailed':
				return t('settings.workspace.loadFailed');
			case 'invalidPath':
				return t('settings.workspace.invalidPath');
			case 'notFound':
				return t('settings.workspace.notFound');
			case 'notDirectory':
				return t('settings.workspace.notDirectory');
			case 'inaccessible':
				return t('settings.workspace.inaccessible');
			case 'restartUnavailable':
				return t('settings.workspace.restartUnavailable');
			case 'restartFailed':
				return t('settings.workspace.restartFailed');
			case 'restartTimedOut':
				return t('settings.workspace.restartTimedOut');
			default:
				return t('settings.workspace.saveFailed');
		}
	}
</script>

<section aria-labelledby="settings-workspace">
	<h2 id="settings-workspace">{t('settings.workspace.title')}</h2>
	<p class="desc">{t('settings.workspace.desc')}</p>

	<div class="group">
		<div class="set-row">
			<div class="label">
				<b>{t('settings.workspace.current')}</b>
				<small>{t('settings.workspace.currentHint')}</small>
			</div>
			<code class="path">{currentWorkspace || t('settings.workspace.loading')}</code>
		</div>
		<div class="field-row">
			<label for="default-workspace">{t('settings.workspace.default')}</label>
			<small id="default-workspace-hint">{t('settings.workspace.defaultHint')}</small>
			<input
				id="default-workspace"
				type="text"
				bind:value={draft}
				placeholder={t('settings.workspace.placeholder')}
				autocomplete="off"
				spellcheck="false"
				disabled={loading || saving || restarting}
				aria-describedby="default-workspace-hint"
				aria-invalid={error && error !== 'loadFailed' ? true : undefined}
				oninput={() => {
					error = null;
					saved = false;
					cleared = false;
				}}
			/>
		</div>
	</div>

	<div class="actions">
		<button
			disabled={loading || saving || restarting || !dirty}
			onclick={() => void save(draft.trim())}
		>
			{saving ? t('settings.workspace.saving') : t('settings.workspace.save')}
		</button>
		<button
			disabled={loading || saving || restarting || defaultWorkspace === null}
			onclick={() => void save(null)}
		>
			{t('settings.workspace.clear')}
		</button>
		<button
			class="primary"
			disabled={loading || saving || restarting}
			onclick={() => void restartAndApply()}
		>
			{restarting ? t('settings.workspace.restarting') : t('settings.workspace.restartApply')}
		</button>
	</div>

	{#if restarting}
		<p class="status success" role="status">{t('settings.workspace.restarting')}</p>
	{:else if error}
		<p class="status error" role="alert">{errorMessage()}</p>
	{:else if saved}
		<p class="status success" role="status">{t('settings.workspace.saved')}</p>
	{:else if cleared}
		<p class="status success" role="status">{t('settings.workspace.cleared')}</p>
	{/if}

	<p class="note">
		<b>{t('settings.workspace.restartTitle')}</b>
		{t('settings.workspace.restartNote')}
	</p>
</section>

<style>
	.desc {
		margin: 0 0 14px;
		color: var(--text-muted);
		font-size: 11.5px;
		line-height: 1.5;
	}
	.group {
		margin-bottom: 12px;
		border: 1px solid var(--border-light);
		border-radius: 9px;
		overflow: hidden;
	}
	.set-row,
	.field-row {
		display: flex;
		gap: 16px;
		padding: 11px 12px;
	}
	.set-row {
		align-items: center;
		border-bottom: 1px solid var(--border-light);
	}
	.label {
		flex: 1;
		min-width: 0;
	}
	.label b {
		display: block;
		font-size: 12.5px;
		font-weight: 600;
	}
	.label small,
	.field-row small {
		display: block;
		margin-top: 3px;
		color: var(--text-muted);
		font-size: 11px;
		line-height: 1.45;
	}
	.path {
		max-width: 55%;
		color: var(--text-secondary);
		font-family: var(--font-mono);
		font-size: 11px;
		overflow-wrap: anywhere;
		text-align: right;
	}
	.field-row {
		flex-direction: column;
		gap: 5px;
	}
	.field-row label {
		font-size: 12.5px;
		font-weight: 600;
	}
	.field-row input {
		width: 100%;
		box-sizing: border-box;
		margin-top: 3px;
		padding: 8px 9px;
		border: 1px solid var(--border);
		border-radius: 6px;
		outline: none;
		background: var(--bg-surface);
		color: var(--text);
		font: inherit;
		font-size: 12px;
	}
	.field-row input:focus {
		border-color: var(--accent);
		box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 18%, transparent);
	}
	.field-row input:disabled {
		opacity: 0.65;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		margin-bottom: 12px;
	}
	.actions button {
		padding: 6px 11px;
		border: 1px solid var(--border-light);
		border-radius: 6px;
		background: var(--bg-surface);
		color: var(--text-secondary);
		font: inherit;
		font-size: 12px;
		cursor: pointer;
	}
	.actions button.primary {
		border-color: var(--accent);
		background: var(--accent);
		color: #fff;
	}
	.actions button:hover:not(:disabled) {
		filter: brightness(0.97);
	}
	.actions button:disabled {
		cursor: default;
		opacity: 0.5;
	}
	.status {
		margin: 0 0 12px;
		font-size: 11.5px;
		line-height: 1.5;
	}
	.error {
		color: #c2413b;
	}
	.success {
		color: var(--text-secondary);
	}
	.note {
		margin: 0;
		padding: 9px 11px;
		border: 1px solid var(--border-light);
		border-radius: 8px;
		background: var(--bg-surface);
		color: var(--text-muted);
		font-size: 11.5px;
		line-height: 1.55;
	}
	.note b {
		color: var(--text-secondary);
	}
	@media (max-width: 640px) {
		.set-row {
			flex-direction: column;
			align-items: flex-start;
			gap: 6px;
		}
		.path {
			max-width: 100%;
			text-align: left;
		}
	}
</style>
