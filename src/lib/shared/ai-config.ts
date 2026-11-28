/**
 * AI connections and agent routes.
 *
 * A *connection* is a model provider account: an Anthropic key, an OpenAI
 * key, a Gemini key, an OpenAI-compatible endpoint, or a Cursor seat. A
 * *route* is an agent runtime that can use that connection: Claude Code,
 * Codex, Pi, or Cursor. One connection can fan out to several routes, and
 * every route carries its own model.
 *
 * Keeping these separate is what lets the UI say "one Anthropic key powers
 * Claude Code and Pi" instead of pretending each runtime owns a key.
 */
import type { ProviderId } from './providers';
import {
	CLAUDE_FALLBACK_MODELS,
	CODEX_FALLBACK_MODELS,
	CURSOR_FALLBACK_MODELS,
	OPENAI_FALLBACK_MODELS,
	PI_FALLBACK_MODELS
} from './fallback-models';

// ── Model providers ───────────────────────────────────────────────────

export const PROVIDER_TYPES = ['anthropic', 'openai', 'gemini', 'compatible', 'cursor'] as const;
export type ProviderType = (typeof PROVIDER_TYPES)[number];

export interface ProviderTypeMeta {
	id: ProviderType;
	label: string;
	short: string;
	description: string;
	/** Default env var; compatible endpoints derive a per-connection name. */
	defaultEnvVar: string | null;
}

export const PROVIDER_TYPE_META: Record<ProviderType, ProviderTypeMeta> = {
	anthropic: {
		id: 'anthropic',
		label: 'Anthropic',
		short: 'Anthropic',
		description: 'Claude models, billed per token or through a Claude Code login.',
		defaultEnvVar: 'ANTHROPIC_API_KEY'
	},
	openai: {
		id: 'openai',
		label: 'OpenAI',
		short: 'OpenAI',
		description: 'GPT models through an API key or a ChatGPT/Codex login.',
		defaultEnvVar: 'OPENAI_API_KEY'
	},
	gemini: {
		id: 'gemini',
		label: 'Google Gemini',
		short: 'Gemini',
		description: 'Gemini models, reachable through the Pi runtime.',
		defaultEnvVar: 'GEMINI_API_KEY'
	},
	compatible: {
		id: 'compatible',
		label: 'OpenAI compatible',
		short: 'Compatible',
		description: 'Ollama, vLLM, LM Studio, one-api, or any /v1/chat/completions endpoint.',
		defaultEnvVar: null
	},
	cursor: {
		id: 'cursor',
		label: 'Cursor subscription',
		short: 'Cursor',
		description: 'Cursor-hosted models on your Cursor seat. A closed route.',
		defaultEnvVar: 'CURSOR_API_KEY'
	}
};

export function isProviderType(value: unknown): value is ProviderType {
	return typeof value === 'string' && (PROVIDER_TYPES as readonly string[]).includes(value);
}

// ── Agent runtimes ────────────────────────────────────────────────────

export const RUNTIME_IDS = ['claude-code', 'codex', 'openai-agents', 'pi', 'cursor'] as const;
export type RuntimeId = (typeof RUNTIME_IDS)[number];

export const RUNTIME_LABELS: Record<RuntimeId, string> = {
	'claude-code': 'Claude Code',
	codex: 'Codex',
	'openai-agents': 'OpenAI Agents',
	pi: 'Pi',
	cursor: 'Cursor'
};

/** Runtime ids that the provider wizard offers. OpenAI Agents is kept for
 * configs created by older builds but is not part of the new flow. */
export const WIZARD_RUNTIME_IDS: RuntimeId[] = ['claude-code', 'codex', 'pi', 'cursor'];

/** The server-side adapter that executes a route. */
export const RUNTIME_PROVIDER: Record<RuntimeId, ProviderId> = {
	'claude-code': 'claude',
	codex: 'codex',
	'openai-agents': 'openai',
	pi: 'pi',
	cursor: 'cursor'
};

