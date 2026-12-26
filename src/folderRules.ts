import { FolderRule } from './types';

export function matchFolderRule(filePath: string, rules: FolderRule[]): FolderRule | undefined {
	let match: FolderRule | undefined;
	let longest = 0;
	for (const rule of rules) {
		const prefix = rule.path.endsWith('/') ? rule.path : rule.path + '/';
		// Equal prefixes keep the first rule, regardless of trailing slash.
		if (prefix.length > longest && filePath.startsWith(prefix)) {
			match = rule;
			longest = prefix.length;
		}
	}
	return match;
}

export function renameFolderRules(
	rules: FolderRule[], oldPath: string, newPath: string, onRename?: (rule: FolderRule) => void
): boolean {
	let changed = false;
	for (const rule of rules) {
		if (rule.path === oldPath || rule.path.startsWith(oldPath + '/')) {
			rule.path = newPath + rule.path.slice(oldPath.length);
			onRename?.(rule);
			changed = true;
		}
	}
	return changed;
}
