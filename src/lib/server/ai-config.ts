/**
 * Server-side storage for AI connections and routes.
 *
 * `~/.docwriter/ai-config.json` holds connection metadata only — env var
 * names, base URLs, and the chosen routes/models. Secrets stay in
 * `~/.docwriter/keys.env` (or the real environment), so this file is safe to
 * inspect and never contains an API key.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { hasClaudeLogin, hasCodexLogin } from './api-keys';
import {
	EMPTY_AI_CONFIG,
	PROVIDER_TYPE_META,
	authKindsFor,
	defaultModelFor,
	envVarForConnection,
	findRoute,
	isProviderType,
	isRuntimeId,
	validRuntimesFor,
	type ActiveRoute,
	type AiConfig,
	type Connection,
	type RouteConfig
} from '$lib/shared/ai-config';

export const AI_CONFIG_PATH = join(homedir(), '.docwriter', 'ai-config.json');

export type ConnectionHealthSource = 'env' | 'login' | 'seat' | 'none';

export interface ConnectionHealth {
	usable: boolean;
	keyPresent: boolean;
	loginAvailable: boolean;
	source: ConnectionHealthSource;
}

export interface AiConfigEnvelope {
	config: AiConfig;
	/** `stored` when ai-config.json exists, `detected` when it was inferred
	 * from env vars and provider logins. */
	source: 'stored' | 'detected';
	health: Record<string, ConnectionHealth>;
}

function route(runtime: RouteConfig['runtime'], model: string): RouteConfig {
	return { runtime, model };
}

/** Build a starter config from whatever credentials this machine already has. */
export function detectAiConfig(): AiConfig {
	const now = Date.now();
	const connections: Connection[] = [];
	const anthKey = !!process.env.ANTHROPIC_API_KEY;
	const claudeLogin = hasClaudeLogin();
	const openaiKey = !!process.env.OPENAI_API_KEY;
	const codexKey = !!process.env.CODEX_API_KEY;
	const codexLogin = hasCodexLogin();
	const geminiKey = !!process.env.GEMINI_API_KEY;
	const cursorKey = !!process.env.CURSOR_API_KEY;

	if (anthKey || claudeLogin) {
		const authKind = anthKey ? 'apiKey' : 'login';
		const routes: RouteConfig[] = [
			route('claude-code', defaultModelFor('anthropic', 'claude-code'))
		];
		if (anthKey) routes.push(route('pi', defaultModelFor('anthropic', 'pi')));
		connections.push({
			id: 'anthropic',
			type: 'anthropic',
			label: PROVIDER_TYPE_META.anthropic.label,
			auth: {
				kind: authKind,
				envVar: envVarForConnection('anthropic', 'anthropic'),
				...(authKind === 'login' ? { account: 'Claude Code login' } : {})
			},
			routes,
			createdAt: now
		});
	}

	if (openaiKey || codexKey || codexLogin) {
		const authKind = openaiKey || codexKey ? 'apiKey' : 'login';
		const routes: RouteConfig[] = [route('codex', defaultModelFor('openai', 'codex'))];
		if (openaiKey) routes.push(route('pi', defaultModelFor('openai', 'pi')));
		connections.push({
			id: 'openai',
			type: 'openai',
			label: PROVIDER_TYPE_META.openai.label,
			auth: {
				kind: authKind,
				envVar: envVarForConnection('openai', 'openai'),
				...(authKind === 'login' ? { account: 'ChatGPT login' } : {})
			},
			routes,
			createdAt: now
		});
	}

	if (geminiKey) {
		connections.push({
			id: 'gemini',
			type: 'gemini',
			label: PROVIDER_TYPE_META.gemini.label,
			auth: { kind: 'apiKey', envVar: envVarForConnection('gemini', 'gemini') },
			routes: [route('pi', defaultModelFor('gemini', 'pi'))],
			createdAt: now
		});
	}

	if (cursorKey) {
		connections.push({
			id: 'cursor',
			type: 'cursor',
			label: PROVIDER_TYPE_META.cursor.label,
			auth: { kind: 'seat', envVar: envVarForConnection('cursor', 'cursor') },
			routes: [route('cursor', defaultModelFor('cursor', 'cursor'))],
			createdAt: now
		});
	}

	const preferred = ['claude-code', 'codex', 'pi', 'cursor'] as const;
	let active: ActiveRoute | null = null;
	for (const runtime of preferred) {
		for (const connection of connections) {
			if (connection.routes.some((r) => r.runtime === runtime)) {
				active = { connectionId: connection.id, runtime };
				break;
			}
		}
		if (active) break;
	}

	return { version: 1, connections, active };
}

