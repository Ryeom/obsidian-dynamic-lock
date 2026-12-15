import { App, MarkdownView, Notice, setIcon, setTooltip, TFile } from 'obsidian';
import { DynamicLockSettings, ViewMode } from './types';
import { ResolvedRule, resolveViewRule } from './lockResolver';
import { updateTabLock } from './tabLock';
import { statusTooltip } from './statusTooltip';
import { createTranslator } from './i18n';

export interface ViewControllerDeps {
	app: App;
	getSettings: () => DynamicLockSettings;
	saveSettings: () => Promise<void>;
	statusBarItem: HTMLElement;
}

export class ViewController {
	private app: App;
	private getSettings: () => DynamicLockSettings;
	private saveSettings: () => Promise<void>;
	private statusBarItem: HTMLElement;
	private lastLocation = new WeakMap<MarkdownView, { file: TFile; folder: string }>();
	private lastModePerView = new WeakMap<MarkdownView, string>();
	private manualModeViews = new WeakSet<MarkdownView>();
	private lastRequiredMode = new WeakMap<MarkdownView, ViewMode | null>();
	private removeGuards = new Map<MarkdownView, () => void>();
	private updates = new Map<MarkdownView, {
		requested: boolean;
		applyDefault: boolean;
		promise: Promise<void>;
	}>();
	private disposed = false;
	private lastTooltip = '';

	constructor(deps: ViewControllerDeps) {
		this.app = deps.app;
		this.getSettings = deps.getSettings;
		this.saveSettings = deps.saveSettings;
		this.statusBarItem = deps.statusBarItem;
	}

	async refreshViews(file?: TFile, applyDefault = false): Promise<void> {
		if (this.disposed) return;
		const markdownViews = this.app.workspace.getLeavesOfType('markdown')
			.map(leaf => leaf.view)
			.filter((view): view is MarkdownView => view instanceof MarkdownView);
		const views = markdownViews.filter(view => view.file);
		this.releaseClosedViews(new Set(views));
		if (!file && !this.app.workspace.getActiveViewOfType(MarkdownView)?.file) {
			this.updateTooltip();
		}
		for (const view of views) this.installModeGuard(view);
		const updates = views
			.filter(view => !file || view.file?.path === file.path)
			.map(view => this.queueUpdate(view, applyDefault));
		await Promise.all(updates);
	}

	private releaseClosedViews(openViews: Set<MarkdownView>): void {
		for (const [view, removeGuard] of this.removeGuards) {
			if (openViews.has(view)) continue;
			removeGuard();
			this.removeGuards.delete(view);
			this.lastLocation.delete(view);
			updateTabLock(view, null, false);
		}
	}

	private installModeGuard(view: MarkdownView): void {
		if (this.removeGuards.has(view)) return;
		// eslint-disable-next-line @typescript-eslint/unbound-method -- Call with the view and restore the exact original method.
		const original = view.setState;
		let active = true;
		const guard: MarkdownView['setState'] = (state: unknown, result) => {
			const file = view.file;
			if (!active || !file || !state || typeof state !== 'object' || !('mode' in state) || state.mode !== 'source') {
				return original.call(view, state, result);
			}
			// An open request can include a mode for a different note in the same tab.
			if ('file' in state && typeof state.file === 'string' && state.file !== file.path) {
				return original.call(view, state, result);
			}
			const rule = resolveViewRule(this.app, file, this.getSettings());
			if (rule?.locked) {
				const t = createTranslator();
				const reason = rule.reason;
				const message = reason?.type === 'property'
					? t('notice.readOnly.property', { attribute: reason.attribute, value: reason.value })
					: reason?.type === 'folder'
						? t('notice.readOnly.folder', { path: reason.path })
						: t('notice.readOnly');
				new Notice(message);
				return Promise.resolve();
			}
			return original.call(view, state, result);
		};
		view.setState = guard;
		this.removeGuards.set(view, () => {
			active = false;
			if (view.setState === guard) view.setState = original;
		});
	}

