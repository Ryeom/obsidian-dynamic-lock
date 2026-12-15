import { createTranslator } from './i18n';
import type { ResolvedRule } from './lockResolver';
import type { DynamicLockSettings } from './types';

export function describeRule(rule: ResolvedRule): string {
	const t = createTranslator();
	const { reason, locked } = rule;
	const mode = t(rule.mode === 'preview' ? 'mode.reading' : 'mode.editing');
	switch (reason.type) {
		case 'property':
			return t(locked ? 'tooltip.lockedProperty' : 'tooltip.property', {
				attribute: reason.attribute, value: reason.value, mode,
			});
		case 'folder':
			return t(locked ? 'tooltip.lockedFolder' : 'tooltip.folder', { path: reason.path, mode });
		case 'age':
			return t(reason.days === 1 ? 'tooltip.ageOne' : 'tooltip.age', {
				metric: t(reason.metric === 'mtime' ? 'tooltip.modified' : 'tooltip.created'),
				days: String(reason.days),
			});
		case 'global':
			return '';
	}
}

export function statusTooltip(settings: DynamicLockSettings, rule?: ResolvedRule | null): string {
	const hint = createTranslator()(`tooltip.${settings.globalMode}`);
	const reason = settings.showStatusReason && rule ? describeRule(rule) : '';
	return reason ? `${reason}\n\n${hint}` : hint;
}
