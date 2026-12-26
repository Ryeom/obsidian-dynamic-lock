import type { Vault } from 'obsidian';
import type { DynamicLockSettings } from './types';

// A reload can evaluate a fresh bundle. Keep the last write on this vault
// until it settles so the next instance can wait before reading data.json.
const pendingWrites = Symbol.for('dynamic-lock.pending-settings-writes');
type VaultWithWrites = Vault & { [pendingWrites]?: Promise<boolean> };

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
	private closed = false;

	constructor(
		private settings: DynamicLockSettings,
		private write: (next: DynamicLockSettings) => Promise<void>,
	) {}

	static async waitForPreviousWrites(vault: VaultWithWrites): Promise<void> {
		await vault[pendingWrites];
	}

	close(vault: VaultWithWrites): void {
		if (this.closed) return;
		this.closed = true;
		const tail = this.tail;
		vault[pendingWrites] = tail;
		void tail.then(() => {
			if (vault[pendingWrites] === tail) delete vault[pendingWrites];
		});
	}

	save(edit?: SettingsEdit): Promise<boolean> {
		if (this.closed) return Promise.resolve(false);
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
