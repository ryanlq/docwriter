<script lang="ts">
	import { X, ExternalLink, Keyboard } from 'lucide-svelte';
	import { themes } from '$lib/themes';
	import { FONT_PRESETS } from '$lib/font-presets';
	import {
		editorFontScale,
		editorLineNumbers,
		editorSoftWrap,
		historyVerbosity,
		selectedTheme,
		showAiProvenance,
		showFilesPane,
		showSidebar
	} from '$lib/stores';
	import type { AgentSettings } from '$lib/types';
	import ProviderSettingsPanel from './ProviderSettingsPanel.svelte';
	import AgentSettingsPanel from './AgentSettingsPanel.svelte';
	import AudiencePanel from './AudiencePanel.svelte';
	import SkillsPanel from './SkillsPanel.svelte';
	import HooksPanel from './HooksPanel.svelte';
	import pkg from '../../../package.json';

	export type SettingsSection = 'appearance' | 'layout' | 'ai' | 'agent' | 'help';

	interface Props {
		open?: boolean;
		/** Bindable so reopening the dialog lands on the last section the
		 * user looked at; the AI chip deep-links to `ai`. */
		section?: SettingsSection;
		onClose: () => void;
		onTheme: (name: string) => void;
		onOpenHelp: () => void;
		onSubmitTrigger: (trigger: string) => void;
		onAgentSettingsChange: (
			settings: AgentSettings,
			change?: { type: 'agency'; from: AgentSettings['agency']; to: AgentSettings['agency'] }
		) => void | Promise<void>;
		onAudienceSave: (audience: string) => void;
		onApiKeysChanged: () => void;
	}
	let {
		open = $bindable(false),
		section = $bindable('appearance'),
		onClose,
		onTheme,
		onOpenHelp,
		onSubmitTrigger,
		onAgentSettingsChange,
		onAudienceSave,
		onApiKeysChanged
	}: Props = $props();

	let aiTab = $state<'behavior' | 'audience' | 'skills' | 'hooks'>('behavior');

	const sections: Array<{ id: SettingsSection; label: string }> = [
		{ id: 'appearance', label: 'Appearance' },
		{ id: 'layout', label: 'Layout' },
		{ id: 'ai', label: 'AI providers' },
		{ id: 'agent', label: 'Agent behavior' },
		{ id: 'help', label: 'Help & about' }
	];

	function onKeydown(e: KeyboardEvent) {
		if (!open) return;
		if (e.key === 'Escape') {
			e.preventDefault();
			onClose();
		}
	}

	function openHelp() {
		onClose();
		onOpenHelp();
	}

	function openExternal(url: string) {
		window.open(url, '_blank', 'noopener');
	}
</script>

<svelte:window onkeydown={onKeydown} />

