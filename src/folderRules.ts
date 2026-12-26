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

export interface FolderPathEdit {
	rule: FolderRule;
	path: string;
}

export function renameFolderRules(
	rules: FolderRule[], edits: Iterable<FolderPathEdit>, oldPath: string, newPath: string,
	onRename: (rule: FolderRule, path: string) => void
): boolean {
	const changed = new Map<FolderRule, string>();
	const rename = (target: FolderRule | FolderPathEdit) => {
		const rule = 'rule' in target ? target.rule : target;
		if (target.path === oldPath || target.path.startsWith(oldPath + '/')) {
			target.path = newPath + target.path.slice(oldPath.length);
		} else if (!changed.has(rule)) {
			return;
		}
		changed.set(rule, target.path);
	};
	for (const rule of rules) rename(rule);
	// The writer replays each edit after saving. Rebase those paths too, keeping
	// the latest typed value visible even if it points outside the moved folder.
	for (const edit of edits) rename(edit);
	changed.forEach((path, rule) => onRename(rule, path));
	return changed.size > 0;
}
