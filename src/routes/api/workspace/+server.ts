import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import {
	WorkspaceSettingsError,
	readWorkspaceSettings,
	saveWorkspaceDefault
} from '$lib/server/workspace-settings';

export const GET: RequestHandler = async () => {
	return json(readWorkspaceSettings());
};

export const PUT: RequestHandler = async ({ request }) => {
	let body: unknown;
	try {
		body = await request.json();
	} catch {
		return json({ error: 'invalidRequest' }, { status: 400 });
	}

	if (!body || typeof body !== 'object' || Array.isArray(body) || !('defaultWorkspace' in body)) {
		return json({ error: 'invalidRequest' }, { status: 400 });
	}

	try {
		return json(saveWorkspaceDefault(body.defaultWorkspace));
	} catch (err) {
		if (err instanceof WorkspaceSettingsError) {
			return json(
				{ error: err.code },
				{ status: err.code === 'saveFailed' ? 500 : err.code === 'notFound' ? 404 : 400 }
			);
		}
		console.error('[docwriter] failed to save the default workspace:', err);
		return json({ error: 'saveFailed' }, { status: 500 });
	}
};
