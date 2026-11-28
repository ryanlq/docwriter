<script lang="ts">
	import { Check, ChevronDown, ChevronRight } from 'lucide-svelte';
	import type { Reviewer } from '$lib/shared/reviewers';
	import { shortModelLabel } from '$lib/shared/ai-config';
	import { t } from '$lib/i18n/locale.svelte';

	export interface ChipRoute {
		key: string;
		label: string;
		model: string;
		configured: boolean;
	}
	export interface SuggestedConnection {
		type: string;
		label: string;
	}

	/**
	 * Header AI control. The chip shows the ACTIVE ROUTE (connection + agent
	 * runtime + model), and the popover is still the single home for AI
	 * actions. Providers themselves are managed in Settings → AI providers.
	 */
	interface Props {
		routes: ChipRoute[];
		currentRouteKey: string | null;
		onSelectRoute: (key: string) => void;
		suggested: SuggestedConnection[];
		onConnectProvider: (type?: string) => void;
		/** null = not probed yet; false = active route has no credential. */
		providerConfigured?: boolean | null;
		ruleCount: number;
		criticCount: number;
		customCriticCount: number;
		reviewers: Reviewer[];
		onCritique: (reviewer: Reviewer) => void;
		onNewReviewer: () => void;
		onWritingRules: () => void;
		onCalibrateStyle: () => void;
		onSessions: () => void;
		onExportStudyData: () => void;
		onAiSettings: () => void;
		onConnect: () => void;
	}
	let {
		routes,
		currentRouteKey,
		onSelectRoute,
		suggested,
		onConnectProvider,
		providerConfigured = null,
		ruleCount,
		criticCount,
		customCriticCount,
		reviewers,
		onCritique,
		onNewReviewer,
		onWritingRules,
		onCalibrateStyle,
		onSessions,
		onExportStudyData,
		onAiSettings,
		onConnect
	}: Props = $props();

	type View = 'menu' | 'critique';
	let open = $state(false);
	let view = $state<View>('menu');
	let rootEl: HTMLDivElement | null = $state(null);

	const active = $derived(routes.find((r) => r.key === currentRouteKey) ?? null);
	const activeLabel = $derived(active?.label ?? t('aiChip.noRoute'));
	const activeModel = $derived(active?.model ?? '');
	const chipLabel = $derived(
		active?.model ? `${activeLabel} · ${shortModelLabel(active.model)}` : activeLabel
	);
	const dotTone = $derived(
		providerConfigured === false ? 'unconfigured' : providerConfigured === null ? 'checking' : 'ready'
	);
	const statusLine = $derived.by(() => {
		if (!active) return t('aiChip.noRouteTip');
		if (providerConfigured === false) return t('aiChip.notConnected', { count: criticCount });
		if (providerConfigured === null) return t('aiChip.checking', { count: criticCount });
		return customCriticCount > 0
			? t('aiChip.connectedCustom', { count: criticCount, custom: customCriticCount })
			: t('aiChip.connected', { count: criticCount });
	});

	function openPanel() {
		open = true;
		view = 'menu';
	}

	function close() {
		open = false;
		view = 'menu';
	}

	function closeAnd(fn: () => void) {
		close();
		fn();
	}

	function pickRoute(key: string) {
		onSelectRoute(key);
		close();
	}

	$effect(() => {
		if (!open) return;
		function onDown(e: MouseEvent) {
			if (rootEl && !rootEl.contains(e.target as Node)) close();
		}
		function onKey(e: KeyboardEvent) {
			if (e.key === 'Escape') {
				e.preventDefault();
				close();
			}
		}
		document.addEventListener('mousedown', onDown);
		document.addEventListener('keydown', onKey);
		return () => {
			document.removeEventListener('mousedown', onDown);
			document.removeEventListener('keydown', onKey);
		};
	});
</script>

