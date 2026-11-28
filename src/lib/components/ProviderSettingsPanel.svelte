<script lang="ts">
	import { onMount } from 'svelte';
	import { ChevronDown, Plus, Trash2, X } from 'lucide-svelte';
	import {
		aiConfig,
		aiConfigHealth,
		loadAiConfig,
		providerWizardRequest,
		saveAiConfig,
		activateRoute
	} from '$lib/ai-config-store';
	import {
		PROVIDER_TYPES,
		PROVIDER_TYPE_META,
		RUNTIME_LABELS,
		authKindsFor,
		defaultModelFor,
		envVarForConnection,
		modelCandidatesFor,
		piProviderForConnection,
		routeKey,
		routeLabel,
		validRuntimesFor,
		type AiConfig,
		type AuthKind,
		type Connection,
		type ProviderType,
		type RouteConfig,
		type RuntimeId
	} from '$lib/shared/ai-config';
	import { t, tn } from '$lib/i18n/locale.svelte';
	import type { MessageKey } from '$lib/i18n/locale.svelte';

	const wizardStepLabels = [
		'providers.wizard.stepProvider',
		'providers.wizard.stepSignIn',
		'providers.wizard.stepRoutes'
	] as const satisfies readonly MessageKey[];

	interface Props {
		onChanged?: () => void;
	}
	let { onChanged }: Props = $props();

	interface KeyStatus {
		id: string;
		label: string;
		envVar: string;
		present: boolean;
		usable: boolean;
		source: 'env' | 'login' | null;
	}
	type WizardRoute = { enabled: boolean; model: string };
	interface WizardState {
		step: 1 | 2 | 3;
		type: ProviderType | null;
		auth: AuthKind;
		key: string;
		name: string;
		baseURL: string;
		routes: Partial<Record<RuntimeId, WizardRoute>>;
		error: string;
	}

	let keys = $state<KeyStatus[]>([]);
	let expanded = $state<string[]>([]);
	let drafts = $state<Record<string, string>>({});
	let savingKey = $state<string | null>(null);
	let busy = $state(false);
	let error = $state<string | null>(null);
	let confirmRemove = $state<string | null>(null);
	let newRoute = $state<Record<string, string>>({});
	let wizard = $state<WizardState | null>(null);

	const keyByEnv = $derived(new Map(keys.map((k) => [k.envVar, k])));
	const connections = $derived($aiConfig.connections);
	const connectedTypes = $derived(new Set(connections.map((c) => c.type)));

	onMount(() => {
		void refreshKeys();
		if (connections[0]) expanded = [connections[0].id];
	});

	$effect(() => {
		const request = $providerWizardRequest;
		if (request === undefined) return;
		providerWizardRequest.set(undefined);
		openWizard(request);
	});

	let seeded = false;
	$effect(() => {
		if (seeded || connections.length === 0) return;
		seeded = true;
		expanded = [connections[0].id];
	});

	async function refreshKeys() {
		try {
			const res = await fetch('/api/keys');
			if (!res.ok) return;
			const data = await res.json();
			if (Array.isArray(data.providers)) keys = data.providers;
		} catch {
			// Key status is advisory.
		}
	}

	async function refreshAll() {
		await Promise.all([refreshKeys(), loadAiConfig(true)]);
		onChanged?.();
	}

	function toggleExpanded(id: string) {
		expanded = expanded.includes(id) ? expanded.filter((x) => x !== id) : [...expanded, id];
	}

	function healthFor(connection: Connection) {
		return $aiConfigHealth[connection.id] ?? null;
	}

	function statusFor(connection: Connection): { label: string; cls: string } {
		const health = healthFor(connection);
		const key = keyByEnv.get(connection.auth.envVar);
		if (connection.auth.kind === 'login') {
			return health?.loginAvailable
				? { label: t('providers.status.usingLogin'), cls: 'login' }
				: { label: t('providers.status.loginMissing'), cls: 'missing' };
		}
		if (connection.type === 'compatible') {
			return key?.present
				? { label: t('providers.status.keySet'), cls: 'ok' }
				: { label: t('providers.status.noKeyLocal'), cls: 'optional' };
		}
		if (key?.present || health?.usable) {
			return {
				label: connection.type === 'cursor' ? t('providers.status.seatConnected') : t('providers.status.keySet'),
				cls: 'ok'
			};
		}
		return { label: t('providers.status.missing'), cls: 'missing' };
	}

	function typeDesc(type: ProviderType): string {
		return t(`providers.type.${type}.desc`);
	}
	function typeLabel(type: ProviderType): string {
		return type === 'compatible' ? t('providers.type.compatible.label') : PROVIDER_TYPE_META[type].label;
	}

	function routeIsActive(connection: Connection, route: RouteConfig): boolean {
		return (
			$aiConfig.active?.connectionId === connection.id && $aiConfig.active?.runtime === route.runtime
		);
	}

	function routeModels(connection: Connection, route: RouteConfig) {
		const candidates = modelCandidatesFor(connection.type, route.runtime);
		if (route.model && !candidates.some((c) => c.id === route.model)) {
			return [{ id: route.model, label: route.model }, ...candidates];
		}
		return candidates;
	}

	function updateConnection(next: AiConfig, connectionId: string, fn: (c: Connection) => Connection): AiConfig {
		return {
			...next,
			connections: next.connections.map((c) => (c.id === connectionId ? fn(c) : c))
		};
	}

	async function commit(next: AiConfig) {
		busy = true;
		error = null;
		try {
			await saveAiConfig(next);
			await refreshAll();
		} catch (err) {
			error = (err as Error).message;
		} finally {
			busy = false;
		}
	}

	async function useRoute(connection: Connection, route: RouteConfig) {
		busy = true;
		error = null;
		try {
			await activateRoute(connection.id, route.runtime);
			await refreshAll();
		} catch (err) {
			error = (err as Error).message;
		} finally {
			busy = false;
		}
	}

	async function changeRouteModel(connection: Connection, route: RouteConfig, value: string) {
		const model = value.trim();
		if (!model || model === route.model) return;
		const next = updateConnection({ ...$aiConfig }, connection.id, (c) => ({
			...c,
			routes: c.routes.map((r) => (r.runtime === route.runtime ? { ...r, model } : r))
		}));
		if ($aiConfig.active?.connectionId === connection.id && $aiConfig.active.runtime === route.runtime) {
			next.active = { connectionId: connection.id, runtime: route.runtime };
		}
		await commit(next);
	}

	function availableRuntimesFor(connection: Connection): RuntimeId[] {
		const used = new Set(connection.routes.map((r) => r.runtime));
		return validRuntimesFor(connection.type, connection.auth.kind).filter((r) => !used.has(r));
	}

	async function addRoute(connection: Connection) {
		const runtime = (newRoute[connection.id] || availableRuntimesFor(connection)[0]) as RuntimeId;
		if (!runtime) return;
		const model = defaultModelFor(connection.type, runtime);
		if (!model) return;
		const next = updateConnection({ ...$aiConfig }, connection.id, (c) => ({
			...c,
			routes: [...c.routes, { runtime, model }]
		}));
		newRoute = { ...newRoute, [connection.id]: '' };
		await commit(next);
	}

	async function removeRoute(connection: Connection, route: RouteConfig) {
		const remaining = connection.routes.filter((r) => r.runtime !== route.runtime);
		let next: AiConfig = {
			...$aiConfig,
			connections: remaining.length
				? $aiConfig.connections.map((c) =>
						c.id === connection.id ? { ...c, routes: remaining } : c
					)
				: $aiConfig.connections.filter((c) => c.id !== connection.id)
		};
		if (
			$aiConfig.active?.connectionId === connection.id &&
			$aiConfig.active.runtime === route.runtime
		) {
			const fallback = next.connections.flatMap((c) =>
				c.routes.map((r) => ({ connectionId: c.id, runtime: r.runtime }))
			)[0];
			next = { ...next, active: fallback ?? null };
		}
		confirmRemove = null;
		await commit(next);
	}

	async function removeConnection(connection: Connection) {
		let next: AiConfig = {
			...$aiConfig,
			connections: $aiConfig.connections.filter((c) => c.id !== connection.id)
		};
		if ($aiConfig.active?.connectionId === connection.id) {
			const fallback = next.connections.flatMap((c) =>
				c.routes.map((r) => ({ connectionId: c.id, runtime: r.runtime }))
			)[0];
			next = { ...next, active: fallback ?? null };
		}
		confirmRemove = null;
		await commit(next);
	}

	async function saveKey(connection: Connection) {
		const envVar = connection.auth.envVar;
		const value = (drafts[envVar] ?? '').trim();
		if (!value) return;
		savingKey = envVar;
		error = null;
		try {
			const res = await fetch('/api/keys', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ envVar, value })
			});
			const data = await res.json();
			if (!res.ok) throw new Error(data.error ?? 'Could not save the key');
			drafts = { ...drafts, [envVar]: '' };
			await refreshAll();
		} catch (err) {
			error = (err as Error).message;
		} finally {
			savingKey = null;
		}
	}

	async function clearKey(connection: Connection) {
		savingKey = connection.auth.envVar;
		error = null;
		try {
			const res = await fetch('/api/keys', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ envVar: connection.auth.envVar, value: '' })
			});
			const data = await res.json();
			if (!res.ok) throw new Error(data.error ?? 'Could not remove the key');
			await refreshAll();
		} catch (err) {
			error = (err as Error).message;
		} finally {
			savingKey = null;
		}
	}

	// ── Add provider wizard ─────────────────────────────────────────────
	function openWizard(type?: string | null) {
		wizard = {
			step: 1,
			type: null,
			auth: 'apiKey',
			key: '',
			name: '',
			baseURL: 'http://localhost:11434/v1',
			routes: {},
			error: ''
		};
		if (type && PROVIDER_TYPES.includes(type as ProviderType)) {
			chooseType(type as ProviderType);
		}
	}

	function closeWizard() {
		wizard = null;
	}

	function logoLetter(type: ProviderType): string {
		if (type === 'compatible') return '↔';
		return PROVIDER_TYPE_META[type].short.slice(0, 1);
	}

	function typeAvailable(type: ProviderType): boolean {
		if (type === 'compatible') return true;
		return !connectedTypes.has(type);
	}

	function initRoutes(w: WizardState) {
		if (!w.type) return;
		w.routes = {};
		for (const runtime of validRuntimesFor(w.type, w.auth)) {
			w.routes[runtime] = { enabled: true, model: defaultModelFor(w.type, runtime) };
		}
	}

	function chooseType(type: ProviderType) {
		if (!wizard || !typeAvailable(type)) return;
		wizard.type = type;
		wizard.auth = authKindsFor(type)[0];
		wizard.error = '';
		initRoutes(wizard);
		wizard.step = 2;
	}

	function setAuth(kind: AuthKind) {
		if (!wizard) return;
		wizard.auth = kind;
		wizard.error = '';
		initRoutes(wizard);
	}

	function setWizardField<K extends keyof WizardState>(field: K, value: WizardState[K]) {
		if (wizard) wizard[field] = value;
	}

	function wizardNext() {
		if (!wizard) return;
		if (wizard.step === 2) {
			if (wizard.type === 'gemini' && !wizard.key.trim()) {
				wizard.error = 'Paste a Gemini API key to continue.';
				return;
			}
			if (wizard.type === 'cursor' && !wizard.key.trim()) {
				wizard.error = 'Paste a Cursor API key to continue.';
				return;
			}
			if (wizard.type === 'compatible' && !wizard.baseURL.trim()) {
				wizard.error = 'A base URL is required.';
				return;
			}
			wizard.step = 3;
		}
	}

	function wizardBack() {
		if (!wizard) return;
		if (wizard.step > 1) {
			wizard.step = (wizard.step - 1) as 1 | 2 | 3;
			wizard.error = '';
		}
	}

	function toggleWizardRoute(runtime: RuntimeId, checked: boolean) {
		if (!wizard || !wizard.routes[runtime]) return;
		wizard.routes[runtime] = { ...wizard.routes[runtime], enabled: checked };
	}

	function setWizardModel(runtime: RuntimeId, model: string) {
		if (!wizard || !wizard.routes[runtime]) return;
		wizard.routes[runtime] = { ...wizard.routes[runtime], model };
	}

	function makeConnectionId(type: ProviderType): string {
		if (type !== 'compatible') return type;
		const base = (wizard?.name ?? '')
			.trim()
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, '-')
			.replace(/^-+|-+$/g, '')
			.slice(0, 24);
		const suffix = Math.random().toString(36).slice(2, 6);
		return `compat-${base || 'endpoint'}-${suffix}`;
	}

	async function addProvider() {
		if (!wizard || !wizard.type) return;
		const type = wizard.type;
		const chosen = Object.entries(wizard.routes)
			.filter(([, value]) => value?.enabled)
			.map(([runtime, value]) => ({ runtime: runtime as RuntimeId, model: value?.model?.trim() ?? '' }));
		if (chosen.length === 0) {
			wizard.error = 'Enable at least one route.';
			return;
		}
		if (chosen.some((r) => !r.model)) {
			wizard.error = 'Every enabled route needs a model.';
			return;
		}
		const id = makeConnectionId(type);
		const envVar = envVarForConnection(type, id);
		const baseURL = wizard.baseURL.trim().replace(/\/+$/, '');

		const provisional: Connection = {
			id,
			type,
			label:
				type === 'compatible'
					? wizard.name.trim() || 'OpenAI compatible'
					: PROVIDER_TYPE_META[type].label,
			auth: {
				kind: wizard.auth,
				envVar,
				...(type === 'compatible' ? { baseURL } : {})
			},
			routes: [],
			createdAt: Date.now()
		};
		const piPrefix = piProviderForConnection(provisional);
		const routes: RouteConfig[] = chosen.map((route) => ({
			runtime: route.runtime,
			model:
				type === 'compatible' && !route.model.startsWith(`${piPrefix}/`)
					? `${piPrefix}/${route.model}`
					: route.model
		}));
		const connection: Connection = { ...provisional, routes };

		busy = true;
		error = null;
		try {
			if (wizard.key.trim()) {
				const res = await fetch('/api/keys', {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ envVar, value: wizard.key.trim() })
				});
				const data = await res.json();
				if (!res.ok) throw new Error(data.error ?? 'Could not save the API key');
			}
			const active = $aiConfig.active ?? { connectionId: id, runtime: routes[0].runtime };
			await saveAiConfig({
				...$aiConfig,
				connections: [...$aiConfig.connections, connection],
				active
			});
			expanded = [connection.id, ...expanded];
			wizard = null;
			await refreshAll();
		} catch (err) {
			const message = (err as Error).message;
			if (wizard) wizard.error = message;
			else error = message;
		} finally {
			busy = false;
		}
	}
