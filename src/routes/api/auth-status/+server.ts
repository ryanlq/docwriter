import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getKeyStatus } from '$lib/server/api-keys';

/**
 * Real provider-auth status for the UI. `getKeyStatus()` checks the live
 * process env (shell / repo .env / ~/.docwriter/keys.env) and the login
 * files the providers actually use (Claude `~/.claude/.credentials.json`,
 * Codex `~/.codex/auth.json`). Secrets are never returned.
 *
 * The header used to imply Claude was ready even with no credential at all,
 * so a first message ran into a silent dead end. The client uses `usable`
 * to show a "Set up AI" state and to block sends with a way forward.
 */
export const GET: RequestHandler = async () => {
	return json({
		providers: getKeyStatus().map((p) => ({
			id: p.id,
			label: p.label,
			envVar: p.envVar,
			required: p.required,
			usable: p.usable,
			source: p.source,
			altAuthNote: p.altAuthNote ?? null
		}))
	});
};
