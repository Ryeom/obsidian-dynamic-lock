import { App, Component, DropdownComponent, PluginSettingTab, Setting } from 'obsidian';
import type { FolderRule } from './types';
import type DynamicLockPlugin from './main';
import { createTranslator } from './i18n';
import { createSettingGroup } from './settingGroup';
import { renderRuleLists } from './ruleSettings';

export class DynamicLockSettingTab extends PluginSettingTab {
	private controls = new Component();
	private syncOpeningMode?: () => void;
	private folderInputs = new Map<FolderRule, HTMLInputElement>();
	private revision = 0;

	constructor(app: App, private plugin: DynamicLockPlugin) {
		super(app, plugin);
	}

	hide(): void {
		this.syncOpeningMode = undefined;
		this.folderInputs.clear();
		this.revision++;
		this.controls.unload();
	}

	display(): void {
		this.hide();
		this.controls.load();
		const { containerEl } = this;
		const scrollTop = containerEl.scrollTop;
		const t = createTranslator();
		containerEl.empty();

		new Setting(containerEl)
			.setName(t('rules.heading'))
			.setDesc(t('rules.priority'))
			.setHeading()
			.setClass('dynamic-lock-rules-title');
		renderRuleLists(containerEl, this.plugin, () => this.refreshIfVisible(), this.folderInputs);
		this.renderAgeRule();
		this.renderAdvanced();
		this.renderDisplay();

		containerEl.scrollTop = scrollTop;
	}

	refreshIfVisible(): void {
		if (this.syncOpeningMode) this.display();
	}

	// A rollback or a rule-list redraw can replace controls while another edit is queued.
	get renderRevision(): number {
		return this.revision;
	}

	refreshFolderPath(rule: FolderRule, path: string): void {
		const input = this.folderInputs.get(rule);
		if (input) input.value = path;
	}

	private renderAgeRule(): void {
		const t = createTranslator();
		const { settings } = this.plugin;
		const ageOptions = createSettingGroup(this.containerEl, t('timeLock.enabled.name'));
		new Setting(ageOptions)
			.setName(t('timeLock.enabled.name'))
			.setDesc(t('timeLock.enabled.description'))
			.addToggle(toggle => toggle
				.setValue(settings.timeLockEnabled)
				.onChange(async enabled => {
					if (await this.plugin.saveSettings(next => { next.timeLockEnabled = enabled; })) {
						this.refreshIfVisible();
					}
				}));

		if (!settings.timeLockEnabled) return;
		new Setting(ageOptions)
			.setName(t('timeLock.metric.name'))
			.addDropdown(dropdown => dropdown
				.addOption('ctime', t('timeLock.metric.created'))
				.addOption('mtime', t('timeLock.metric.modified'))
				.setValue(settings.timeLockMetric)
				.onChange(async value => {
					if (value !== 'ctime' && value !== 'mtime') return;
					await this.plugin.saveSettings(next => { next.timeLockMetric = value; });
				}));

		new Setting(ageOptions)
			.setName(t('timeLock.days.name'))
			.setDesc(t('timeLock.days.description'))
			.addText(text => {
				const input = text.inputEl;
				input.inputMode = 'numeric';
				text.setValue(String(settings.timeLockDays));
				// Validate the complete entry on commit, not each keystroke.
				this.controls.registerDomEvent(input, 'change', async () => {
					const days = Number(input.value);
					if (/^[0-9]+$/.test(input.value) && Number.isSafeInteger(days) && days > 0) {
						await this.plugin.saveSettings(next => { next.timeLockDays = days; });
					}
					text.setValue(String(settings.timeLockDays));
				});
			});
	}

	private renderAdvanced(): void {
		const t = createTranslator();
		const { settings } = this.plugin;
		new Setting(this.containerEl).setName(t('advanced.heading')).setHeading();
		let modeSelect: DropdownComponent;
		let defaultSelect: DropdownComponent;
		const modeOptions = createSettingGroup(this.containerEl, t('globalMode.name'));
		const global = new Setting(modeOptions)
			.setName(t('globalMode.name'))
			.addDropdown(dropdown => {
				modeSelect = dropdown;
				dropdown
					.addOption('auto', t('status.auto'))
					.addOption('force-reading', t('status.force-reading'))
					.addOption('force-editing', t('status.force-editing'))
					.onChange(async mode => {
						if (mode !== 'auto' && mode !== 'force-reading' && mode !== 'force-editing') return;
						await this.plugin.setGlobalMode(mode, false);
					});
			});
		const fallback = new Setting(modeOptions)
			.setName(t('defaultMode.name'))
			.addDropdown(dropdown => {
				defaultSelect = dropdown;
				dropdown
					.addOption('keep', t('mode.keep'))
					.addOption('preview', t('mode.reading'))
					.addOption('source', t('mode.editing'))
					.onChange(async mode => {
						if (this.plugin.pendingGlobalMode || settings.globalMode !== 'auto'
							|| (mode !== 'keep' && mode !== 'source' && mode !== 'preview')) {
							dropdown.setValue(settings.defaultMode);
							return;
						}
						await this.plugin.saveSettings(next => { next.defaultMode = mode; });
					});
			});

		this.syncOpeningMode = () => {
			const pending = this.plugin.pendingGlobalMode;
			const mode = pending ?? settings.globalMode;
			modeSelect.setValue(mode);
			global.setDesc(t(`globalMode.${mode}`));
			defaultSelect.setValue(settings.defaultMode);
			fallback.setDisabled(pending !== undefined || mode !== 'auto')
				.setDesc(t(mode === 'auto' ? 'defaultMode.description' : 'defaultMode.inactive'));
		};
		this.syncOpeningMode();
	}

	refreshOpeningMode(): void {
		this.syncOpeningMode?.();
	}

	private renderDisplay(): void {
		const t = createTranslator();
		new Setting(this.containerEl).setName(t('reasons.heading')).setHeading();
		for (const [visibility, reason] of [
			['showStatusBar', 'showStatusReason'],
			['showTabIcon', 'showTabReason'],
		] as const) {
			const group = createSettingGroup(this.containerEl, t(`${visibility}.name`));
			const displayToggle = (key: typeof visibility | typeof reason) =>
				new Setting(group)
					.setName(t(`${key}.name`))
					.setDesc(t(`${key}.description`))
					.addToggle(toggle => toggle
						.setValue(this.plugin.settings[key])
						.onChange(async enabled => {
							if (key === visibility) reasonSetting.setDisabled(!enabled);
							await this.plugin.saveSettings(next => { next[key] = enabled; }, false);
						}));
			displayToggle(visibility);
			const reasonSetting = displayToggle(reason).setDisabled(!this.plugin.settings[visibility]);
		}
	}
}
