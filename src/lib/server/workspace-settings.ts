import { statSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import {
	WORKSPACE_CONFIG_PATH,
	getDefaultWorkspace,
	setDefaultWorkspace
} from '../../../bin/workspace-config.mjs';
import { getEffectiveRoot } from './document-files';

export type WorkspaceSettingsErrorCode =
	| 'invalidPath'
	| 'notFound'
	| 'notDirectory'
	| 'inaccessible'
	| 'saveFailed';

export class WorkspaceSettingsError extends Error {
	constructor(
		readonly code: WorkspaceSettingsErrorCode,
		message: string
	) {
		super(message);
		this.name = 'WorkspaceSettingsError';
	}
}

export interface WorkspaceSettings {
	currentWorkspace: string;
	defaultWorkspace: string | null;
}

export function readWorkspaceSettings(configPath = WORKSPACE_CONFIG_PATH): WorkspaceSettings {
	return {
		currentWorkspace: getEffectiveRoot(),
		defaultWorkspace: getDefaultWorkspace(configPath)
	};
}

/** Validate an existing folder before it becomes the next launch default. */
export function normalizeDefaultWorkspace(value: unknown): string | null {
	if (value === null) return null;
	if (typeof value !== 'string') {
		throw new WorkspaceSettingsError('invalidPath', 'The default workspace must be a path.');
	}

	const path = value.trim();
	if (!path || path.length > 4096 || path.includes('\0') || !isAbsolute(path)) {
		throw new WorkspaceSettingsError('invalidPath', 'Enter an absolute folder path.');
	}

	let isDirectory: boolean;
	try {
		isDirectory = statSync(path).isDirectory();
	} catch (err) {
		const code = (err as NodeJS.ErrnoException).code;
		if (code === 'ENOENT' || code === 'ENOTDIR') {
			throw new WorkspaceSettingsError('notFound', 'The folder does not exist.');
		}
		throw new WorkspaceSettingsError('inaccessible', 'The folder cannot be accessed.');
	}

	if (!isDirectory) {
		throw new WorkspaceSettingsError('notDirectory', 'The path is not a folder.');
	}
	return resolve(path);
}

export function saveWorkspaceDefault(
	value: unknown,
	configPath = WORKSPACE_CONFIG_PATH
): WorkspaceSettings {
	const workspace = normalizeDefaultWorkspace(value);
	try {
		setDefaultWorkspace(workspace, configPath);
	} catch (err) {
		throw new WorkspaceSettingsError('saveFailed', (err as Error).message);
	}
	return readWorkspaceSettings(configPath);
}
