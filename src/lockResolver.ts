import { App, TFile } from 'obsidian';
import { DynamicLockSettings, ViewMode } from './types';
import { matchFolderRule } from './folderRules';

type RuleReason =
	| { type: 'property'; attribute: string; value: string }
	| { type: 'folder'; path: string }
	| { type: 'age'; metric: DynamicLockSettings['timeLockMetric']; days: number }
	| { type: 'global' };

export interface ResolvedRule {
	mode: ViewMode;
	locked: boolean;
	reason: RuleReason;
}

/**
 * Determines the required view mode for a file based on the priority system:
 * 1. Global Force Reading
 * 2. Frontmatter Rules
 * 3. Folder Rules (longest prefix match)
 * 4. Time-based Lock
 * 5. Global Force Editing
 * 6. No match → returns null
 */
export function resolveViewRule(
	app: App,
	file: TFile,
	settings: DynamicLockSettings
): ResolvedRule | null {
	const { globalMode, rules, folderRules } = settings;

	const frontmatter = app.metadataCache.getFileCache(file)?.frontmatter;
	const property = frontmatter && rules.find(({ attribute, value }) =>
		Object.prototype.hasOwnProperty.call(frontmatter, attribute) &&
		String(frontmatter[attribute]) === value
	);
	const match = property ?? matchFolderRule(file.path, folderRules);

	// Global Reading changes the opening mode, but only the winning rule can block editing.
	if (match) {
		const locked = match.mode === 'preview' && (match.locked ?? match.keepReading) === true;
		const mode = globalMode === 'force-reading' ? 'preview' : match.mode;
		if (!locked && globalMode === 'force-reading') return { mode, locked, reason: { type: 'global' } };
		const reason: RuleReason = 'attribute' in match
			? { type: 'property', attribute: match.attribute, value: match.value }
			: { type: 'folder', path: match.path };
		return { mode, locked, reason };
	}

	if (globalMode === 'force-reading') return { mode: 'preview', locked: false, reason: { type: 'global' } };

	// 4. Time-based Lock
	if (settings.timeLockEnabled) {
		const stat = (file as unknown as { stat: { ctime: number; mtime: number } }).stat;
		if (stat) {
			const now = Date.now();
			const targetTime = settings.timeLockMetric === 'mtime' ? stat.mtime : stat.ctime;
			const ageDays = (now - targetTime) / (1000 * 60 * 60 * 24);

			if (ageDays > settings.timeLockDays) {
				console.debug('[DynamicLock] Rule matched: Time-based lock', {
					file: file.path,
					ageDays: Math.floor(ageDays),
					threshold: settings.timeLockDays,
					metric: settings.timeLockMetric
				});
				return {
					mode: 'preview', locked: false,
					reason: { type: 'age', metric: settings.timeLockMetric, days: settings.timeLockDays },
				};
			}
		}
	}

	// 5. Force Editing
	if (globalMode === 'force-editing') {
		console.debug('[DynamicLock] Rule matched: Global force-editing');
		return { mode: 'source', locked: false, reason: { type: 'global' } };
	}

	// 6. No match
	console.debug('[DynamicLock] No rule matched, returning null', {
		file: file.path
	});
	return null;
}
