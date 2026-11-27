/**
 * /api/preview?path=... — serves a file from the workspace for the
 * preview window. Used by:
 *   - The preview SvelteKit route (PDFs, HTML, images)
 *   - The bundled PDF.js viewer's `?file=` parameter
 *
 * Path safety: the requested path is resolved to an absolute path and
 * verified to live under DOCWRITER_ROOT. Anything else returns 403.
 * Symlinks-out-of-root are blocked by the realpath check.
 *
 * No caching headers — the preview window cache-busts via a `?v=` query
 * param, but this endpoint always serves the freshest bytes on disk.
 */
import { error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { existsSync, readFileSync, realpathSync, statSync } from 'fs';
import { extname, isAbsolute, relative, resolve, sep } from 'path';
import { WORKSPACE_ROOT } from '$lib/server/document-files';

const MIME_BY_EXT: Record<string, string> = {
	'.pdf': 'application/pdf',
	'.html': 'text/html; charset=utf-8',
	'.htm': 'text/html; charset=utf-8',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.gif': 'image/gif',
	'.webp': 'image/webp',
	'.txt': 'text/plain; charset=utf-8',
	'.md': 'text/plain; charset=utf-8'
};

function resolveSafe(requested: string): string | null {
	const abs = isAbsolute(requested) ? requested : resolve(WORKSPACE_ROOT, requested);
	// Resolve through symlinks so we can't be tricked into escaping
	// DOCWRITER_ROOT via a symlink under a workspace dir.
	let real: string;
	try {
		real = realpathSync(abs);
	} catch {
		return null;
	}
	const rootReal = (() => {
		try {
			return realpathSync(WORKSPACE_ROOT);
		} catch {
			return WORKSPACE_ROOT;
		}
	})();
	// `startsWith(rootReal + '/')` never matches on Windows (paths use `\`),
	// so every legitimate preview 403'd there. Compare via relative(): it
	// handles both separators, and returns an absolute path (or `..`) for
	// anything outside the root — including a different drive.
	if (real !== rootReal) {
		const rel = relative(rootReal, real);
		if (isAbsolute(rel) || rel.startsWith('..') || rel.split(sep).includes('..')) return null;
	}
	return real;
}

export const GET: RequestHandler = async ({ url }) => {
	const requested = url.searchParams.get('path');
	if (!requested) throw error(400, 'path query parameter is required');
	const real = resolveSafe(requested);
	if (!real) throw error(403, 'path is outside the workspace or does not exist');
	if (!existsSync(real)) throw error(404, 'file not found');
	const stat = statSync(real);
	if (!stat.isFile()) throw error(400, 'path is not a file');
	const ext = extname(real).toLowerCase();
	const contentType = MIME_BY_EXT[ext] ?? 'application/octet-stream';
	const body = readFileSync(real);
	const headers: Record<string, string> = {
		'Content-Type': contentType,
		'Content-Length': String(body.byteLength),
		'Cache-Control': 'no-store',
		// Allow the PDF.js viewer (loaded from /pdfjs/web/viewer.html
		// in the same origin) to fetch this file.
		'X-Content-Type-Options': 'nosniff'
	};
	// HTML/SVG previews are user-generated active content. The preview iframe
	// already drops same-origin, but the Raw button navigates directly to
	// this URL — a CSP sandbox keeps scripts in an opaque origin there too,
	// so generated markup can never reach the app's DOM or /api endpoints.
	if (ext === '.html' || ext === '.htm' || ext === '.svg') {
		headers['Content-Security-Policy'] = 'sandbox allow-scripts allow-popups allow-forms allow-modals';
	}
	return new Response(body, { headers });
};
