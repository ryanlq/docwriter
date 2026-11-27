<script lang="ts">
	import { X } from 'lucide-svelte';
	import ApiKeysPanel from './ApiKeysPanel.svelte';

	interface Props {
		open: boolean;
		onClose: () => void;
		onChanged?: () => void;
	}
	let { open, onClose, onChanged }: Props = $props();

	function onKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape' && open) {
			e.preventDefault();
			onClose();
		}
	}
</script>

<svelte:window onkeydown={onKeydown} />

{#if open}
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div
		class="auth-backdrop"
		role="presentation"
		onmousedown={(e) => {
			if (e.target === e.currentTarget) onClose();
		}}
	>
		<div class="auth-dialog" role="dialog" aria-modal="true" aria-label="Connect AI">
			<div class="auth-head">
				<div>
					<div class="auth-title">Connect AI</div>
					<div class="auth-copy">
						Paste an API key below, or sign in with the provider's CLI. DocWriter checks
						for a key or a saved login before it sends anything.
					</div>
				</div>
				<div class="auth-head-actions">
					<button class="auth-recheck" onclick={() => onChanged?.()}>Re-check</button>
					<button class="auth-close" aria-label="Close" onclick={onClose}>
						<X size={15} />
					</button>
				</div>
			</div>
			<div class="auth-body">
				<ApiKeysPanel {onChanged} />
			</div>
		</div>
	</div>
{/if}

<style>
	.auth-backdrop {
		position: fixed;
		inset: 0;
		background: rgba(15, 15, 20, 0.3);
		backdrop-filter: blur(2px);
		display: flex;
		align-items: center;
		justify-content: center;
		z-index: 220;
		padding: 16px;
	}
	.auth-dialog {
		background: var(--bg-elevated);
		border: 1px solid var(--border-light);
		border-radius: 10px;
		box-shadow: 0 24px 60px rgba(0, 0, 0, 0.22), 0 4px 12px rgba(0, 0, 0, 0.08);
		width: min(520px, 100%);
		max-height: min(760px, calc(100vh - 32px));
		display: flex;
		flex-direction: column;
		overflow: hidden;
	}
	.auth-head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 12px;
		padding: 18px 20px 14px;
		border-bottom: 1px solid var(--border-light);
	}
	.auth-title {
		font-size: 15px;
		font-weight: 600;
		color: var(--text);
	}
	.auth-copy {
		margin-top: 5px;
		font-size: 12.5px;
		line-height: 1.5;
		color: var(--text-faint);
		max-width: 400px;
	}
	.auth-close {
		flex: none;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 28px;
		height: 28px;
		border: 1px solid transparent;
		border-radius: 6px;
		background: transparent;
		color: var(--text-faint);
		cursor: pointer;
	}
	.auth-head-actions {
		display: flex;
		align-items: center;
		gap: 6px;
	}
	.auth-recheck {
		border: 1px solid var(--border-light);
		background: transparent;
		color: var(--text-faint);
		border-radius: 6px;
		padding: 4px 8px;
		font: inherit;
		font-size: 11.5px;
		cursor: pointer;
		white-space: nowrap;
	}
	.auth-recheck:hover {
		color: var(--text);
		background: var(--bg-hover);
	}
	.auth-close:hover {
		background: var(--bg-hover);
		color: var(--text);
	}
	.auth-body {
		overflow-y: auto;
		padding: 4px 12px 12px;
	}
	.auth-body :global(.settings-panel) {
		width: 100%;
		max-width: none;
	}
</style>