</script>

<div class="providers-panel">
	<div class="page-head">
		<div>
			<h2>{t('providers.title')}</h2>
			<p>{t('providers.subtitle')}</p>
		</div>
		<button class="btn-primary" onclick={() => openWizard(null)} disabled={busy}>
			<Plus size={12} /> {t('providers.add')}
		</button>
	</div>

	{#if error}
		<div class="error-banner">
			<span>{error}</span>
			<button aria-label={t('providers.dismiss')} onclick={() => (error = null)}><X size={12} /></button>
		</div>
	{/if}

	{#if connections.length === 0}
		<div class="empty-state">
			<div class="empty-title">{t('providers.emptyTitle')}</div>
			<p>{t('providers.emptyBody')}</p>
			<button class="btn-primary" onclick={() => openWizard(null)}><Plus size={12} /> {t('providers.add')}</button>
		</div>
	{/if}

	<div class="provider-list">
		{#each connections as connection (connection.id)}
			{@const status = statusFor(connection)}
			<div class="provider-card" class:expanded={expanded.includes(connection.id)}>
				<button class="provider-head" onclick={() => toggleExpanded(connection.id)}>
					<span class="provider-logo {connection.type}">{logoLetter(connection.type)}</span>
					<span class="provider-title">
						<span class="provider-name">{connection.label}</span>
						<span class="provider-sub">
							{status.label} ·
							{tn('providers.routeCount', connection.routes.length, { count: connection.routes.length })}
						</span>
					</span>
					<span class="badge {status.cls}">{status.label}</span>
					<span class="chev" class:rot={expanded.includes(connection.id)}>
						<ChevronDown size={13} />
					</span>
				</button>

				{#if expanded.includes(connection.id)}
					<div class="provider-body">
						<div class="auth-card">
							<div class="auth-top">
								<span class="auth-label">
									{#if connection.auth.kind === 'login'}
										{connection.type === 'anthropic' ? t('providers.auth.claudeLogin') : t('providers.auth.chatgptLogin')}
									{:else if connection.type === 'cursor'}
										{t('providers.auth.cursorSeat')}
									{:else if connection.type === 'compatible'}
										{t('providers.auth.endpoint')}
									{:else}
										{t('providers.auth.apiKey')}
									{/if}
								</span>
								<span class="env">{connection.auth.envVar}</span>
							</div>

							{#if connection.auth.kind === 'login'}
								<p class="auth-note">
									{#if healthFor(connection)?.loginAvailable}
										{t('providers.signedIn', {
											runtime: connection.type === 'anthropic' ? 'Claude Code' : 'Codex'
										})}
									{:else}
										{t('providers.noLogin', {
											command: connection.type === 'anthropic' ? 'claude' : 'codex'
										})}
									{/if}
								</p>
								<button class="btn-secondary small" onclick={refreshAll}>{t('providers.recheck')}</button>
							{:else}
								{#if connection.type === 'compatible'}
									<p class="auth-note">
										{t('providers.compatBase', { url: connection.auth.baseURL ?? '' })}
										<br />{t('providers.compatKeyOptional')}
									</p>
								{/if}
								<div class="key-line">
									<input
										type="password"
										placeholder={keyByEnv.get(connection.auth.envVar)?.present
											? t('providers.replaceKey')
											: t('providers.pasteKey')}
										value={drafts[connection.auth.envVar] ?? ''}
										oninput={(e) =>
											(drafts = {
												...drafts,
												[connection.auth.envVar]: e.currentTarget.value
											})}
										onkeydown={(e) => e.key === 'Enter' && saveKey(connection)}
									/>
									<button
										class="btn-secondary small"
										disabled={savingKey === connection.auth.envVar ||
											!(drafts[connection.auth.envVar] ?? '').trim()}
										onclick={() => saveKey(connection)}
									>
										{savingKey === connection.auth.envVar ? t('providers.saving') : t('providers.saveKey')}
									</button>
								</div>
								{#if keyByEnv.get(connection.auth.envVar)?.present}
									<button class="link-danger" onclick={() => clearKey(connection)}>
										{t('providers.removeStoredKey')}
									</button>
								{/if}
							{/if}
						</div>

						<div class="route-head">
							<span>{t('providers.routes')}</span>
							<span class="route-head-note">{t('providers.routesNote')}</span>
						</div>

						{#each connection.routes as route (route.runtime)}
							<div class="route-row" class:active={routeIsActive(connection, route)}>
								<span class="route-name">{routeLabel(connection, route.runtime)}</span>
								{#if connection.type === 'compatible'}
									<input
										class="model-input"
										list={`models-${connection.id}-${route.runtime}`}
										value={route.model}
										onchange={(e) => changeRouteModel(connection, route, e.currentTarget.value)}
										aria-label={`${routeLabel(connection, route.runtime)} model`}
									/>
								{:else}
									<input
										class="model-input"
										list={`models-${connection.id}-${route.runtime}`}
										value={route.model}
										onchange={(e) => changeRouteModel(connection, route, e.currentTarget.value)}
										aria-label={`${routeLabel(connection, route.runtime)} model`}
									/>
								{/if}
								<datalist id={`models-${connection.id}-${route.runtime}`}>
									{#each routeModels(connection, route) as m (m.id)}
										<option value={m.id}>{m.label}</option>
									{/each}
								</datalist>
								{#if routeIsActive(connection, route)}
									<span class="active-badge">{t('providers.active')}</span>
								{:else}
									<button class="btn-ghost small" onclick={() => useRoute(connection, route)} disabled={busy}>
										{t('providers.use')}
									</button>
								{/if}
								{#if confirmRemove === routeKey(connection.id, route.runtime)}
									<span class="confirm-inline">
										{t('providers.removeQuestion')}
										<button class="link-danger" onclick={() => removeRoute(connection, route)}>{t('providers.yes')}</button>
										<button class="link-muted" onclick={() => (confirmRemove = null)}>{t('providers.no')}</button>
									</span>
								{:else}
									<button
										class="icon-x"
										aria-label={t('providers.removeRouteAria', { name: routeLabel(connection, route.runtime) })}
										onclick={() => (confirmRemove = routeKey(connection.id, route.runtime))}
									>
										<X size={12} />
									</button>
								{/if}
							</div>
						{/each}

						{#if availableRuntimesFor(connection).length > 0}
							<div class="add-route">
								<select
									value={newRoute[connection.id] ?? availableRuntimesFor(connection)[0]}
									onchange={(e) => (newRoute = { ...newRoute, [connection.id]: e.currentTarget.value })}
								>
									{#each availableRuntimesFor(connection) as runtime (runtime)}
										<option value={runtime}>{RUNTIME_LABELS[runtime]}</option>
									{/each}
								</select>
								<button class="btn-secondary small" onclick={() => addRoute(connection)} disabled={busy}>
									{t('providers.addRoute')}
								</button>
							</div>
						{/if}

						<div class="provider-foot">
							{#if confirmRemove === connection.id}
								<span class="confirm-inline">
									{t('providers.removeProviderQuestion', { name: connection.label })}
									<button class="link-danger" onclick={() => removeConnection(connection)}>{t('providers.remove')}</button>
									<button class="link-muted" onclick={() => (confirmRemove = null)}>{t('providers.cancel')}</button>
								</span>
							{:else}
								<button class="link-danger" onclick={() => (confirmRemove = connection.id)}>
									<Trash2 size={12} /> {t('providers.removeProvider')}
								</button>
							{/if}
							<span class="foot-note">
								{connection.type === 'compatible'
									? t('providers.compatFoot')
									: connection.type === 'gemini'
										? t('providers.geminiFoot')
										: ''}
							</span>
						</div>
					</div>
				{/if}
			</div>
		{/each}
	</div>

	<div class="soft-note">
		<strong>{t('providers.softTitle')}</strong>
		{t('providers.softBody')}
	</div>
</div>

{#if wizard}
	<!-- svelte-ignore a11y_click_events_have_key_events -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div class="wizard-overlay" onclick={(e) => e.target === e.currentTarget && closeWizard()}>
		<div class="wizard" role="dialog" aria-modal="true" aria-label={t('providers.wizard.title')}>
			<div class="wizard-head">
				<div class="wh">
					<h3>{t('providers.wizard.title')}</h3>
					<p>
						{#if wizard.step === 1}
							{t('providers.wizard.stepDesc1')}
						{:else if wizard.step === 2}
							{t('providers.wizard.stepDesc2')}
						{:else}
							{t('providers.wizard.stepDesc3')}
						{/if}
					</p>
					<div class="wiz-steps">
						{#each wizardStepLabels as labelKey, i}
							{@const n = i + 1}
							{#if i}<span class="wiz-sep"></span>{/if}
							<span
								class="wiz-step"
								class:on={n === wizard.step}
								class:done={n < wizard.step}
							>
								<span>{n < wizard.step ? '✓' : n}</span>
								{t(labelKey)}
							</span>
						{/each}
					</div>
				</div>
				<button class="wiz-close" aria-label={t('providers.wizard.close')} onclick={closeWizard}><X size={14} /></button>
			</div>

			<div class="wizard-body">
				{#if wizard.step === 1}
					<div class="type-grid">
						{#each PROVIDER_TYPES.filter((t) => t !== 'cursor') as type (type)}
							{@const available = typeAvailable(type)}
							<button
								class="type-card"
								disabled={!available}
								onclick={() => chooseType(type)}
							>
								<span class="type-logo {type}">{logoLetter(type)}</span>
								<span class="type-text">
									<strong>{typeLabel(type)}</strong>
									<small>{typeDesc(type)}</small>
								</span>
								{#if available}
									<span class="type-routes">
										{tn('providers.routeCount', validRuntimesFor(type, authKindsFor(type)[0]).length, {
											count: validRuntimesFor(type, authKindsFor(type)[0]).length
										})}
									</span>
								{:else}
									<span class="badge ok">{t('providers.connected')}</span>
								{/if}
							</button>
						{/each}
					</div>
					<button
						class="cursor-card"
						disabled={!typeAvailable('cursor')}
						onclick={() => chooseType('cursor')}
					>
						<span class="type-logo cursor">C</span>
						<span class="type-text">
							<strong>{t('providers.wizard.cursorCard')}</strong>
							<small>{t('providers.wizard.cursorCardDesc')}</small>
						</span>
						{#if typeAvailable('cursor')}<span class="type-routes">{tn('providers.routeCount', 1, { count: 1 })}</span>
						{:else}<span class="badge ok">{t('providers.connected')}</span>{/if}
					</button>
					<div class="wizard-note">
						<strong>{t('providers.wizard.noteTitle')}</strong>
						{t('providers.wizard.noteBody')}
					</div>
				{:else if wizard.step === 2}
					{#if wizard.type === 'cursor'}
						<div class="auth-option selected">
							<span class="radio"></span>
							<div class="at">
								<strong>{t('providers.wizard.cursorKey')}</strong>
								<small>{t('providers.wizard.cursorKeyDesc')}</small>
							</div>
							<span class="badge env">{t('providers.wizard.required')}</span>
						</div>
						<div class="field">
							<label for="wiz-key">CURSOR_API_KEY</label>
							<input
								id="wiz-key"
								type="password"
								placeholder={t('providers.pasteKey')}
								value={wizard.key}
								oninput={(e) => setWizardField('key', e.currentTarget.value)}
							/>
						</div>
						<div class="wizard-note">
							<strong>{t('providers.wizard.cursorClosedTitle')}</strong>
							{t('providers.wizard.cursorClosedBody')}
						</div>
					{:else if wizard.type === 'compatible'}
						<div class="field">
							<label for="wiz-name">{t('providers.wizard.displayName')}</label>
							<input
								id="wiz-name"
								placeholder={t('providers.wizard.displayNamePlaceholder')}
								value={wizard.name}
								oninput={(e) => setWizardField('name', e.currentTarget.value)}
							/>
							<div class="hint">{t('providers.wizard.displayNameHint')}</div>
						</div>
						<div class="field">
							<label for="wiz-base">{t('providers.wizard.baseUrl')}</label>
							<input
								id="wiz-base"
								placeholder="http://localhost:11434/v1"
								value={wizard.baseURL}
								oninput={(e) => setWizardField('baseURL', e.currentTarget.value)}
							/>
							<div class="hint">{t('providers.wizard.baseUrlHint')}</div>
						</div>
						<div class="field">
							<label for="wiz-key">{t('providers.wizard.apiKeyLabel')} <span>{t('providers.wizard.optional')}</span></label>
							<input
								id="wiz-key"
								type="password"
								placeholder={t('providers.wizard.leaveEmpty')}
								value={wizard.key}
								oninput={(e) => setWizardField('key', e.currentTarget.value)}
							/>
							<div class="hint">{t('providers.wizard.keyStoredHint')}</div>
						</div>
					{:else if wizard.type === 'gemini'}
						<div class="auth-option selected">
							<span class="radio"></span>
							<div class="at">
								<strong>{t('providers.wizard.googleKey')}</strong>
								<small>{t('providers.wizard.googleKeyDesc')}</small>
							</div>
							<span class="badge env">{t('providers.auth.apiKey')}</span>
						</div>
						<div class="field">
							<label for="wiz-key">GEMINI_API_KEY</label>
							<input
								id="wiz-key"
								type="password"
								placeholder={t('providers.pasteKey')}
								value={wizard.key}
								oninput={(e) => setWizardField('key', e.currentTarget.value)}
							/>
							<div class="hint">{t('providers.wizard.getKeyHint')}</div>
						</div>
					{:else if wizard.type}
						{#each authKindsFor(wizard.type) as kind (kind)}
							<div
								class="auth-option"
								class:selected={wizard.auth === kind}
								role="button"
								tabindex="0"
								onclick={() => setAuth(kind)}
								onkeydown={(e) => (e.key === 'Enter' || e.key === ' ') && setAuth(kind)}
							>
								<span class="radio"></span>
								<div class="at">
									<strong>{kind === 'apiKey' ? t('providers.auth.apiKey') : wizard.type === 'anthropic' ? t('providers.auth.claudeLogin') : t('providers.auth.chatgptLogin')}</strong>
									<small>
										{#if kind === 'apiKey'}
											{ wizard.type === 'anthropic'
												? t('providers.wizard.apiKeyBilledAnthropic')
												: t('providers.wizard.apiKeyBilledOpenai') }
										{:else}
											{ wizard.type === 'anthropic'
												? t('providers.wizard.loginSeatAnthropic')
												: t('providers.wizard.loginSeatOpenai') }
										{/if}
									</small>
								</div>
								<span class="badge {kind === 'apiKey' ? 'env' : 'login'}">
									{kind === 'apiKey' ? t('providers.wizard.recommended') : t('providers.wizard.cliLogin')}
								</span>
							</div>
						{/each}
						{#if wizard.auth === 'apiKey'}
							<div class="field">
								<label for="wiz-key">{wizard.type === 'anthropic' ? 'ANTHROPIC_API_KEY' : 'OPENAI_API_KEY'}</label>
								<input
								id="wiz-key"
								type="password"
								placeholder={t('providers.pasteKey')}
								value={wizard.key}
								oninput={(e) => setWizardField('key', e.currentTarget.value)}
							/>
								<div class="hint">{t('providers.wizard.keyStoredOverride')}</div>
							</div>
						{:else}
							<div class="wizard-note">
								<strong>{t('providers.wizard.noKeyTitle')}</strong>
								{t('providers.wizard.noKeyBody', {
									runtime: wizard.type === 'anthropic' ? 'Claude Code' : 'Codex'
								})}
							</div>
						{/if}
					{/if}
					{#if wizard.error}<div class="inline-error">{wizard.error}</div>{/if}
				{:else}
					{#if wizard.type}
						{#each validRuntimesFor(wizard.type, wizard.auth) as runtime (runtime)}
							{@const cfg = wizard.routes[runtime]}
							{#if cfg}
								<div class="route-choice" class:selected={cfg.enabled}>
									<div class="rc-top">
										<input
											type="checkbox"
											checked={cfg.enabled}
											onchange={(e) => toggleWizardRoute(runtime, e.currentTarget.checked)}
										/>
										<span class="rc-name">
											<strong>{RUNTIME_LABELS[runtime]}</strong>
											<small>
												{#if runtime === 'pi'}
													{t('providers.wizard.piCalls', {
														provider: wizard.type === 'compatible'
															? t('providers.auth.endpoint')
															: PROVIDER_TYPE_META[wizard.type].label
													})}
												{:else if runtime === 'claude-code'}
													{t('providers.wizard.runsClaudeSdk')}
												{:else if runtime === 'codex'}
													{t('providers.wizard.runsCodexSdk')}
												{:else}
													{t('providers.wizard.runsCursor')}
												{/if}
											</small>
										</span>
										{#if runtime === 'pi'}
											<span class="badge pi">{t('providers.wizard.via', { provider: wizard.type === 'compatible' ? t('providers.auth.endpoint') : PROVIDER_TYPE_META[wizard.type].short })}</span>
										{/if}
									</div>
									{#if wizard.type === 'compatible' && runtime === 'pi'}
										<input
											class="rc-model"
											placeholder={t('providers.wizard.modelPlaceholder')}
											value={cfg.model}
											oninput={(e) => setWizardModel(runtime, e.currentTarget.value)}
											disabled={!cfg.enabled}
										/>
									{:else}
										<select
											class="rc-model"
											disabled={!cfg.enabled}
											value={cfg.model}
											onchange={(e) => setWizardModel(runtime, e.currentTarget.value)}
										>
											{#each modelCandidatesFor(wizard.type, runtime) as m (m.id)}
												<option value={m.id}>{m.label}</option>
											{/each}
										</select>
									{/if}
								</div>
							{/if}
						{/each}
						{#if wizard.type === 'gemini'}
							<div class="wizard-note">
								<strong>{t('providers.wizard.geminiNoteTitle')}</strong>
								{t('providers.wizard.geminiNoteBody')}
							</div>
						{:else if wizard.type === 'compatible'}
							<div class="wizard-note">
								<strong>{t('providers.wizard.compatNoteTitle')}</strong>
								{t('providers.wizard.compatNoteBody')}
							</div>
						{:else if wizard.type === 'cursor'}
							<div class="wizard-note">
								<strong>{t('providers.wizard.cursorNoteTitle')}</strong>
								{t('providers.wizard.cursorNoteBody')}
							</div>
						{/if}
					{/if}
					{#if wizard.error}<div class="inline-error">{wizard.error}</div>{/if}
				{/if}
			</div>

			<div class="wizard-foot">
				<button
					class="btn-secondary"
					onclick={wizardBack}
					disabled={wizard.step === 1 || busy}
				>
					{t('providers.wizard.back')}
				</button>
				<div class="foot-right">
					<button class="btn-secondary" onclick={closeWizard} disabled={busy}>{t('providers.cancel')}</button>
					{#if wizard.step === 2}
						<button class="btn-primary" onclick={wizardNext} disabled={busy}>{t('providers.wizard.continue')}</button>
					{:else if wizard.step === 3}
						<button class="btn-primary" onclick={addProvider} disabled={busy}>
							{busy ? t('providers.wizard.adding') : t('providers.add')}
						</button>
					{/if}
				</div>
			</div>
		</div>
	</div>
{/if}

<style>
	.providers-panel {
		font-family: var(--font-sans);
		color: var(--text);
	}
	.page-head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 16px;
		margin-bottom: 14px;
	}
	.page-head h2 {
		margin: 0 0 3px;
		font-size: 13px;
		font-weight: 600;
	}
	.page-head p {
		margin: 0;
		color: var(--text-muted);
		font-size: 11.5px;
		line-height: 1.5;
		max-width: 470px;
	}
	.btn-primary,
	.btn-secondary,
	.btn-ghost {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 5px;
		border-radius: 6px;
		font: inherit;
		font-size: 12px;
		font-weight: 500;
		cursor: pointer;
		white-space: nowrap;
	}
	.btn-primary {
		height: 28px;
		padding: 0 10px;
		border: 1px solid var(--accent);
		background: var(--accent);
		color: #fff;
	}
	.btn-primary:hover {
		filter: brightness(1.04);
	}
	.btn-primary:disabled,
	.btn-secondary:disabled {
		opacity: 0.45;
		cursor: default;
	}
	.btn-secondary {
		height: 27px;
		padding: 0 9px;
		border: 1px solid var(--border-light);
		background: var(--bg-elevated);
		color: var(--text-secondary);
	}
	.btn-secondary:hover {
		background: var(--bg-hover);
		color: var(--text);
	}
	.btn-secondary.small,
	.btn-ghost.small {
		height: 25px;
		font-size: 11px;
		padding: 0 8px;
	}
	.btn-ghost {
		height: 25px;
		padding: 0 8px;
		border: 0;
		background: transparent;
		color: var(--accent);
	}
	.btn-ghost:hover {
		background: var(--bg-hover);
	}
	.error-banner {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		margin-bottom: 10px;
		padding: 7px 9px;
		border: 1px solid rgba(239, 68, 68, 0.35);
		border-radius: 7px;
		background: rgba(239, 68, 68, 0.1);
		color: var(--text);
		font-size: 11.5px;
		line-height: 1.4;
	}
	.error-banner button {
		border: 0;
		background: none;
		color: inherit;
		cursor: pointer;
		padding: 2px;
	}
	.empty-state {
		border: 1px dashed var(--border);
		border-radius: 9px;
		padding: 20px 18px;
		text-align: center;
		background: var(--bg-surface);
		margin-bottom: 12px;
	}
	.empty-title {
		font-size: 12.5px;
		font-weight: 600;
	}
	.empty-state p {
		margin: 4px auto 10px;
		max-width: 380px;
		color: var(--text-muted);
		font-size: 11.5px;
		line-height: 1.5;
	}
	.provider-list {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.provider-card {
		border: 1px solid var(--border-light);
		border-radius: 9px;
		background: var(--bg-elevated);
		overflow: hidden;
	}
	.provider-card.expanded {
		border-color: var(--border);
	}
	.provider-head {
		display: flex;
		align-items: center;
		gap: 9px;
		width: 100%;
		height: 46px;
		padding: 0 10px;
		border: 0;
		background: transparent;
		color: var(--text);
		font: inherit;
		text-align: left;
		cursor: pointer;
	}
	.provider-head:hover {
		background: var(--bg-surface);
	}
	.provider-logo {
		width: 24px;
		height: 24px;
		display: grid;
		place-items: center;
		border-radius: 6px;
		font-size: 11px;
		font-weight: 700;
		color: #fff;
		background: #4b5563;
		flex: none;
	}
	.provider-logo.anthropic {
		background: #c15f3c;
	}
	.provider-logo.openai {
		background: #111827;
	}
	.provider-logo.gemini {
		background: linear-gradient(135deg, #4285f4, #7c3aed);
	}
	.provider-logo.compatible {
		background: #0f766e;
	}
	.provider-logo.cursor {
		background: #1f2937;
	}
	.provider-title {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}
	.provider-name {
		font-size: 12.5px;
		font-weight: 600;
	}
	.provider-sub {
		margin-top: 1px;
		color: var(--text-faint);
		font-size: 10.5px;
	}
	.badge {
		font-size: 10px;
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.035em;
		padding: 2px 6px;
		border-radius: 9px;
		white-space: nowrap;
	}
	.badge.ok {
		color: #15803d;
		background: #dcfce7;
	}
	.badge.login {
		color: #1d4ed8;
		background: #dbeafe;
	}
	.badge.missing {
		color: #b91c1c;
		background: #fee2e2;
	}
	.badge.optional {
		color: var(--text-faint);
		background: var(--bg-surface);
	}
	.badge.env {
		color: #6d28d9;
		background: #ede9fe;
	}
	.badge.pi {
		color: #6d28d9;
		background: #ede9fe;
	}
	.chev {
		display: inline-flex;
		color: var(--text-faint);
		transition: transform 0.12s;
	}
	.chev.rot {
		transform: rotate(180deg);
	}
	.provider-body {
		border-top: 1px solid var(--border-light);
		padding: 10px 10px 9px;
		background: var(--bg-elevated);
	}
	.auth-card {
		border: 1px solid var(--border-light);
		border-radius: 7px;
		background: var(--bg-surface);
		padding: 8px 9px;
		margin-bottom: 10px;
	}
	.auth-top {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.auth-label {
		font-size: 11.5px;
		font-weight: 600;
	}
	.env {
		font-family: var(--font-mono);
		font-size: 10px;
		color: var(--text-faint);
		background: var(--bg-elevated);
		border: 1px solid var(--border-light);
		border-radius: 4px;
		padding: 1px 5px;
	}
	.auth-note {
		margin: 5px 0 7px;
		color: var(--text-muted);
		font-size: 11px;
		line-height: 1.5;
	}
	.key-line {
		display: flex;
		gap: 6px;
	}
	.key-line input {
		flex: 1;
		min-width: 0;
		height: 27px;
		padding: 0 8px;
		border: 1px solid var(--border-light);
		border-radius: 6px;
		background: var(--bg-elevated);
		color: var(--text);
		font-family: var(--font-mono);
		font-size: 11px;
	}
	.link-danger,
	.link-muted {
		border: 0;
		background: none;
		font: inherit;
		font-size: 10.5px;
		padding: 0;
		cursor: pointer;
		text-decoration: underline;
	}
	.link-danger {
		color: #ef4444;
		margin-top: 5px;
	}
	.link-muted {
		color: var(--text-faint);
	}
	.route-head {
		display: flex;
		align-items: baseline;
		gap: 8px;
		padding: 0 1px 5px;
		color: var(--text-secondary);
		font-size: 10.5px;
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.05em;
	}
	.route-head-note {
		color: var(--text-faint);
		font-size: 10px;
		font-weight: 400;
		text-transform: none;
		letter-spacing: 0;
	}
	.route-row {
		display: flex;
		align-items: center;
		gap: 7px;
		padding: 5px 6px;
		border: 1px solid transparent;
		border-radius: 6px;
	}
	.route-row:hover {
		background: var(--bg-surface);
		border-color: var(--border-light);
	}
	.route-row.active {
		background: var(--accent-bg);
		border-color: color-mix(in srgb, var(--accent) 40%, var(--border-light));
	}
	.route-name {
		width: 128px;
		flex: none;
		font-size: 11.5px;
		font-weight: 500;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.model-input {
		flex: 1;
		min-width: 100px;
		height: 26px;
		padding: 0 6px;
		border: 1px solid var(--border-light);
		border-radius: 5px;
		background: var(--bg-elevated);
		color: var(--text-secondary);
		font-family: var(--font-mono);
		font-size: 10.5px;
	}
	.active-badge {
		color: var(--accent);
		font-size: 9.5px;
		font-weight: 700;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		padding: 0 3px;
	}
	.icon-x {
		width: 22px;
		height: 22px;
		display: grid;
		place-items: center;
		border: 0;
		background: none;
		color: var(--text-faint);
		border-radius: 4px;
		cursor: pointer;
	}
	.icon-x:hover {
		color: #ef4444;
		background: rgba(239, 68, 68, 0.12);
	}
	.confirm-inline {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		color: var(--text-faint);
		font-size: 10.5px;
	}
	.add-route {
		display: flex;
		gap: 6px;
		margin-top: 5px;
		padding: 4px 1px;
	}
	.add-route select {
		height: 25px;
		border: 1px solid var(--border-light);
		border-radius: 5px;
		background: var(--bg-elevated);
		color: var(--text-secondary);
		font: inherit;
		font-size: 11px;
		padding: 0 5px;
	}
	.provider-foot {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		margin-top: 6px;
		padding-top: 7px;
		border-top: 1px solid var(--border-light);
	}
	.provider-foot .link-danger {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		margin-top: 0;
	}
	.foot-note {
		color: var(--text-faint);
		font-size: 10.5px;
	}
	.soft-note {
		margin-top: 12px;
		padding: 8px 10px;
		border-radius: 7px;
		background: var(--bg-surface);
		border: 1px solid var(--border-light);
		color: var(--text-faint);
		font-size: 11px;
		line-height: 1.5;
	}
	.soft-note strong {
		color: var(--text-secondary);
		font-weight: 600;
	}
	.wizard-overlay {
		position: fixed;
		inset: 0;
		z-index: 420;
		display: grid;
		place-items: center;
		padding: 16px;
		background: rgba(17, 24, 39, 0.38);
		backdrop-filter: blur(2px);
	}
	.wizard {
		width: min(560px, 100%);
		max-height: min(680px, calc(100vh - 32px));
		display: flex;
		flex-direction: column;
		background: var(--bg-elevated);
		border: 1px solid var(--border-light);
		border-radius: 11px;
		box-shadow: 0 24px 60px rgba(20, 16, 8, 0.24);
		overflow: hidden;
		font-family: var(--font-sans);
		color: var(--text);
	}
	.wizard-head {
		display: flex;
		align-items: flex-start;
		gap: 12px;
		padding: 14px 16px 11px;
		border-bottom: 1px solid var(--border-light);
	}
	.wh {
		flex: 1;
	}
	.wizard-head h3 {
		margin: 0;
		font-size: 14px;
		font-weight: 600;
	}
	.wizard-head p {
		margin: 3px 0 0;
		color: var(--text-faint);
		font-size: 11px;
		line-height: 1.45;
	}
	.wizard-body {
		padding: 13px 16px;
		overflow-y: auto;
	}
	.wizard-foot {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 10px 16px;
		border-top: 1px solid var(--border-light);
		background: var(--bg-elevated);
	}
	.foot-right {
		display: flex;
		gap: 6px;
	}
	.wiz-steps {
		display: flex;
		align-items: center;
		gap: 5px;
		margin-top: 8px;
	}
	.wiz-step {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		color: var(--text-faint);
		font-size: 10.5px;
	}
	.wiz-step > span {
		width: 15px;
		height: 15px;
		display: grid;
		place-items: center;
		border-radius: 50%;
		background: var(--bg-surface);
		border: 1px solid var(--border-light);
		font-size: 9px;
	}
	.wiz-step.on {
		color: var(--text);
		font-weight: 600;
	}
	.wiz-step.on > span {
		background: var(--accent);
		border-color: var(--accent);
		color: #fff;
	}
	.wiz-step.done > span {
		background: #dcfce7;
		border-color: #bbf7d0;
		color: #15803d;
	}
	.wiz-sep {
		width: 14px;
		height: 1px;
		background: var(--border-light);
	}
	.wiz-close {
		width: 24px;
		height: 24px;
		display: grid;
		place-items: center;
		border: 0;
		background: none;
		border-radius: 5px;
		color: var(--text-faint);
		cursor: pointer;
	}
	.wiz-close:hover {
		background: var(--bg-hover);
		color: var(--text);
	}
	.type-grid {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.type-card,
	.cursor-card {
		display: flex;
		align-items: center;
		gap: 9px;
		width: 100%;
		padding: 8px 9px;
		border: 1px solid var(--border-light);
		border-radius: 7px;
		background: var(--bg-elevated);
		color: var(--text);
		font: inherit;
		text-align: left;
		cursor: pointer;
	}
	.type-card:hover:not(:disabled),
	.cursor-card:hover:not(:disabled) {
		border-color: var(--border);
		background: var(--bg-surface);
	}
	.type-card:disabled,
	.cursor-card:disabled {
		opacity: 0.55;
		cursor: default;
	}
	.cursor-card {
		margin-top: 6px;
	}
	.type-logo {
		width: 22px;
		height: 22px;
		display: grid;
		place-items: center;
		border-radius: 5px;
		background: #4b5563;
		color: #fff;
		font-size: 10px;
		font-weight: 700;
		flex: none;
	}
	.type-logo.anthropic {
		background: #c15f3c;
	}
	.type-logo.openai {
		background: #111827;
	}
	.type-logo.gemini {
		background: linear-gradient(135deg, #4285f4, #7c3aed);
	}
	.type-logo.compatible {
		background: #0f766e;
	}
	.type-logo.cursor {
		background: #1f2937;
	}
	.type-text {
		flex: 1;
		min-width: 0;
	}
	.type-text strong {
		display: block;
		font-size: 12px;
		font-weight: 600;
	}
	.type-text small {
		display: block;
		margin-top: 1px;
		color: var(--text-faint);
		font-size: 10.5px;
		line-height: 1.4;
	}
	.type-routes {
		color: var(--text-faint);
		font-size: 10px;
		white-space: nowrap;
	}
	.wizard-note {
		margin-top: 8px;
		padding: 8px 9px;
		border-radius: 6px;
		background: var(--bg-surface);
		border: 1px solid var(--border-light);
		color: var(--text-faint);
		font-size: 10.5px;
		line-height: 1.5;
	}
	.wizard-note strong {
		color: var(--text-secondary);
		font-weight: 600;
	}
	.auth-option {
		display: flex;
		align-items: flex-start;
		gap: 8px;
		padding: 8px 9px;
		border: 1px solid var(--border-light);
		border-radius: 7px;
		margin-bottom: 6px;
		cursor: pointer;
		background: var(--bg-elevated);
	}
	.auth-option.selected {
		border-color: color-mix(in srgb, var(--accent) 45%, var(--border-light));
		background: var(--accent-bg);
	}
	.radio {
		width: 12px;
		height: 12px;
		margin-top: 2px;
		border-radius: 50%;
		border: 1px solid var(--border);
		background: var(--bg-elevated);
		flex: none;
	}
	.auth-option.selected .radio {
		border: 4px solid var(--accent);
	}
	.at {
		flex: 1;
		min-width: 0;
	}
	.at strong {
		display: block;
		font-size: 11.5px;
		font-weight: 600;
	}
	.at small {
		display: block;
		margin-top: 1px;
		color: var(--text-faint);
		font-size: 10.5px;
		line-height: 1.45;
	}
	.field {
		margin-bottom: 9px;
	}
	.field label {
		display: block;
		margin-bottom: 3px;
		font-size: 10.5px;
		font-weight: 600;
		color: var(--text-secondary);
	}
	.field label span {
		font-weight: 400;
		color: var(--text-faint);
	}
	.field input {
		width: 100%;
		box-sizing: border-box;
		height: 28px;
		padding: 0 8px;
		border: 1px solid var(--border-light);
		border-radius: 5px;
		background: var(--bg-elevated);
		color: var(--text);
		font: inherit;
		font-size: 11.5px;
	}
	.hint {
		margin-top: 3px;
		color: var(--text-faint);
		font-size: 10px;
		line-height: 1.4;
	}
	.inline-error {
		margin-top: 8px;
		padding: 6px 8px;
		border-radius: 5px;
		border: 1px solid rgba(239, 68, 68, 0.35);
		background: rgba(239, 68, 68, 0.1);
		color: var(--text);
		font-size: 10.5px;
		line-height: 1.4;
	}
	.route-choice {
		border: 1px solid var(--border-light);
		border-radius: 7px;
		padding: 8px 9px;
		margin-bottom: 6px;
		background: var(--bg-elevated);
	}
	.route-choice.selected {
		border-color: color-mix(in srgb, var(--accent) 45%, var(--border-light));
		background: var(--accent-bg);
	}
	.rc-top {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.rc-top input[type='checkbox'] {
		width: 13px;
		height: 13px;
		accent-color: var(--accent);
		flex: none;
	}
	.rc-name {
		flex: 1;
		min-width: 0;
	}
	.rc-name strong {
		display: block;
		font-size: 11.5px;
		font-weight: 600;
	}
	.rc-name small {
		display: block;
		margin-top: 1px;
		color: var(--text-faint);
		font-size: 10.5px;
		line-height: 1.4;
	}
	.rc-model {
		width: 100%;
		box-sizing: border-box;
		margin-top: 6px;
		height: 27px;
		padding: 0 7px;
		border: 1px solid var(--border-light);
		border-radius: 5px;
		background: var(--bg-elevated);
		color: var(--text-secondary);
		font-family: var(--font-mono);
		font-size: 10.5px;
	}
	.rc-model:disabled {
		background: var(--bg-surface);
		color: var(--text-faint);
	}
</style>