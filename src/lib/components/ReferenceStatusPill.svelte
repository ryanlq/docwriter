<script lang="ts">
	import { onMount } from 'svelte';
	import { BookOpen, LoaderCircle, TriangleAlert } from 'lucide-svelte';
	import { tooltip } from '$lib/actions/tooltip';
	import type { StyleProfileSummary } from '$lib/style-profile';

	interface Props {
		onOpen: () => void;
		refreshToken?: number;
		/** Fired once when a running analysis finishes, whether or not the
		 *  dialog is open. The pill is the one thing that always polls, so it
		 *  is the one thing that reliably notices. */
		onAnalysisFinished?: (unresolvedCount: number) => void;
		/** Quiet status-bar variant: no pill chrome, `Style · …` prefix, and
		 *  hidden entirely once a style is in force. */
		quiet?: boolean;
	}
	let { onOpen, refreshToken = 0, onAnalysisFinished, quiet = false }: Props = $props();
	let summary = $state<StyleProfileSummary | null>(null);
	let loading = $state(true);

	const label = $derived.by(() => {
		if (loading && !summary) return 'Checking…';
		if (!summary || summary.status === 'empty') return 'No samples';
		if (summary.status === 'ready-to-analyze') return 'Analyze';
		if (summary.status === 'analyzing') return 'Analyzing…';
		if (summary.status === 'stale') return 'Update';
		if (summary.status === 'error') return 'Failed';
		if (summary.status === 'needs-calibration' || summary.unresolvedCount > 0) return 'Calibrate';
		if (summary.hasUnpublishedChanges) return 'Finalize';
		// Outstanding choices are the dialog's business; the pill only reports
		// that a style is in force.
		return null;
	});

	const tone = $derived.by(() => {
		if (!summary || summary.status === 'empty') return 'warning';
		if (summary.status === 'ready-to-analyze') return 'pending';
		if (summary.status === 'error') return 'error';
		if (summary.status === 'stale' || summary.status === 'needs-calibration' || summary.unresolvedCount > 0) {
			return 'pending';
		}
		if (summary.hasUnpublishedChanges) return 'pending';
		if (summary.status === 'analyzing') return 'working';
		return 'active';
	});

	const hint = $derived.by(() => {
		if (!summary || summary.status === 'empty') {
			return 'No style samples yet — the agent has nothing to learn your voice from.\nClick to add a few passages of your own writing.';
		}
		if (summary.status === 'ready-to-analyze') {
			return 'Style samples are added but not analyzed yet.\nClick to run the analysis.';
		}
		if (summary.status === 'analyzing') return 'Measuring your style samples and drafting style guidance.';
		if (summary.status === 'error') return 'The last style analysis failed.\nClick to see what went wrong.';
		if (summary.status === 'stale') return 'Your style samples changed since the last analysis.\nClick to re-run it.';
		if (summary.status === 'needs-calibration' || summary.unresolvedCount > 0) {
			return 'A few style habits still need your pick between close passages.\nClick to finish calibrating.';
		}
		if (summary.hasUnpublishedChanges) {
			return 'Your reviewed style is saved as a draft.\nClick to finalize it for the writing agent.';
		}
		return 'Your author style is active and guiding the writing agent.';
	});

	// Poll cadence: 5 s only while an analysis is actually running, 20 s when
	// idle, and backing off to a 60 s cap on failures so a stopped server
	// does not log a fetch error every few seconds. The endpoint supports
	// ETag/304, so an unchanged profile costs a conditional request with an
	// empty body.
	const ACTIVE_POLL_MS = 5_000;
	const IDLE_POLL_MS = 20_000;
	let pollTimer: ReturnType<typeof setTimeout> | undefined;
	let pollDelayMs = IDLE_POLL_MS;
	let loadInFlight = false;
	let lastEtag: string | null = null;

	function isHidden(): boolean {
		return typeof document !== 'undefined' && document.visibilityState === 'hidden';
	}

	async function load(force = false) {
		// Both the startup path and the refresh-token effect call load(); one
		// in-flight request is enough to answer both.
		if (loadInFlight) return;
		// A hidden tab has no reader; skip the fetch and let the
		// visibilitychange handler restart the chain on return.
		if (!force && isHidden()) return;
		loadInFlight = true;
		try {
			const response = await fetch('/api/style-profile', {
				headers: lastEtag ? { 'if-none-match': lastEtag } : undefined
			});
			if (response.status === 304) {
				pollDelayMs = summary?.status === 'analyzing' ? ACTIVE_POLL_MS : IDLE_POLL_MS;
				return;
			}
			if (response.ok) {
				const etag = response.headers.get('etag');
				if (etag) lastEtag = etag;
				const next: StyleProfileSummary = await response.json();
				// Only a transition seen while mounted counts: a page opened
				// onto an already-finished pass should not announce it.
				if (summary?.status === 'analyzing' && next.status !== 'analyzing' && next.status !== 'error') {
					onAnalysisFinished?.(next.unresolvedCount);
				}
				summary = next;
				pollDelayMs = next.status === 'analyzing' ? ACTIVE_POLL_MS : IDLE_POLL_MS;
			} else {
				pollDelayMs = Math.min(pollDelayMs * 2, 60_000);
			}
		} catch {
			// Keep the last known status while the local server reconnects.
			pollDelayMs = Math.min(pollDelayMs * 2, 60_000);
		} finally {
			loading = false;
			loadInFlight = false;
		}
	}

	$effect(() => {
		refreshToken;
		void load(true);
	});

	onMount(() => {
		const schedule = () => {
			if (pollTimer) clearTimeout(pollTimer);
			pollTimer = setTimeout(async () => {
				pollTimer = undefined;
				if (isHidden()) return; // resumed by visibilitychange / focus
				await load();
				schedule();
			}, pollDelayMs);
		};
		void load().then(schedule);
		// Coming back to the window is a strong "recheck now" signal — reset
		// the backoff so the pill is never stale after an idle period.
		const wake = () => {
			if (isHidden()) return;
			pollDelayMs = IDLE_POLL_MS;
			void load(true).then(schedule);
		};
		window.addEventListener('focus', wake);
		document.addEventListener('visibilitychange', wake);
		return () => {
			if (pollTimer) clearTimeout(pollTimer);
			window.removeEventListener('focus', wake);
			document.removeEventListener('visibilitychange', wake);
		};
	});
