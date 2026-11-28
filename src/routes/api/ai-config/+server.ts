import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { readAiConfig, writeAiConfig } from '$lib/server/ai-config';
import { st } from '$lib/server/i18n';

/** Connection metadata + live credential health. No secrets are returned. */
export const GET: RequestHandler = async () => {
	return json(readAiConfig());
};

/** Replace the whole connection/route configuration. */
export const POST: RequestHandler = async ({ request }) => {
	let body: unknown;
	try {
		body = await request.json();
	} catch {
		return json({ error: st('server.invalidJson') }, { status: 400 });
	}
	try {
		return json(writeAiConfig(body));
	} catch (err) {
		return json({ error: (err as Error).message }, { status: 400 });
	}
};