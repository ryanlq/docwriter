/** Client-safe file-kind helpers. */

export function extensionOf(path: string): string | null {
	const base = path.split('/').pop() || '';
	const idx = base.lastIndexOf('.');
	if (idx <= 0) return null;
	return base.slice(idx + 1).toLowerCase();
}

export function isPdfPath(path: string): boolean {
	return extensionOf(path) === 'pdf';
}

/** Binary formats the text editor cannot open. PDFs are deliberately absent:
 * they open in the dedicated viewer. Keep in sync with the server denylist
 * in `$lib/server/document-files.ts`. */
const BINARY_EXTENSIONS = new Set([
	'png', 'jpg', 'jpeg', 'gif', 'webp', 'ico', 'bmp', 'tif', 'tiff', 'heic',
	'mp3', 'wav', 'ogg', 'mp4', 'mov', 'avi', 'mkv',
	'zip', 'gz', 'tgz', 'bz2', 'xz', 'tar', '7z', 'rar',
	'docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp',
	'woff', 'woff2', 'ttf', 'otf', 'eot', 'bin', 'exe', 'dll', 'dylib', 'so', 'wasm',
	'sqlite', 'db', 'pyc', 'class', 'jar', 'dmg', 'iso'
]);

export function isBinaryPath(path: string): boolean {
	const ext = extensionOf(path);
	return ext !== null && BINARY_EXTENSIONS.has(ext);
}