	private queueUpdate(view: MarkdownView, applyDefault: boolean): Promise<void> {
		const pending = this.updates.get(view);
		if (pending) {
			pending.requested = true;
			pending.applyDefault ||= applyDefault;
			return pending.promise;
		}

		// Mode changes can emit more layout events; coalesce them per view.
		const update = { requested: true, applyDefault, promise: Promise.resolve() };
		this.updates.set(view, update);
		update.promise = Promise.resolve().then(async () => {
			try {
				while (update.requested && this.removeGuards.has(view)) {
					const resetDefault = update.applyDefault;
					update.requested = false;
					update.applyDefault = false;
					await this.processView(view, resetDefault);
				}
			} finally {
				this.updates.delete(view);
			}
		}).catch((error: unknown) => {
			console.error('[DynamicLock] Failed to update view mode', error);
		});
		return update.promise;
	}

	private async processView(view: MarkdownView, applyDefault: boolean): Promise<void> {
		const file = view.file;
		if (!file) return;
		const settings = this.getSettings();
		const rule = resolveViewRule(this.app, file, settings);
		const requiredMode = rule?.mode ?? null;
		const locked = rule?.locked === true;
		const previous = this.lastLocation.get(view);
		const folder = file.path.slice(0, file.path.lastIndexOf('/') + 1);
		const isNavigation = previous?.file !== file || previous.folder !== folder;
		const ruleChanged = this.lastRequiredMode.get(view) !== requiredMode;
		if (isNavigation || applyDefault || locked) {
			this.manualModeViews.delete(view);
		} else if (this.lastModePerView.has(view) && this.lastModePerView.get(view) !== view.getMode()) {
			this.manualModeViews.add(view);
		}
		this.lastLocation.set(view, { file, folder });
		this.lastRequiredMode.set(view, requiredMode);

		const shouldApply = locked || isNavigation || applyDefault || (ruleChanged && !this.manualModeViews.has(view));
		const mode = shouldApply ? requiredMode ?? (settings.defaultMode !== 'keep' ? settings.defaultMode : null) : null;
		if (mode && view.getMode() !== mode) {
			await view.setState({ ...view.getState(), mode }, { history: false });
		}
		if (this.removeGuards.has(view) && view.file === file) {
			this.lastModePerView.set(view, view.getMode());
			updateTabLock(view, rule, settings.showTabReason);
			if (this.app.workspace.getActiveViewOfType(MarkdownView) === view) {
				this.updateTooltip(this.manualModeViews.has(view) ? null : rule);
			}
		}
	}

	refreshInBackground(file?: TFile): void {
		void this.refreshViews(file);
	}

	dispose(): void {
		this.disposed = true;
		this.releaseClosedViews(new Set());
	}

	async setGlobalMode(mode: DynamicLockSettings['globalMode']): Promise<void> {
		const settings = this.getSettings();
		const previousMode = settings.globalMode;
		settings.globalMode = mode;
		await this.saveSettings();

		console.debug('[DynamicLock] Global mode changed:', {
			from: previousMode,
			to: mode
		});

		new Notice(createTranslator()(`notice.${mode}`));
	}

	private updateTooltip(rule?: ResolvedRule | null): void {
		if (!this.statusBarItem) return;
		const tooltip = statusTooltip(this.getSettings(), rule);
		if (tooltip === this.lastTooltip) return;
		this.lastTooltip = tooltip;
		setTooltip(this.statusBarItem, tooltip, { placement: 'top' });
	}

	updateStatusBar(): void {
		if (!this.statusBarItem) return;

		this.statusBarItem.empty();
		this.statusBarItem.removeClass('mod-error', 'mod-success');

		const settings = this.getSettings();
		let iconName = 'sparkles';
		const t = createTranslator();
		this.updateTooltip();
		let text = t('status.auto');

		switch (settings.globalMode) {
			case 'auto':
				iconName = 'sparkles';
				text = t('status.auto');
				break;
			case 'force-reading':
				iconName = 'lock';
				text = t('status.force-reading');
				this.statusBarItem.addClass('mod-error');
				break;
			case 'force-editing':
				iconName = 'lock-open';
				text = t('status.force-editing');
				this.statusBarItem.addClass('mod-success');
				break;
		}

		const iconSpan = this.statusBarItem.createSpan({ cls: 'status-bar-item-icon dynamic-lock-status-icon' });
		setIcon(iconSpan, iconName);

		const textSpan = this.statusBarItem.createSpan({ cls: 'status-bar-item-segment' });
		textSpan.setText(` ${text}`);
	}
}