function string(value: unknown, max = 200): string {
	return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function normalizeConnection(raw: unknown, seen: Set<string>): Connection | null {
	if (!raw || typeof raw !== 'object') return null;
	const source = raw as Record<string, unknown>;
	const id = string(source.id, 80);
	const type = source.type;
	if (!id || !/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(id) || !isProviderType(type)) return null;
	if (seen.has(id)) return null;
	seen.add(id);

	const authRaw = (source.auth ?? {}) as Record<string, unknown>;
	const kind = authRaw.kind;
	if (kind !== 'apiKey' && kind !== 'login' && kind !== 'seat') return null;
	if (!authKindsFor(type).includes(kind)) return null;

	const envVar = envVarForConnection(type, id);
	const baseURL = string(authRaw.baseURL, 500);
	if (type === 'compatible') {
		if (!baseURL) return null;
		try {
			const parsed = new URL(baseURL);
			if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
		} catch {
			return null;
		}
	}

	const rawRoutes = Array.isArray(source.routes) ? source.routes : [];
	const allowed = new Set(validRuntimesFor(type, kind));
	const routes: RouteConfig[] = [];
	for (const item of rawRoutes) {
		if (!item || typeof item !== 'object') continue;
		const r = item as Record<string, unknown>;
		if (!isRuntimeId(r.runtime) || !allowed.has(r.runtime)) continue;
		if (routes.some((existing) => existing.runtime === r.runtime)) continue;
		const model = string(r.model, 300);
		if (!model) continue;
		routes.push({ runtime: r.runtime, model });
	}
	if (routes.length === 0) return null;

	const label =
		string(source.label, 80) ||
		(type === 'compatible' ? 'OpenAI compatible' : PROVIDER_TYPE_META[type].label);

	return {
		id,
		type,
		label,
		auth: {
			kind,
			envVar,
			...(type === 'compatible' ? { baseURL: baseURL.replace(/\/+$/, '') } : {}),
			...(kind === 'login' ? { account: string(authRaw.account, 120) || undefined } : {})
		},
		routes,
		createdAt:
			typeof source.createdAt === 'number' && Number.isFinite(source.createdAt)
				? source.createdAt
				: Date.now()
	};
}

/** Validate a full config coming from the client. Throws with a user-facing
 * message instead of silently dropping a route. */
export function normalizeAiConfig(raw: unknown): AiConfig {
	if (!raw || typeof raw !== 'object') throw new Error('Invalid AI configuration');
	const source = raw as Record<string, unknown>;
	const rawConnections = Array.isArray(source.connections) ? source.connections : [];
	if (rawConnections.length > 24) throw new Error('Too many provider connections (max 24).');

	const seen = new Set<string>();
	const seenTypes = new Set<string>();
	const connections: Connection[] = [];
	for (const item of rawConnections) {
		const connection = normalizeConnection(item, seen);
		if (!connection) throw new Error('A provider connection is incomplete or has an unsupported route.');
		if (connection.type !== 'compatible' && seenTypes.has(connection.type)) {
			throw new Error(`Only one ${PROVIDER_TYPE_META[connection.type].label} connection is allowed.`);
		}
		seenTypes.add(connection.type);
		connections.push(connection);
	}

	let active: ActiveRoute | null = null;
	const rawActive = source.active as Record<string, unknown> | null | undefined;
	if (rawActive && typeof rawActive === 'object') {
		const connectionId = string(rawActive.connectionId, 80);
		const runtime = rawActive.runtime;
		if (isRuntimeId(runtime) && findRoute({ version: 1, connections, active: null }, connectionId, runtime)) {
			active = { connectionId, runtime };
		}
	}
	if (!active) {
		for (const connection of connections) {
			if (connection.routes.length > 0) {
				active = { connectionId: connection.id, runtime: connection.routes[0].runtime };
				break;
			}
		}
	}
	if (!active && connections.length > 0) {
		throw new Error('An AI configuration with connections needs at least one usable route.');
	}

	return { version: 1, connections, active };
}

function readStored(): AiConfig | null {
	if (!existsSync(AI_CONFIG_PATH)) return null;
	try {
		const parsed = JSON.parse(readFileSync(AI_CONFIG_PATH, 'utf8'));
		return normalizeAiConfig(parsed);
	} catch (err) {
		console.warn('[docwriter] could not read', AI_CONFIG_PATH, '-', (err as Error).message);
		return null;
	}
}

export function readAiConfig(): AiConfigEnvelope {
	const stored = readStored();
	const config = stored ?? detectAiConfig();
	return {
		config,
		source: stored ? 'stored' : 'detected',
		health: getConnectionHealth(config)
	};
}

export function writeAiConfig(raw: unknown): AiConfigEnvelope {
	const config = normalizeAiConfig(raw);
	mkdirSync(dirname(AI_CONFIG_PATH), { recursive: true, mode: 0o700 });
	const tmp = `${AI_CONFIG_PATH}.${process.pid}.tmp`;
	writeFileSync(tmp, JSON.stringify(config, null, 2) + '\n', { mode: 0o600 });
	renameSync(tmp, AI_CONFIG_PATH);
	return {
		config,
		source: 'stored',
		health: getConnectionHealth(config)
	};
}

export function getConnectionHealth(config: AiConfig): Record<string, ConnectionHealth> {
	const claudeLogin = hasClaudeLogin();
	const codexLogin = hasCodexLogin();
	const out: Record<string, ConnectionHealth> = {};
	for (const connection of config.connections) {
		const keyPresent = !!process.env[connection.auth.envVar];
		const loginAvailable =
			connection.type === 'anthropic'
				? claudeLogin
				: connection.type === 'openai'
					? codexLogin
					: false;
		let usable = false;
		let source: ConnectionHealthSource = 'none';
		if (connection.auth.kind === 'login') {
			usable = loginAvailable;
			if (usable) source = 'login';
		} else if (connection.type === 'compatible') {
			// Local endpoints often need no key. Treat a valid base URL as
			// configured; the actual request reports connectivity errors.
			usable = !!connection.auth.baseURL;
			if (usable) source = keyPresent ? 'env' : 'none';
		} else if (keyPresent) {
			usable = true;
			source = connection.type === 'cursor' ? 'seat' : 'env';
		}
		out[connection.id] = { usable, keyPresent, loginAvailable, source };
	}
	return out;
}

/** Resolve the connection a render request is allowed to use. */
export function resolveRequestRoute(
	connectionId: string | null | undefined,
	runtime: string | null | undefined
): { config: AiConfig; connection: Connection; route: RouteConfig; health: ConnectionHealth } | null {
	const { config, health } = readAiConfig();
	if (!connectionId || !isRuntimeId(runtime)) return null;
	const found = findRoute(config, connectionId, runtime);
	if (!found) return null;
	return {
		config,
		connection: found.connection,
		route: found.route,
		health: health[found.connection.id] ?? {
			usable: false,
			keyPresent: false,
			loginAvailable: false,
			source: 'none'
		}
	};
}

export function keyForConnection(connection: Connection): string | undefined {
	const value = process.env[connection.auth.envVar];
	return value && value.trim() ? value.trim() : undefined;
}

export { EMPTY_AI_CONFIG };