import { MarkdownView, setTooltip } from 'obsidian';
import type { ResolvedRule } from './lockResolver';
import { describeRule } from './statusTooltip';

export function updateTabLock(view: MarkdownView, rule: ResolvedRule | null, showReason: boolean): void {
	const header = (view.leaf as unknown as { tabHeaderEl?: HTMLElement }).tabHeaderEl;
	if (!header) return;

	const icon = header.querySelector<HTMLElement>('.dynamic-lock-tab-reason');
	if (!rule?.locked) {
		icon?.remove();
		header.removeClass('dynamic-lock-locked');
		return;
	}

	header.addClass('dynamic-lock-locked');
	if (!showReason) {
		icon?.remove();
		return;
	}

	// Keep the file name and Obsidian's own tab tooltip intact.
	const title = header.querySelector<HTMLElement>('.workspace-tab-header-inner-title');
	if (!title) return;
	const target = icon ?? header.createSpan({ cls: 'dynamic-lock-tab-reason' });
	if (target.nextElementSibling !== title) title.before(target);
	const reason = describeRule(rule);
	if (target.getAttribute('aria-label') !== reason) {
		setTooltip(target, reason, { placement: 'bottom' });
	}
}
