import { MarkdownView, setIcon, setTooltip } from 'obsidian';
import type { ResolvedRule } from './lockResolver';
import { describeRule } from './statusTooltip';
import type { DynamicLockSettings } from './types';

export function updateTabLock(view: MarkdownView, rule: ResolvedRule | null, settings: DynamicLockSettings): void {
	const header = (view.leaf as unknown as { tabHeaderEl?: HTMLElement }).tabHeaderEl;
	if (!header) return;

	let icon = header.querySelector<HTMLElement>('.dynamic-lock-tab-reason');
	if (!rule?.locked || !settings.showTabIcon) {
		icon?.remove();
		header.removeClass('dynamic-lock-locked');
		return;
	}

	header.addClass('dynamic-lock-locked');
	// Replace the tooltip target to remove Obsidian's hover listeners.
	if (!settings.showTabReason && icon?.getAttribute('aria-label')) {
		icon.remove();
		icon = null;
	}

	// Keep the file name and Obsidian's own tab tooltip intact.
	const title = header.querySelector<HTMLElement>('.workspace-tab-header-inner-title');
	if (!title) return;
	const target = icon ?? header.createSpan({ cls: 'dynamic-lock-tab-reason' });
	if (target.nextElementSibling !== title) title.before(target);
	if (!icon) setIcon(target, 'pencil-off');
	if (!settings.showTabReason) return;
	const reason = describeRule(rule);
	if (target.getAttribute('aria-label') !== reason) {
		setTooltip(target, reason, { placement: 'bottom' });
	}
}
