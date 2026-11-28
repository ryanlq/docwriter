<script lang="ts">
	import { X, ExternalLink } from 'lucide-svelte';
	import { modEnterLabel } from '$lib/keyboard';
	import { t } from '$lib/i18n/locale.svelte';
	import type { MessageKey } from '$lib/i18n/locale.svelte';

	interface Props {
		open: boolean;
		onClose: () => void;
	}
	let { open, onClose }: Props = $props();

	const isApple =
		typeof navigator !== 'undefined' &&
		/Mac|iP(hone|ad|od)/.test(navigator.platform || navigator.userAgent);
	const mod = isApple ? '⌘' : 'Ctrl';

	const shortcuts: Array<{ keys: string; action: MessageKey }> = [
		{ keys: modEnterLabel, action: 'help.sc.send' },
		{ keys: `${mod}+O`, action: 'help.sc.open' },
		{ keys: `${mod}+S`, action: 'help.sc.download' },
		{ keys: `${mod}+=`, action: 'help.sc.larger' },
		{ keys: `${mod}+-`, action: 'help.sc.smaller' },
		{ keys: `${mod}+/`, action: 'help.sc.comment' },
		{ keys: `${mod}+B`, action: 'help.sc.bold' },
		{ keys: `${mod}+I`, action: 'help.sc.italic' },
		{ keys: `${mod}+Z`, action: 'help.sc.undo' },
		{ keys: `${mod}+Shift+Z`, action: 'help.sc.redo' },
		{ keys: 'Esc', action: 'help.sc.esc' }
	];

	const links = [
		{ label: 'settings.help.documentation', href: 'https://docs.docwriter.org/' },
		{ label: 'settings.help.installGuide', href: 'https://docs.docwriter.org/install' },
		{ label: 'help.report', href: 'https://github.com/docwriter/docwriter/issues' }
	] satisfies Array<{ label: MessageKey; href: string }>;

	function onKeydown(e: KeyboardEvent) {
		if (!open) return;
		if (e.key === 'Escape') {
			e.preventDefault();
			onClose();
		}
	}
</script>

<svelte:window onkeydown={onKeydown} />

{#if open}
	<!-- svelte-ignore a11y_click_events_have_key_events -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div class="help-backdrop" onclick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
		<div class="help-modal" role="dialog" aria-modal="true" aria-labelledby="help-title">
			<div class="help-header">
				<span id="help-title">{t('help.title')}</span>
				<button class="help-close" aria-label={t('help.closeAria')} onclick={onClose}>
					<X size={14} />
				</button>
			</div>

			<div class="help-body">
				<section>
					<h3>{t('help.gettingStarted')}</h3>
					<ol>
						<li>{t('help.step1')}</li>
						<li>{t('help.step2')}</li>
						<li>{t('help.step3')}</li>
					</ol>
				</section>

				<section>
					<h3>{t('help.shortcuts')}</h3>
					<table>
						<tbody>
							{#each shortcuts as s (s.keys)}
								<tr>
									<td class="keys"><kbd>{s.keys}</kbd></td>
									<td>{t(s.action)}</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</section>

				<section>
					<h3>{t('help.markdown')}</h3>
					<p class="md-intro">
						{t('help.mdIntro')}
					</p>
					<table class="md-table">
						<tbody>
							<tr><td class="syntax"><code>**bold**</code></td><td>{t('help.md.bold')}</td></tr>
							<tr><td class="syntax"><code>_italic_</code></td><td>{t('help.md.italic')}</td></tr>
							<tr><td class="syntax"><code>`code`</code></td><td>{t('help.md.code')}</td></tr>
							<tr><td class="syntax"><code># Heading</code></td><td>{t('help.md.h1')}</td></tr>
							<tr><td class="syntax"><code>## Heading</code></td><td>{t('help.md.h2')}</td></tr>
							<tr><td class="syntax"><code>&gt; quote</code></td><td>{t('help.md.quote')}</td></tr>
							<tr><td class="syntax"><code>- item</code></td><td>{t('help.md.bullet')}</td></tr>
							<tr><td class="syntax"><code>1. item</code></td><td>{t('help.md.numbered')}</td></tr>
							<tr><td class="syntax"><code>[text](url)</code></td><td>{t('help.md.link')}</td></tr>
						</tbody>
					</table>
				</section>

				<section>
					<h3>{t('help.more')}</h3>
					<ul class="links">
						{#each links as link (link.href)}
							<li>
								<a href={link.href} target="_blank" rel="noreferrer noopener">
									{t(link.label)}
									<ExternalLink size={11} />
								</a>
							</li>
						{/each}
					</ul>
				</section>
			</div>
		</div>
	</div>
{/if}

<style>
	.help-backdrop {
		position: fixed;
		inset: 0;
		z-index: 300;
		background: rgba(0, 0, 0, 0.35);
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 24px;
	}
	.help-modal {
		width: min(560px, 100%);
		max-height: min(80vh, 720px);
		display: flex;
		flex-direction: column;
		background: var(--bg-elevated);
		border: 1px solid var(--border-light);
		border-radius: 12px;
		box-shadow: 0 24px 60px rgba(0, 0, 0, 0.25);
		font-family: var(--font-sans);
		color: var(--text);
	}
	.help-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 14px 18px;
		border-bottom: 1px solid var(--border-light);
		font-size: 14px;
		font-weight: 600;
	}
	.help-close {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 24px;
		height: 24px;
		border: none;
		border-radius: 5px;
		background: transparent;
		color: var(--text-faint);
		cursor: pointer;
		padding: 0;
	}
	.help-close:hover {
		background: var(--bg-hover);
		color: var(--text);
	}
	.help-body {
		overflow-y: auto;
		padding: 16px 20px 20px;
		font-size: 13px;
		line-height: 1.55;
	}
	.help-body h3 {
		margin: 14px 0 6px;
		font-size: 11px;
		font-weight: 700;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--text-faint);
	}
	.help-body section:first-child h3 {
		margin-top: 0;
	}
	.help-body ol {
		margin: 0;
		padding-left: 18px;
	}
	.help-body ol li {
		margin-bottom: 4px;
	}
	.help-body table {
		width: 100%;
		border-collapse: collapse;
	}
	.help-body td {
		padding: 4px 0;
		vertical-align: top;
	}
	.help-body td.keys {
		width: 132px;
		white-space: nowrap;
	}
	.md-intro {
		margin: 0 0 8px;
		color: var(--text-secondary);
	}
	.md-table td.syntax {
		width: 132px;
		white-space: nowrap;
	}
	.md-table code {
		padding: 1px 5px;
		border-radius: 4px;
		background: var(--bg-surface);
		border: 1px solid var(--border-light);
		font-family: var(--font-mono);
		font-size: 11.5px;
		color: var(--text-secondary);
	}
	kbd {
		display: inline-block;
		padding: 1px 6px;
		border: 1px solid var(--border-light);
		border-bottom-width: 2px;
		border-radius: 4px;
		background: var(--bg-surface);
		font-family: var(--font-mono);
		font-size: 11px;
		color: var(--text-secondary);
	}
	.links {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-wrap: wrap;
		gap: 6px 18px;
	}
	.links a {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		color: var(--accent);
		text-decoration: none;
	}
	.links a:hover {
		text-decoration: underline;
	}
</style>