export function isRuntimeId(value: unknown): value is RuntimeId {
	return typeof value === 'string' && (RUNTIME_IDS as readonly string[]).includes(value);
}

// ── Auth ──────────────────────────────────────────────────────────────

export type AuthKind = 'apiKey' | 'login' | 'seat';

export interface ConnectionAuth {
	kind: AuthKind;
	/** Env var holding the secret. Login/seat may still use this. */
	envVar: string;
	/** OpenAI-compatible endpoints only. */
	baseURL?: string;
	/** Login account shown in the UI, if known. */
	account?: string;
}

export interface RouteConfig {
	runtime: RuntimeId;
	model: string;
}

export interface Connection {
	id: string;
	type: ProviderType;
	label: string;
	auth: ConnectionAuth;
	routes: RouteConfig[];
	createdAt: number;
}

export interface ActiveRoute {
	connectionId: string;
	runtime: RuntimeId;
}

export interface AiConfig {
	version: 1;
	connections: Connection[];
	active: ActiveRoute | null;
}

export const EMPTY_AI_CONFIG: AiConfig = { version: 1, connections: [], active: null };

/**
 * Which routes a credential can power.
 *
 * - An Anthropic key can drive Claude Code and Pi; a Claude Code login only
 *   drives Claude Code.
 * - An OpenAI key can drive Codex and Pi; a ChatGPT login only drives Codex.
 * - Gemini and compatible endpoints only have a Pi adapter.
 * - Cursor is self-contained.
 */
export const VALID_ROUTES: Record<ProviderType, Partial<Record<AuthKind, RuntimeId[]>>> = {
	anthropic: { apiKey: ['claude-code', 'pi'], login: ['claude-code'] },
	openai: { apiKey: ['codex', 'pi'], login: ['codex'] },
	gemini: { apiKey: ['pi'] },
	compatible: { apiKey: ['pi'] },
	cursor: { seat: ['cursor'], apiKey: ['cursor'] }
};

export function validRuntimesFor(type: ProviderType, auth: AuthKind): RuntimeId[] {
	return VALID_ROUTES[type][auth] ?? [];
}

export function authKindsFor(type: ProviderType): AuthKind[] {
	if (type === 'cursor') return ['seat'];
	if (type === 'gemini' || type === 'compatible') return ['apiKey'];
	return ['apiKey', 'login'];
}

/** Env var owned by a connection. Compatible endpoints get one each so two
 * endpoints can hold different keys at the same time. */
export function envVarForConnection(type: ProviderType, connectionId: string): string {
	if (type !== 'compatible') {
		return PROVIDER_TYPE_META[type].defaultEnvVar ?? '';
	}
	const slug = connectionId.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').toUpperCase();
	return `DOCWRITER_COMPAT_${slug || 'ENDPOINT'}_API_KEY`;
}

export function isCompatKeyEnvVar(value: string): boolean {
	return /^DOCWRITER_COMPAT_[A-Z0-9_]+_API_KEY$/.test(value);
}

/** Pi's provider namespace for a connection. Pi model ids are
 * `<piProvider>/<modelId>`. */
export function piProviderForConnection(connection: Connection): string {
	if (connection.type === 'anthropic') return 'anthropic';
	if (connection.type === 'openai') return 'openai';
	if (connection.type === 'gemini') return 'google';
	return `docwriter-${connection.id.replace(/[^a-zA-Z0-9]+/g, '-').toLowerCase()}`;
}

// ── Routes and display ────────────────────────────────────────────────

export function routeKey(connectionId: string, runtime: RuntimeId): string {
	return `${connectionId}:${runtime}`;
}

export function parseRouteKey(key: string): ActiveRoute | null {
	const at = key.indexOf(':');
	if (at <= 0) return null;
	const connectionId = key.slice(0, at);
	const runtime = key.slice(at + 1);
	return isRuntimeId(runtime) ? { connectionId, runtime } : null;
}

export function findConnection(config: AiConfig, id: string | null | undefined): Connection | null {
	if (!id) return null;
	return config.connections.find((c) => c.id === id) ?? null;
}