{#if open}
	<!-- svelte-ignore a11y_click_events_have_key_events -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div
		class="settings-backdrop"
		onclick={(e) => {
			if (e.target === e.currentTarget) onClose();
		}}
	>
		<div class="settings-modal" role="dialog" aria-modal="true" aria-label="Settings">
			<div class="settings-head">
				<span>Settings</span>
				<button class="close" aria-label="Close settings" onclick={onClose}>
					<X size={15} />
				</button>
			</div>
			<div class="settings-body">
				<nav class="settings-nav" aria-label="Settings sections">
					{#each sections as s (s.id)}
						<button
							class:active={section === s.id}
							aria-current={section === s.id ? 'page' : undefined}
							onclick={() => (section = s.id)}
						>
							{s.label}
						</button>
					{/each}
				</nav>

				<div class="settings-content">
					{#if section === 'appearance'}
						<section aria-labelledby="settings-appearance">
							<h2 id="settings-appearance">Appearance</h2>
							<p class="desc">How the editor looks. These moved here from the old View menu.</p>

							<div class="group">
								<div class="set-row">
									<div class="label">
										<b>Theme</b>
										<small>Light, dark, or solarized light.</small>
									</div>
									<div class="seg">
										{#each themes as t (t.name)}
											<button
												class:on={$selectedTheme === t.name}
												aria-pressed={$selectedTheme === t.name}
												onclick={() => onTheme(t.name)}
											>
												{t.label}
											</button>
										{/each}
									</div>
								</div>
								<div class="set-row">
									<div class="label">
										<b>Font size</b>
										<small>Also available with Ctrl/Cmd + and −.</small>
									</div>
									<div class="seg">
										{#each FONT_PRESETS as p (p.scale)}
											<button
												class:on={Math.abs($editorFontScale - p.scale) < 0.011}
												aria-pressed={Math.abs($editorFontScale - p.scale) < 0.011}
												onclick={() => editorFontScale.set(p.scale)}
											>
												{p.label}
											</button>
										{/each}
									</div>
								</div>
								<div class="set-row">
									<div class="label">
										<b>Wrap long lines</b>
										<small>Off means horizontal scrolling.</small>
									</div>
									<button
										class="switch"
										class:on={$editorSoftWrap}
										role="switch"
										aria-checked={$editorSoftWrap}
										aria-label="Wrap long lines"
										onclick={() => editorSoftWrap.update((v) => !v)}
									></button>
								</div>
								<div class="set-row">
									<div class="label">
										<b>Line numbers</b>
										<small>Show a gutter with line numbers.</small>
									</div>
									<button
										class="switch"
										class:on={$editorLineNumbers}
										role="switch"
										aria-checked={$editorLineNumbers}
										aria-label="Line numbers"
										onclick={() => editorLineNumbers.update((v) => !v)}
									></button>
								</div>
								<div class="set-row">
									<div class="label">
										<b>Highlight AI-written text</b>
										<small>Tint the passages the agent wrote. One switch, one home.</small>
									</div>
									<button
										class="switch"
										class:on={$showAiProvenance}
										role="switch"
										aria-checked={$showAiProvenance}
										aria-label="Highlight AI-written text"
										onclick={() => showAiProvenance.update((v) => !v)}
									></button>
								</div>
								<div class="set-row">
									<div class="label">
										<b>History detail</b>
										<small>How much of each agent step to show.</small>
									</div>
									<div class="seg">
										<button
											class:on={$historyVerbosity === 'verbose'}
											aria-pressed={$historyVerbosity === 'verbose'}
											onclick={() => historyVerbosity.set('verbose')}>Verbose</button
										>
										<button
											class:on={$historyVerbosity === 'minimal'}
											aria-pressed={$historyVerbosity === 'minimal'}
											onclick={() => historyVerbosity.set('minimal')}>Minimal</button
										>
									</div>
								</div>
							</div>
						</section>
					{:else if section === 'layout'}
						<section aria-labelledby="settings-layout">
							<h2 id="settings-layout">Layout</h2>
							<p class="desc">Panels around the document. These moved here from the old View menu.</p>

							<div class="group">
								<div class="set-row">
									<div class="label">
										<b>Sidebar</b>
										<small>Outline and workspace files.</small>
									</div>
									<button
										class="switch"
										class:on={$showSidebar}
										role="switch"
										aria-checked={$showSidebar}
										aria-label="Sidebar"
										onclick={() => showSidebar.update((v) => !v)}
									></button>
								</div>
								<div class="set-row">
									<div class="label">
										<b>Files pane</b>
										<small>File list inside the sidebar.</small>
									</div>
									<button
										class="switch"
										class:on={$showFilesPane}
										role="switch"
										aria-checked={$showFilesPane}
										aria-label="Files pane"
										onclick={() => showFilesPane.update((v) => !v)}
									></button>
								</div>
							</div>

							<p class="note">
								<b>Getting a hidden panel back:</b> when the sidebar is hidden, a 16 px hover
								rail stays on the left edge — click it to reopen. The Files pane has its own
								toggle in the sidebar header, so neither panel is ever trapped in Settings.
							</p>
						</section>
					{:else if section === 'ai'}
						<section aria-labelledby="settings-ai">
							<ProviderSettingsPanel onChanged={onApiKeysChanged} />
						</section>
					{:else if section === 'agent'}
						<section aria-labelledby="settings-agent">
							<h2 id="settings-agent">Agent behavior</h2>
							<p class="desc">
								How the agent writes and what it is allowed to do. No keys live here — those
								belong to AI providers.
							</p>
							<div class="subtabs" role="tablist" aria-label="Agent behavior">
								<button class:on={aiTab === 'behavior'} role="tab" aria-selected={aiTab === 'behavior'} onclick={() => (aiTab = 'behavior')}>Behavior</button>
								<button class:on={aiTab === 'audience'} role="tab" aria-selected={aiTab === 'audience'} onclick={() => (aiTab = 'audience')}>Audience</button>
								<button class:on={aiTab === 'skills'} role="tab" aria-selected={aiTab === 'skills'} onclick={() => (aiTab = 'skills')}>Skills</button>
								<button class:on={aiTab === 'hooks'} role="tab" aria-selected={aiTab === 'hooks'} onclick={() => (aiTab = 'hooks')}>Hooks</button>
							</div>
							<div class="panel-slot">
								{#if aiTab === 'behavior'}
									<AgentSettingsPanel onSettingsChange={onAgentSettingsChange} />
								{:else if aiTab === 'audience'}
									<AudiencePanel onSave={onAudienceSave} />
								{:else if aiTab === 'skills'}
									<SkillsPanel onSubmit={onSubmitTrigger} />
								{:else}
									<HooksPanel />
								{/if}
							</div>
						</section>
					{:else}
						<section aria-labelledby="settings-help">
							<h2 id="settings-help">Help &amp; about</h2>
							<p class="desc">The old Help menu, folded into Settings.</p>

							<div class="group">
								<div class="set-row">
									<div class="label">
										<b>Help &amp; shortcuts</b>
										<small>Keyboard shortcuts and the Markdown syntax table.</small>
									</div>
									<button class="link-btn" onclick={openHelp}>
										<Keyboard size={13} /> Open…
									</button>
								</div>
								<div class="set-row">
									<div class="label">
										<b>Documentation</b>
										<small>docs.docwriter.org</small>
									</div>
									<button
										class="link-btn"
										onclick={() => openExternal('https://docs.docwriter.org/')}
									>
										<ExternalLink size={13} /> Open
									</button>
								</div>
								<div class="set-row">
									<div class="label">
										<b>Install guide</b>
										<small>Platform setup and first run.</small>
									</div>
									<button
										class="link-btn"
										onclick={() => openExternal('https://docs.docwriter.org/install')}
									>
										<ExternalLink size={13} /> Open
									</button>
								</div>
								<div class="set-row">
									<div class="label">
										<b>About DocWriter</b>
										<small>Local build · your files stay on this machine.</small>
									</div>
									<span class="about-tag">v{pkg.version}</span>
								</div>
							</div>
						</section>
					{/if}
				</div>
			</div>
		</div>
	</div>
{/if}

<style>
	.settings-backdrop {
		position: fixed;
		inset: 0;
		z-index: 205;
		display: grid;
		place-items: center;
		padding: 16px;
		background: rgba(15, 15, 20, 0.28);
		backdrop-filter: blur(2px);
	}
	.settings-modal {
		width: min(780px, 100%);
		height: min(620px, calc(100vh - 48px));
		display: flex;
		flex-direction: column;
		background: var(--bg-elevated);
		border: 1px solid var(--border-light);
		border-radius: 12px;
		box-shadow: 0 24px 60px rgba(20, 16, 8, 0.22);
		overflow: hidden;
		font-family: var(--font-sans);
		color: var(--text);
	}
	.settings-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 12px 16px;
		border-bottom: 1px solid var(--border-light);
		font-size: 13px;
		font-weight: 600;
	}
	.close {
		width: 26px;
		height: 26px;
		display: grid;
		place-items: center;
		border: 0;
		background: none;
		border-radius: 6px;
		color: var(--text-faint);
		cursor: pointer;
	}
	.close:hover {
		background: var(--bg-hover);
		color: var(--text);
	}
	.settings-body {
		flex: 1;
		min-height: 0;
		display: flex;
	}
	.settings-nav {
		width: 168px;
		flex: 0 0 168px;
		display: flex;
		flex-direction: column;
		gap: 1px;
		padding: 10px 8px;
		background: var(--bg-surface);
		border-right: 1px solid var(--border-light);
	}
	.settings-nav button {
		padding: 7px 10px;
		border: 0;
		border-radius: 6px;
		background: none;
		color: var(--text-secondary);
		font: inherit;
		font-size: 12.5px;
		text-align: left;
		cursor: pointer;
	}
	.settings-nav button:hover {
		background: var(--bg-hover);
		color: var(--text);
	}
	.settings-nav button.active {
		background: var(--bg-elevated);
		color: var(--text);
		font-weight: 600;
		box-shadow: inset 0 0 0 1px var(--border-light);
	}
	.settings-content {
		flex: 1;
		min-width: 0;
		overflow-y: auto;
		padding: 16px 18px 22px;
	}
	.settings-content h2 {
		margin: 0 0 3px;
		font-size: 13px;
		font-weight: 600;
	}
	.desc {
		margin: 0 0 14px;
		color: var(--text-muted);
		font-size: 11.5px;
		line-height: 1.5;
	}
	.group {
		border: 1px solid var(--border-light);
		border-radius: 9px;
		overflow: hidden;
		margin-bottom: 14px;
	}
	.set-row {
		display: flex;
		align-items: center;
		gap: 16px;
		padding: 10px 12px;
		border-bottom: 1px solid var(--border-light);
	}
	.set-row:last-child {
		border-bottom: 0;
	}
	.label {
		flex: 1;
		min-width: 0;
	}
	.label b {
		display: block;
		font-weight: 600;
		font-size: 12.5px;
	}
	.label small {
		display: block;
		margin-top: 2px;
		color: var(--text-muted);
		font-size: 11px;
		line-height: 1.4;
	}
	.seg {
		display: inline-flex;
		flex-wrap: wrap;
		justify-content: flex-end;
		padding: 2px;
		border-radius: 7px;
		background: var(--bg-surface);
		flex-shrink: 0;
	}
	.seg button {
		padding: 4px 9px;
		border: 0;
		border-radius: 5px;
		background: none;
		color: var(--text-muted);
		font: inherit;
		font-size: 11.5px;
		cursor: pointer;
	}
	.seg button.on {
		background: var(--bg-elevated);
		color: var(--text);
		font-weight: 600;
		box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
	}
	.switch {
		position: relative;
		width: 30px;
		height: 18px;
		flex: 0 0 auto;
		border: 0;
		border-radius: 9px;
		background: var(--border);
		cursor: pointer;
		transition: background 0.12s;
	}
	.switch::after {
		content: '';
		position: absolute;
		top: 2px;
		left: 2px;
		width: 14px;
		height: 14px;
		border-radius: 50%;
		background: #fff;
		box-shadow: 0 1px 2px rgba(0, 0, 0, 0.15);
		transition: left 0.12s;
	}
	.switch.on {
		background: var(--accent);
	}
	.switch.on::after {
		left: 14px;
	}
	.note {
		margin: -4px 0 14px;
		padding: 9px 11px;
		border-radius: 8px;
		background: var(--bg-surface);
		border: 1px solid var(--border-light);
		color: var(--text-muted);
		font-size: 11.5px;
		line-height: 1.55;
	}
	.subtabs {
		display: flex;
		flex-wrap: wrap;
		gap: 2px;
		padding: 3px;
		margin-bottom: 12px;
		border-radius: 8px;
		background: var(--bg-surface);
	}
	.subtabs button {
		flex: 1;
		padding: 5px 8px;
		border: 0;
		border-radius: 6px;
		background: none;
		color: var(--text-muted);
		font: inherit;
		font-size: 12px;
		cursor: pointer;
	}
	.subtabs button.on {
		background: var(--bg-elevated);
		color: var(--text);
		font-weight: 600;
		box-shadow: 0 1px 2px rgba(0, 0, 0, 0.07);
	}
	.panel-slot {
		min-height: 0;
	}
	.link-btn {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		padding: 4px 8px;
		border: 1px solid var(--border-light);
		border-radius: 6px;
		background: var(--bg-surface);
		color: var(--accent);
		font: inherit;
		font-size: 12px;
		cursor: pointer;
		white-space: nowrap;
	}
	.link-btn:hover {
		border-color: var(--border);
		background: var(--bg-hover);
	}
	.about-tag {
		color: var(--text-faint);
		font-size: 11.5px;
	}
	@media (max-width: 640px) {
		.settings-nav {
			width: 132px;
			flex-basis: 132px;
		}
		.set-row {
			flex-wrap: wrap;
		}
	}
</style>
