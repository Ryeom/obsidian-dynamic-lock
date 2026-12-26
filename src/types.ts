export type ViewMode = 'source' | 'preview';

export interface Rule {
	attribute: string;
	value: string;
	mode: ViewMode;
	keepReading?: boolean;
	locked?: boolean;
}

export interface FolderRule {
	path: string;
	mode: ViewMode;
	keepReading?: boolean;
	locked?: boolean;
}

export interface DynamicLockSettings {
	showStatusBar: boolean;
	showStatusReason: boolean;
	showTabIcon: boolean;
	showTabReason: boolean;
	rules: Rule[];
	folderRules: FolderRule[];
	defaultMode: 'keep' | ViewMode;
	globalMode: 'auto' | 'force-reading' | 'force-editing';
	timeLockEnabled: boolean;
	timeLockDays: number;
	timeLockMetric: 'ctime' | 'mtime';
}

export const DEFAULT_SETTINGS: DynamicLockSettings = {
	showStatusBar: true,
	showStatusReason: true,
	showTabIcon: true,
	showTabReason: true,
	rules: [],
	folderRules: [],
	defaultMode: 'keep',
	globalMode: 'auto',
	timeLockEnabled: false,
	timeLockDays: 30,
	timeLockMetric: 'ctime',
};
