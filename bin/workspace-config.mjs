import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';

export const WORKSPACE_CONFIG_PATH = join(homedir(), '.docwriter', 'config.json');

/**
 * Read the global config without letting a damaged file prevent startup.
 * The CLI and the settings API share this module so they use the same path
 * and the same precedence rules.
 *
 * @param {string} [configPath]
 * @returns {Record<string, unknown>}
 */
export function readWorkspaceConfig(configPath = WORKSPACE_CONFIG_PATH) {
	try {
		const parsed = JSON.parse(readFileSync(configPath, 'utf8'));
		if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
			return /** @type {Record<string, unknown>} */ (parsed);
		}
	} catch {
		// A missing, unreadable, or malformed config means no saved default.
	}
	return {};
}

/**
 * Return the saved default only when it is an absolute path.
 *
 * @param {string} [configPath]
 * @returns {string | null}
 */
export function getDefaultWorkspace(configPath = WORKSPACE_CONFIG_PATH) {
	const value = readWorkspaceConfig(configPath).defaultWorkspace;
	return typeof value === 'string' && isAbsolute(value) ? resolve(value) : null;
}

/**
 * Save or clear the default while preserving other global settings.
 *
 * @param {string | null} workspace
 * @param {string} [configPath]
 */
export function setDefaultWorkspace(workspace, configPath = WORKSPACE_CONFIG_PATH) {
	if (workspace !== null) {
		if (typeof workspace !== 'string' || !isAbsolute(workspace) || workspace.includes('\0')) {
			throw new TypeError('The default workspace must be an absolute path.');
		}
		workspace = resolve(workspace);
	}

	const config = readWorkspaceConfig(configPath);
	if (workspace === null) {
		delete config.defaultWorkspace;
	} else {
		config.defaultWorkspace = workspace;
	}

	mkdirSync(dirname(configPath), { recursive: true, mode: 0o700 });
	const tempPath = `${configPath}.tmp`;
	writeFileSync(tempPath, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
	renameSync(tempPath, configPath);
}

/**
 * Explicit launch options win over the saved default. The launch directory is
 * the final fallback.
 *
 * @param {string | null | undefined} rootArg
 * @param {string | undefined} envRoot
 * @param {string} [configPath]
 * @param {string} [cwd]
 * @returns {string}
 */
export function resolveWorkspaceRoot(rootArg, envRoot, configPath = WORKSPACE_CONFIG_PATH, cwd = process.cwd()) {
	return resolve(cwd, rootArg || envRoot || getDefaultWorkspace(configPath) || cwd);
}
