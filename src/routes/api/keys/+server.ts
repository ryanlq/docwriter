import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getKeyStatus, setGlobalKey, PROVIDER_KEYS } from '$lib/server/api-keys';
import { readAiConfig } from '$lib/server/ai-config';
import { isCompatKeyEnvVar } from '$lib/shared/ai-config';
import { st } from '$lib/server/i18n';

function compatKeyRows() {
	const fixed = new Set(PROVIDER_KEYS.map((p) => p.envVar));
	const { config } = readAiConfig();
	return config.connections
		.filter((c) => !fixed.has(c.auth.envVar))
		.map((c) => {
			const present = !!process.env[c.auth.envVar];
			return {
				id: c.id,
				label: `${c.label} key`,
				envVar: c.auth.envVar,
				required: false,
				present,
				usable: present,
				source: present ? ('env' as const) : null,
				altAuthNote:
					c.type === 'compatible'
						? 'Optional for local endpoints; required if your gateway checks it.'
						: undefined
			};
		});
}

/** Report per-provider key status (never returns the secret values). */
export const GET: RequestHandler = async () => {
	return json({ providers: [...getKeyStatus(), ...compatKeyRows()] });
};

/**
 * Set (or clear) a provider API key. Body: { envVar, value }.
 * Writes to `~/.docwriter/keys.env` and applies to the live process.
 */
export const POST: RequestHandler = async ({ request }) => {
	let body: { envVar?: string; value?: string };
	try {
		body = await request.json();
	} catch {
		return json({ error: st('server.invalidJson') }, { status: 400 });
	}

	const { envVar, value } = body;
	if (!envVar || typeof envVar !== 'string') {
		return json({ error: st('server.keys.envVarRequired') }, { status: 400 });
	}
	// Only allow setting keys we actually manage: the fixed provider vars and
	// per-connection compatible-endpoint vars.
	if (!PROVIDER_KEYS.some((p) => p.envVar === envVar) && !isCompatKeyEnvVar(envVar)) {
		return json({ error: st('server.keys.unknown', { name: envVar }) }, { status: 400 });
	}

	try {
		const trimmed = typeof value === 'string' ? value.trim() : '';
		if (trimmed.length > 10_000) {
			return json({ error: st('server.keys.tooLong') }, { status: 400 });
		}
		setGlobalKey(envVar, trimmed);
	} catch (err) {
		return json({ error: (err as Error).message }, { status: 400 });
	}

	return json({ providers: [...getKeyStatus(), ...compatKeyRows()] });
};