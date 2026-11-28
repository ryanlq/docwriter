import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { requestSupervisedRestart } from '$lib/server/shutdown';
import { getServerInstanceId } from '$lib/server/runtime-state';

export const POST: RequestHandler = async () => {
	if (!requestSupervisedRestart()) {
		return json(
			{ error: 'restartUnavailable' },
			{ status: 503, headers: { 'Cache-Control': 'no-store' } }
		);
	}
	return json(
		{ ok: true, serverInstanceId: getServerInstanceId() },
		{ status: 202, headers: { 'Cache-Control': 'no-store' } }
	);
};
