/**
 * Client state for AI connections and routes.
 *
 * The server owns the durable config (`~/.docwriter/ai-config.json`); this
 * store mirrors it, keeps the legacy runtime/model selection in sync for the
 * editor, and exposes route activation. Keys stay in `/api/keys`.
 */
import { derived, get, writable } from 'svelte/store';
import {
	EMPTY_AI_CONFIG,
	RUNTIME_PROVIDER,
	activeRoute,
	defaultRoute,
	findConnection,
	findRoute,
	type ActiveRoute,
	type AiConfig,
	type Connection,
	type RouteConfig,
	type RuntimeId
} from '$lib/shared/ai-config';
import { setProviderAndModel } from '$lib/stores';

export type ConnectionHealthSource = 'env' | 'login' | 'seat' | 'none';
export interface ConnectionHealth {
	usable: boolean;
	keyPresent: boolean;
	loginAvailable: boolean;
	source: ConnectionHealthSource;
}
export interface AiConfigEnvelope {
	config: AiConfig;
	source: 'stored' | 'detected';
	health: Record<string, ConnectionHealth>;
}

export const aiConfig = writable<AiConfig>(EMPTY_AI_CONFIG);
export const aiConfigHealth = writable<Record<string, ConnectionHealth>>({});
export const aiConfigSource = writable<'stored' | 'detected' | 'unknown'>('unknown');
export const aiConfigLoaded = writable(false);
export const aiConfigError = writable<string | null>(null);
export const activeConnectionId = writable<string | null>(null);
/** Set by the chip / first-run empty state to open the add-provider wizard.
 * `undefined` = no request; `null` = open at step 1; string = preselect type. */
export const providerWizardRequest = writable<string | null | undefined>(undefined);

export function requestAddProvider(type?: string | null) {
	providerWizardRequest.set(type ?? null);
}

export const activeRouteInfo = derived(aiConfig, ($config) => activeRoute($config));

export const activeConnectionHealth = derived(
	[aiConfig, aiConfigHealth, activeConnectionId],
	([$config, $health, $connectionId]) => {
		const connection = findConnection($config, $connectionId);
		if (!connection) return null;
		return $health[connection.id] ?? null;
	}
);

const MIGRATED_KEY = 'docwriter.aiConfigMigrated';
const LEGACY_PROVIDER_KEY = 'docwriter.selectedProvider';
const LEGACY_MODELS_KEY = 'docwriter.selectedModelsByProvider';

function legacyRuntime(): RuntimeId | null {
	if (typeof window === 'undefined') return null;
	const provider = window.localStorage.getItem(LEGACY_PROVIDER_KEY);
	if (provider === 'claude') return 'claude-code';
	if (provider === 'codex') return 'codex';
	if (provider === 'cursor') return 'cursor';
	if (provider === 'pi') return 'pi';
	return null;
}

function legacyModelFor(runtime: RuntimeId): string | null {
	if (typeof window === 'undefined') return null;
	const provider = RUNTIME_PROVIDER[runtime];
	try {
		const raw = JSON.parse(window.localStorage.getItem(LEGACY_MODELS_KEY) ?? '{}');
		const value = raw?.[provider];
		return typeof value === 'string' && value.trim() ? value.trim() : null;
	} catch {
		return null;
	}
}

/** Pick the closest detected route to the legacy single-provider choice. */
function pickMigratedRoute(config: AiConfig): { connection: Connection; route: RouteConfig } | null {
	const runtime = legacyRuntime();
	if (!runtime) return defaultRoute(config);

	const candidates = config.connections
		.map((connection) => ({
			connection,
			route: connection.routes.find((r) => r.runtime === runtime)
		}))
		.filter((entry): entry is { connection: Connection; route: RouteConfig } => !!entry.route);
	if (candidates.length === 0) return defaultRoute(config);

	const model = legacyModelFor(runtime);
	if (model && runtime === 'pi') {
		const prefix =
			model.startsWith('anthropic/')
				? 'anthropic'
				: model.startsWith('openai/')
					? 'openai'
					: model.startsWith('google/')
						? 'gemini'
						: null;
		const match = candidates.find((entry) => entry.connection.type === prefix);
		if (match) {
			match.route = { ...match.route, model };
			return match;
		}
	}
	if (model && runtime !== 'pi') {
		const match = candidates[0];
		return { connection: match.connection, route: { ...match.route, model } };
	}
	return candidates[0];
}