export function findRoute(
	config: AiConfig,
	connectionId: string | null | undefined,
	runtime: RuntimeId | null | undefined
): { connection: Connection; route: RouteConfig } | null {
	const connection = findConnection(config, connectionId);
	if (!connection || !runtime) return null;
	const route = connection.routes.find((r) => r.runtime === runtime);
	return route ? { connection, route } : null;
}

export function activeRoute(config: AiConfig): { connection: Connection; route: RouteConfig } | null {
	return findRoute(config, config.active?.connectionId, config.active?.runtime);
}

export function defaultRoute(config: AiConfig): { connection: Connection; route: RouteConfig } | null {
	const current = activeRoute(config);
	if (current) return current;
	const connection = config.connections.find((c) => c.routes.length > 0);
	if (!connection) return null;
	return { connection, route: connection.routes[0] };
}

/** Human label for a route. Pi needs its source provider to disambiguate. */
export function routeLabel(connection: Connection, runtime: RuntimeId): string {
	if (runtime === 'pi') {
		const source =
			connection.type === 'compatible'
				? connection.label
				: PROVIDER_TYPE_META[connection.type].short;
		return `Pi · ${source}`;
	}
	return RUNTIME_LABELS[runtime];
}

const MODEL_LABELS: Map<string, string> = new Map(
	[
		...CLAUDE_FALLBACK_MODELS,
		...OPENAI_FALLBACK_MODELS,
		...CODEX_FALLBACK_MODELS,
		...CURSOR_FALLBACK_MODELS,
		...PI_FALLBACK_MODELS
	].map((model) => [model.id, model.label])
);

export function shortModelLabel(model: string): string {
	if (!model) return 'Choose a model';
	const known = MODEL_LABELS.get(model);
	if (known) return known.replace(/\s*\((?:1M|200K) context\)$/i, '');
	const slash = model.lastIndexOf('/');
	const raw = slash >= 0 ? model.slice(slash + 1) : model;
	return raw.replace(/^claude-/, '').replace(/^gpt-/, 'GPT-');
}

// ── Model defaults and candidates ─────────────────────────────────────

export type RouteModelOption = { id: string; label: string; group?: string };

function piCandidatesFor(type: ProviderType): RouteModelOption[] {
	const prefix =
		type === 'anthropic' ? 'anthropic/' : type === 'openai' ? 'openai/' : type === 'gemini' ? 'google/' : '';
	const models = PI_FALLBACK_MODELS.filter((m) => !prefix || m.id.startsWith(prefix));
	return (models.length ? models : PI_FALLBACK_MODELS).map((m) => ({
		id: m.id,
		label: m.label,
		group: 'Pi'
	}));
}

export function modelCandidatesFor(type: ProviderType, runtime: RuntimeId): RouteModelOption[] {
	if (runtime === 'claude-code') {
		return CLAUDE_FALLBACK_MODELS.map((m) => ({ id: m.id, label: m.label, group: 'Claude Code' }));
	}
	if (runtime === 'codex') {
		return CODEX_FALLBACK_MODELS.map((m) => ({ id: m.id, label: m.label, group: 'Codex' }));
	}
	if (runtime === 'cursor') {
		return CURSOR_FALLBACK_MODELS.map((m) => ({ id: m.id, label: m.label, group: 'Cursor' }));
	}
	if (runtime === 'pi') {
		return piCandidatesFor(type);
	}
	return [];
}

export function defaultModelFor(type: ProviderType, runtime: RuntimeId): string {
	if (runtime === 'pi' && type === 'compatible') return '';
	const candidates = modelCandidatesFor(type, runtime);
	return candidates[0]?.id ?? '';
}

/** Display route context for a model id (used by the chip). */
export function modelContextFor(connection: Connection, runtime: RuntimeId): string {
	if (runtime === 'pi') return routeLabel(connection, runtime);
	return RUNTIME_LABELS[runtime];
}