<div class="ai-control" bind:this={rootEl}>
	<button
		class="ai-chip"
		class:open
		onclick={() => (open ? close() : openPanel())}
		aria-haspopup="menu"
		aria-expanded={open}
		title={`${activeLabel}${activeModel ? ` · ${activeModel}` : ''}${providerConfigured === false ? t('aiChip.noKeyTip') : ''}`}
	>
		<span class="chip-dot {dotTone}" aria-hidden="true"></span>
		<span class="chip-label">{chipLabel}</span>
		<ChevronDown size={12} class="chip-caret" />
	</button>

	{#if open}
		<div class="ai-panel" role="menu" aria-label="AI">
			{#if view === 'menu'}
				<div class="summary">
					<div class="summary-title">
						<span class="chip-dot {dotTone}" aria-hidden="true"></span>
						{chipLabel}
					</div>
					<div class="summary-sub">{statusLine}</div>
					{#if providerConfigured === false}
						<button class="connect" onclick={() => closeAnd(onConnect)}>{t('aiChip.connectRoute')}</button>
					{/if}
				</div>

				<div class="section-label">{t('aiChip.routes')}</div>
				{#each routes as route (route.key)}
					<button
						class="route"
						class:selected={route.key === currentRouteKey}
						role="menuitem"
						onclick={() => pickRoute(route.key)}
					>
						<span class="row-check">
							{#if route.key === currentRouteKey}<Check size={12} strokeWidth={2.5} />{/if}
						</span>
						<span class="route-main">
							<span class="route-label">{route.label}</span>
							<span class="route-model">{route.model ? shortModelLabel(route.model) : t('aiChip.chooseModel')}</span>
						</span>
						{#if route.key === currentRouteKey}<span class="active-tag">{t('aiChip.active')}</span>{/if}
					</button>
				{/each}
				{#if routes.length === 0}
					<div class="empty">{t('aiChip.noRoutes')}</div>
				{/if}

				{#if suggested.length > 0}
					<div class="section-label">{t('aiChip.notConnectedSection')}</div>
					{#each suggested as item (item.type)}
						<div class="suggested">
							<span class="suggested-label">{item.label}</span>
							<button class="mini-connect" onclick={() => closeAnd(() => onConnectProvider(item.type))}>
								{t('aiChip.connect')}
							</button>
						</div>
					{/each}
				{/if}

				<div class="divider" role="separator"></div>
				<button class="row" role="menuitem" onclick={() => closeAnd(onWritingRules)}>
					<span class="row-label">{t('aiChip.writingRules')}</span>
					{#if ruleCount > 0}<span class="row-meta">{ruleCount}</span>{/if}
				</button>
				<button class="row" role="menuitem" onclick={() => closeAnd(onCalibrateStyle)}>
					<span class="row-label">{t('aiChip.calibrate')}</span>
				</button>
				<button class="row" role="menuitem" onclick={() => (view = 'critique')}>
					<span class="row-label">{t('aiChip.critique')}</span>
					<ChevronRight size={12} class="row-arrow" />
				</button>

				<div class="divider" role="separator"></div>
				<button class="row" role="menuitem" onclick={() => closeAnd(onSessions)}>
					<span class="row-label">{t('aiChip.sessions')}</span>
				</button>
				<button class="row" role="menuitem" onclick={() => closeAnd(onExportStudyData)}>
					<span class="row-label">{t('aiChip.export')}</span>
				</button>

				<div class="divider" role="separator"></div>
				<button class="row" role="menuitem" onclick={() => closeAnd(onAiSettings)}>
					<span class="row-label">{t('aiChip.manage')}</span>
				</button>
			{:else}
				<div class="panel-head">
					<button class="back" aria-label={t('common.back')} onclick={() => (view = 'menu')}>
						<ChevronRight size={14} class="flip" />
					</button>
					<span>{t('aiChip.critique')}</span>
				</div>
				{#each reviewers as r (r.id)}
					<button class="row" role="menuitem" onclick={() => closeAnd(() => onCritique(r))}>
						<span class="reviewer-dot" style:background={r.color} aria-hidden="true"></span>
						<span class="row-label">{r.name}</span>
					</button>
				{/each}
				<div class="divider" role="separator"></div>
				<button
					class="row"
					role="menuitem"
					onclick={() => {
						close();
						onNewReviewer();
					}}
				>
					<span class="row-check"></span>
					<span class="row-label">{t('aiChip.newReviewer')}</span>
				</button>
			{/if}
		</div>
	{/if}
</div>

<style>
	.ai-control {
		position: relative;
		font-family: var(--font-sans);
		min-width: 0;
	}
	.ai-chip {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		max-width: 230px;
		height: 28px;
		padding: 0 8px 0 10px;
		font: inherit;
		font-size: 12px;
		font-weight: 500;
		color: var(--text-secondary);
		background: var(--bg-elevated);
		border: 1px solid var(--border-light);
		border-radius: 8px;
		cursor: pointer;
		white-space: nowrap;
		box-shadow: 0 1px 2px rgba(0, 0, 0, 0.03);
		min-width: 0;
	}
	.ai-chip:hover,
	.ai-chip.open {
		color: var(--text);
		background: var(--bg-hover);
		border-color: var(--border);
	}
	.chip-dot {
		width: 7px;
		height: 7px;
		border-radius: 50%;
		background: var(--diff-added-color, #2f9e63);
		flex-shrink: 0;
	}
	.chip-dot.unconfigured {
		background: #d89614;
	}
	.chip-dot.checking {
		background: var(--text-faint);
	}
	.chip-label {
		overflow: hidden;
		text-overflow: ellipsis;
		min-width: 0;
	}
	.chip-caret {
		color: var(--text-faint);
		flex-shrink: 0;
	}
	.ai-panel {
		position: absolute;
		top: calc(100% + 6px);
		right: 0;
		width: 310px;
		max-height: min(74vh, calc(100vh - 70px));
		overflow-y: auto;
		background: var(--bg-elevated);
		border: 1px solid var(--border-light);
		border-radius: 10px;
		box-shadow: 0 16px 40px rgba(20, 16, 8, 0.14);
		padding: 5px;
		z-index: 220;
		font-size: 12.5px;
	}
	.summary {
		margin: 4px 4px 6px;
		padding: 9px 10px;
		border-radius: 8px;
		background: var(--bg-surface);
		border: 1px solid var(--border-light);
	}
	.summary-title {
		display: flex;
		align-items: center;
		gap: 7px;
		font-weight: 600;
		color: var(--text);
	}
	.summary-title .chip-dot {
		width: 7px;
		height: 7px;
	}
	.summary-sub {
		margin-top: 3px;
		color: var(--text-muted);
		font-size: 11.5px;
		line-height: 1.4;
	}
	.connect {
		margin-top: 7px;
		width: 100%;
		height: 27px;
		border: 1px solid color-mix(in srgb, #d89614 55%, transparent);
		border-radius: 6px;
		background: color-mix(in srgb, #d89614 12%, transparent);
		color: var(--text);
		font: inherit;
		font-size: 12px;
		font-weight: 500;
		cursor: pointer;
	}
	.connect:hover {
		background: color-mix(in srgb, #d89614 20%, transparent);
	}
	.route {
		display: flex;
		align-items: center;
		gap: 7px;
		width: 100%;
		min-height: 34px;
		padding: 5px 8px;
		border: 0;
		background: none;
		border-radius: 6px;
		color: var(--text);
		font: inherit;
		font-size: 12.5px;
		text-align: left;
		cursor: pointer;
	}
	.route:hover {
		background: var(--bg-hover);
	}
	.route.selected {
		background: var(--accent-bg, #eef0ff);
	}
	.route-main {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}
	.route-label {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.route-model {
		margin-top: 1px;
		color: var(--text-faint);
		font-size: 10.5px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.active-tag {
		color: var(--accent);
		font-size: 10px;
		font-weight: 600;
		letter-spacing: 0.03em;
		text-transform: uppercase;
	}
	.suggested {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 4px 9px;
	}
	.suggested-label {
		flex: 1;
		color: var(--text-muted);
		font-size: 12px;
	}
	.mini-connect {
		border: 1px solid var(--border-light);
		background: var(--bg-surface);
		border-radius: 5px;
		color: var(--text-secondary);
		font: inherit;
		font-size: 11px;
		padding: 2px 7px;
		cursor: pointer;
	}
	.mini-connect:hover {
		color: var(--text);
		border-color: var(--border);
	}
	.row {
		display: flex;
		align-items: center;
		gap: 7px;
		width: 100%;
		min-height: 30px;
		padding: 5px 8px;
		border: 0;
		background: none;
		border-radius: 6px;
		color: var(--text);
		font: inherit;
		font-size: 12.5px;
		text-align: left;
		cursor: pointer;
	}
	.row:hover {
		background: var(--bg-hover);
	}
	.row-check {
		width: 12px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		color: var(--accent);
		flex-shrink: 0;
	}
	.row-label {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.row-meta {
		color: var(--text-faint);
		font-size: 11px;
	}
	.row-arrow {
		color: var(--text-faint);
		flex-shrink: 0;
	}
	.reviewer-dot {
		width: 7px;
		height: 7px;
		border-radius: 50%;
		margin: 0 2px 0 3px;
		flex-shrink: 0;
	}
	.divider {
		height: 1px;
		margin: 5px 6px;
		background: var(--border-light);
	}
	.section-label {
		padding: 6px 9px 3px;
		color: var(--text-faint);
		font-size: 10.5px;
		letter-spacing: 0.06em;
		text-transform: uppercase;
	}
	.empty {
		padding: 5px 9px 7px;
		color: var(--text-faint);
		font-size: 12px;
	}
	.panel-head {
		display: flex;
		align-items: center;
		gap: 7px;
		padding: 6px 6px 7px;
		color: var(--text-secondary);
		font-size: 12px;
		font-weight: 600;
	}
	.back {
		width: 24px;
		height: 24px;
		display: grid;
		place-items: center;
		border: 0;
		border-radius: 5px;
		background: none;
		color: var(--text-muted);
		cursor: pointer;
	}
	.back:hover {
		background: var(--bg-hover);
		color: var(--text);
	}
	.flip {
		transform: rotate(180deg);
	}
</style>