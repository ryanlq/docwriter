import { createHash } from 'node:crypto';
import type { RequestHandler } from './$types';
import { styleProfileSummary } from '$lib/server/style-analysis/profile-store';

/** The pill polls this endpoint; a conditional request keeps an unchanged
 *  profile down to a 304 with no body. */
export const GET: RequestHandler = async ({ request }) => {
	const body = JSON.stringify(styleProfileSummary());
	const etag = `"${createHash('sha1').update(body).digest('base64url')}"`;
	const headers = {
		etag,
		// no-cache = store, but revalidate every time — exactly the poll shape
		// we want (ETag makes the revalidation cheap).
		'cache-control': 'no-cache'
	};
	if (request.headers.get('if-none-match') === etag) {
		return new Response(null, { status: 304, headers });
	}
	return new Response(body, {
		headers: { ...headers, 'content-type': 'application/json; charset=utf-8' }
	});
};