</script>

{#if label}
	<button
		class="reference-pill {tone}"
		class:quiet
		onclick={onOpen}
		use:tooltip={hint}
		aria-label={quiet ? `Writing style: ${label}` : undefined}
	>
		{#if tone === 'working'}
			<LoaderCircle size={12} class="pill-spinner" />
		{:else if quiet}
			<span class="style-dot {tone}" aria-hidden="true"></span>
		{:else if tone === 'warning' || tone === 'error'}
			<TriangleAlert size={12} />
		{:else}
			<BookOpen size={12} />
		{/if}
		<span class="pill-label">{quiet ? `Style · ${label}` : label}</span>
	</button>
{/if}

<style>
	/* Same shell as ModelPicker's .pill so the header reads as one row of
	 * controls — but unlike ModelPicker this control reports status, so the
	 * states that need the user to act (no references, failed analysis) tint
	 * the whole pill and carry a warning glyph. A bare colored dot was too
	 * easy to read as decoration. */
	.reference-pill {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		max-width: 230px;
		padding: 4px 10px;
		border: 1px solid var(--border-light);
		border-radius: 999px;
		background: var(--bg-surface);
		color: var(--text-secondary);
		font: inherit;
		font-size: 12.5px;
		line-height: 1.2;
		white-space: nowrap;
		cursor: pointer;
	}
	.reference-pill:hover {
		background: var(--bg-hover);
		color: var(--text);
		border-color: var(--border);
	}
	.pill-label {
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.reference-pill :global(svg) {
		flex-shrink: 0;
	}

	/* Needs the user's attention: nothing to learn from, or a failed run. */
	.reference-pill.warning,
	.reference-pill.error {
		font-weight: 500;
	}
	.reference-pill.warning {
		border-color: color-mix(in srgb, var(--feedback-border) 60%, var(--border-light));
		background: var(--feedback-bg);
		color: color-mix(in srgb, var(--feedback-border) 62%, var(--text));
	}
	.reference-pill.warning:hover {
		border-color: var(--feedback-border);
		background: color-mix(in srgb, var(--feedback-border) 14%, var(--feedback-bg));
		color: color-mix(in srgb, var(--feedback-border) 62%, var(--text));
	}
	.reference-pill.error {
		border-color: color-mix(in srgb, var(--diff-removed-color) 55%, var(--border-light));
		background: color-mix(in srgb, var(--diff-removed-color) 10%, var(--bg-surface));
		color: color-mix(in srgb, var(--diff-removed-color) 70%, var(--text));
	}
	.reference-pill.error:hover {
		border-color: var(--diff-removed-color);
		background: color-mix(in srgb, var(--diff-removed-color) 16%, var(--bg-surface));
		color: color-mix(in srgb, var(--diff-removed-color) 70%, var(--text));
	}
	/* Working as intended, with something optional left to do. */
	.reference-pill.pending {
		border-color: color-mix(in srgb, var(--accent) 45%, var(--border-light));
		background: var(--accent-bg);
		color: var(--accent-subject);
	}
	.reference-pill.pending:hover {
		border-color: var(--accent);
		background: var(--accent-bg);
		color: var(--accent-subject);
	}
	.reference-pill.active :global(svg) {
		color: var(--diff-added-color);
	}
	/* Status-bar variant: no pill chrome. Only the dot carries state; the
	 * text stays quiet so the footer does not read as a row of buttons. */
	.reference-pill.quiet {
		padding: 0 2px;
		border-color: transparent;
		background: none;
		font-size: 11.5px;
		color: var(--text-faint);
		border-radius: 4px;
		max-width: none;
	}
	.reference-pill.quiet:hover {
		background: var(--bg-hover);
		color: var(--text);
		border-color: transparent;
	}
	.reference-pill.quiet.warning,
	.reference-pill.quiet.error,
	.reference-pill.quiet.pending {
		background: none;
		font-weight: 400;
	}
	.reference-pill.quiet.error {
		color: var(--diff-removed-color);
	}
	.reference-pill.quiet.pending {
		color: var(--text-secondary);
	}
	.style-dot {
		width: 6px;
		height: 6px;
		border-radius: 50%;
		flex-shrink: 0;
		background: var(--border);
	}
	.style-dot.warning {
		background: var(--text-faint);
	}
	.style-dot.pending {
		background: #d89614;
	}
	.style-dot.error {
		background: var(--diff-removed-color);
	}
	.style-dot.working {
		background: var(--accent);
	}
	.reference-pill :global(.pill-spinner) {
		flex-shrink: 0;
		color: var(--accent);
		animation: spin 1s linear infinite;
	}
	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.reference-pill :global(.pill-spinner) {
			animation: none;
		}
	}
</style>