function syncSelection(config: AiConfig) {
	const current = activeRoute(config) ?? defaultRoute(config);
	if (!current) {
		activeConnectionId.set(null);
		return;
	}
	activeConnectionId.set(current.connection.id);
	setProviderAndModel(RUNTIME_PROVIDER[current.route.runtime], current.route.model);
}

/**
 * Load config once. A fresh server-detected config is reconciled with the
 * previous localStorage provider/model, then persisted once so the choice is
 * stable from then on.
 */
export async function loadAiConfig(force = false): Promise<AiConfigEnvelope | null> {
	if (typeof window === 'undefined') return null;
	if (!force && get(aiConfigLoaded)) {
		return { config: get(aiConfig), source: get(aiConfigSource) === 'detected' ? 'detected' : 'stored', health: get(aiConfigHealth) };
	}
	try {
		const res = await fetch('/api/ai-config');
		if (!res.ok) throw new Error(`AI settings failed to load (${res.status})`);
		const data = (await res.json()) as AiConfigEnvelope;
		let config = data.config;

		if (
			data.source === 'detected' &&
			window.localStorage.getItem(MIGRATED_KEY) !== '1' &&
			config.connections.length > 0
		) {
			const picked = pickMigratedRoute(config);
			if (picked) {
				config = {
					...config,
					active: { connectionId: picked.connection.id, runtime: picked.route.runtime },
					connections: config.connections.map((connection) =>
						connection.id === picked.connection.id
							? {
									...connection,
									routes: connection.routes.map((route) =>
										route.runtime === picked.route.runtime ? picked.route : route
									)
								}
							: connection
					)
				};
			}
			window.localStorage.setItem(MIGRATED_KEY, '1');
			try {
				const saved = await persist(config);
				config = saved.config;
				data.health = saved.health;
			} catch {
				// Keep the in-memory migration; a later edit persists it.
			}
		}

		applyEnvelope({ ...data, config });
		return { ...data, config };
	} catch (err) {
		aiConfigError.set((err as Error).message);
		return null;
	} finally {
		aiConfigLoaded.set(true);
	}
}

function applyEnvelope(data: AiConfigEnvelope) {
	aiConfig.set(data.config);
	aiConfigHealth.set(data.health ?? {});
	aiConfigSource.set(data.source);
	aiConfigError.set(null);
	syncSelection(data.config);
}

async function persist(config: AiConfig): Promise<AiConfigEnvelope> {
	const res = await fetch('/api/ai-config', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(config)
	});
	const data = await res.json();
	if (!res.ok) throw new Error(data.error ?? 'Could not save AI settings');
	return data as AiConfigEnvelope;
}

/** Save a whole config and apply the server's normalized copy. */
export async function saveAiConfig(next: AiConfig): Promise<AiConfigEnvelope> {
	try {
		const saved = await persist(next);
		applyEnvelope(saved);
		return saved;
	} catch (err) {
		aiConfigError.set((err as Error).message);
		throw err;
	}
}

/** Make a configured route the active one. */
export async function activateRoute(connectionId: string, runtime: RuntimeId): Promise<boolean> {
	const config = get(aiConfig);
	const found = findRoute(config, connectionId, runtime);
	if (!found) return false;
	const next: AiConfig = {
		...config,
		active: { connectionId, runtime } satisfies ActiveRoute
	};
	const route = found.route;
	aiConfig.set(next);
	activeConnectionId.set(connectionId);
	setProviderAndModel(RUNTIME_PROVIDER[runtime], route.model);
	try {
		await saveAiConfig(next);
	} catch {
		// Keep the optimistic selection; the chip surfaces the save error.
	}
	return true;
}

export function setActiveLocally(active: ActiveRoute | null) {
	aiConfig.update((config) => ({ ...config, active }));
	syncSelection(get(aiConfig));
}