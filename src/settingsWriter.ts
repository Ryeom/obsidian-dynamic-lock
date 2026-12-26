import type { DynamicLockSettings } from './types';

export function copySettings(settings: DynamicLockSettings): DynamicLockSettings {
	return {
		...settings,
		rules: settings.rules.map(rule => ({ ...rule })),
		folderRules: settings.folderRules.map(rule => ({ ...rule })),
	};
}

// Each edit is applied to a private copy first, then to the live objects on success.
// Keep edits synchronous and free of side effects outside the supplied settings.
export type SettingsEdit = (settings: DynamicLockSettings) => void;

export class SettingsWriter {
	private tail = Promise.resolve(true);

	constructor(
		private settings: DynamicLockSettings,
		private write: (next: DynamicLockSettings) => Promise<void>,
	) {}

	save(edit?: SettingsEdit): Promise<boolean> {
		this.tail = this.tail.then(async () => {
			// Build from the last successful edit, never from another pending write.
			const next = copySettings(this.settings);
			edit?.(next);
			await this.write(next);
			// Preserve the object references held by open settings controls.
			edit?.(this.settings);
			return true;
		}).catch((error: unknown) => {
			console.error('[DynamicLock] Failed to save settings', error);
			return false;
		});
		return this.tail;
	}
}
