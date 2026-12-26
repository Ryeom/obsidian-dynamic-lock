import { App, Component, PluginSettingTab, Setting, ButtonComponent, AbstractInputSuggest, TFolder } from "obsidian";
import DynamicLockPlugin from "./main";
import { ViewMode, Rule, FolderRule } from "./types";
import { createTranslator } from "./i18n";

export class FolderSuggest extends AbstractInputSuggest<TFolder> {
	inputEl: HTMLInputElement;

	constructor(app: App, inputEl: HTMLInputElement) {
		super(app, inputEl);
		this.inputEl = inputEl;
	}

	getSuggestions(inputStr: string): TFolder[] {
		const folders: TFolder[] = [];
		const lowerCaseInputStr = inputStr.toLowerCase();
		const visit = (folder: TFolder): void => {
			for (const child of folder.children) {
				if (!(child instanceof TFolder)) continue;
				if (child.path.toLowerCase().contains(lowerCaseInputStr)) folders.push(child);
				visit(child);
			}
		};

		visit(this.app.vault.getRoot());

		return folders;
	}

	renderSuggestion(file: TFolder, el: HTMLElement): void {
		el.setText(file.path);
	}

	selectSuggestion(file: TFolder): void {
		this.inputEl.value = file.path.endsWith('/') ? file.path : file.path + '/';
		this.inputEl.trigger("input");
		this.close();
	}
}

export class DynamicLockSettingTab extends PluginSettingTab {
	plugin: DynamicLockPlugin;
	private controls = new Component();

	constructor(app: App, plugin: DynamicLockPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	hide(): void {
		this.controls.unload();
	}

	display(): void {
		this.controls.unload();
		this.controls.load();
		const { containerEl } = this;
		const scrollTop = containerEl.scrollTop;
		const t = createTranslator();

		containerEl.empty();

		new Setting(containerEl)
			.setName(t('defaultMode.name'))
			.setDesc(t('defaultMode.description'))
			.addDropdown(dropdown => dropdown
				.addOption('keep', t('mode.keep'))
				.addOption('source', t('mode.editing'))
				.addOption('preview', t('mode.reading'))
				.setValue(this.plugin.settings.defaultMode)
				.onChange(async (value) => {
					this.plugin.settings.defaultMode = value as 'keep' | ViewMode;
					await this.plugin.saveSettings();
				}));

		new Setting(containerEl).setName(t('reasons.heading')).setHeading();
		const displayToggle = (key: 'showStatusReason' | 'showTabIcon' | 'showTabReason') =>
			new Setting(containerEl)
				.setName(t(`${key}.name`))
				.setDesc(t(`${key}.description`))
				.addToggle(toggle => toggle
					.setValue(this.plugin.settings[key])
					.onChange(async enabled => {
						this.plugin.settings[key] = enabled;
						if (key === 'showTabIcon') tabReason.setDisabled(!enabled);
						await this.plugin.saveSettings(false);
					}));
		displayToggle('showStatusReason');
		displayToggle('showTabIcon');
		const tabReason = displayToggle('showTabReason')
			.setClass('dynamic-lock-tab-reason-setting')
			.setDisabled(!this.plugin.settings.showTabIcon);

		new Setting(containerEl)
			.setName(t('timeLock.heading'))
			.setDesc(t('timeLock.description'))
			.setHeading();

		new Setting(containerEl)
			.setName(t('timeLock.enabled.name'))
			.setDesc(t('timeLock.enabled.description'))
			.addToggle(toggle => toggle
				.setValue(this.plugin.settings.timeLockEnabled)
				.onChange(async (value) => {
					this.plugin.settings.timeLockEnabled = value;
					await this.plugin.saveSettings();
					this.display();
				}));

		if (this.plugin.settings.timeLockEnabled) {
			new Setting(containerEl)
				.setName(t('timeLock.days.name'))
				.setDesc(t('timeLock.days.description'))
				.addText(text => {
					const input = text.inputEl;
					input.inputMode = 'numeric';
					text.setValue(String(this.plugin.settings.timeLockDays));
					// Validate the complete entry on commit, not each keystroke.
					this.controls.registerDomEvent(input, 'change', async () => {
						const days = Number(input.value);
						if (/^[0-9]+$/.test(input.value) && Number.isSafeInteger(days) && days > 0) {
							this.plugin.settings.timeLockDays = days;
							await this.plugin.saveSettings();
						}
						text.setValue(String(this.plugin.settings.timeLockDays));
					});
				});

			new Setting(containerEl)
				.setName(t('timeLock.metric.name'))
				.setDesc(t('timeLock.metric.description'))
				.addDropdown(dropdown => dropdown
					.addOption('ctime', t('timeLock.metric.created'))
					.addOption('mtime', t('timeLock.metric.modified'))
					.setValue(this.plugin.settings.timeLockMetric)
					.onChange(async (value) => {
						this.plugin.settings.timeLockMetric = value as 'ctime' | 'mtime';
						await this.plugin.saveSettings();
					}));
		}

		new Setting(containerEl)
			.setName(t('frontmatter.heading'))
			.setDesc(t('frontmatter.description'))
			.setHeading()
			.setClass('dynamic-lock-rule-heading')
			.addButton((btn: ButtonComponent) => {
				btn
					.setButtonText(t('frontmatter.add'))
					.setCta()
					.onClick(async () => {
						this.plugin.settings.rules.push({
							attribute: "",
							value: "",
							mode: 'preview'
						});
						await this.plugin.saveSettings();
						this.display();
					});
			});

		this.plugin.settings.rules.forEach((rule, index) => {
			new Setting(containerEl)
				.setClass('dynamic-lock-rule')
				.addText(text => text
					.setPlaceholder(t('frontmatter.attributePlaceholder'))
					.setValue(rule.attribute)
					.onChange(async (value) => {
						rule.attribute = value;
						await this.plugin.saveSettings();
					}))
				.addText(text => text
					.setPlaceholder(t('frontmatter.valuePlaceholder'))
					.setValue(rule.value)
					.onChange(async (value) => {
						rule.value = value;
						await this.plugin.saveSettings();
					}))
				.addDropdown(dropdown => dropdown
					.addOption('source', t('mode.editing'))
					.addOption('preview', t('mode.reading'))
					.setValue(rule.mode)
					.onChange(async (value) => {
						rule.mode = value as ViewMode;
						if (rule.mode !== 'preview') {
							rule.keepReading = false;
							rule.locked = false;
						}
						await this.plugin.saveSettings();
						this.display();
					}))
				.then(setting => this.addKeepReadingToggle(setting, rule))
				.addExtraButton(cb => cb
					.setIcon("cross")
					.setTooltip(t('rule.delete'))
					.onClick(async () => {
						this.plugin.settings.rules.splice(index, 1);
						await this.plugin.saveSettings();
						this.display();
					}));
		});

		new Setting(containerEl)
			.setName(t('folder.heading'))
			.setDesc(t('folder.description'))
			.setHeading()
			.setClass('dynamic-lock-rule-heading')
			.addButton((btn: ButtonComponent) => {
				btn
					.setButtonText(t('folder.add'))
					.setCta()
					.onClick(async () => {
						this.plugin.settings.folderRules.push({
							path: "",
							mode: 'preview'
						});
						await this.plugin.saveSettings();
						this.display();
					});
			});

		this.plugin.settings.folderRules.forEach((rule, index) => {
			new Setting(containerEl)
				.setClass('dynamic-lock-rule')
				.addText(text => {
					text
						.setPlaceholder(t('folder.pathPlaceholder'))
						.setValue(rule.path)
						.onChange(async (value) => {
							rule.path = value;
							await this.plugin.saveSettings();
						});
					new FolderSuggest(this.app, text.inputEl);
				})
				.addDropdown(dropdown => dropdown
					.addOption('source', t('mode.editing'))
					.addOption('preview', t('mode.reading'))
					.setValue(rule.mode)
					.onChange(async (value) => {
						rule.mode = value as ViewMode;
						if (rule.mode !== 'preview') {
							rule.keepReading = false;
							rule.locked = false;
						}
						await this.plugin.saveSettings();
						this.display();
					}))
				.then(setting => this.addKeepReadingToggle(setting, rule))
				.addExtraButton(cb => cb
					.setIcon("cross")
					.setTooltip(t('rule.delete'))
					.onClick(async () => {
						this.plugin.settings.folderRules.splice(index, 1);
						await this.plugin.saveSettings();
						this.display();
					}));
		});
		containerEl.scrollTop = scrollTop;
	}

	private addKeepReadingToggle(setting: Setting, rule: Rule | FolderRule): void {
		if (rule.mode !== 'preview') return;
		const t = createTranslator();
		setting.controlEl.createSpan({ text: t('rule.locked.label'), cls: 'dynamic-lock-keep-reading-label' });
		setting
			.addToggle(toggle => toggle
				.setTooltip(`${t('rule.locked.name')}: ${t('rule.locked.description')}`, { delay: 100 })
				.setValue(rule.locked ?? rule.keepReading ?? false)
				.onChange(async value => {
					rule.locked = value;
					await this.plugin.saveSettings();
				}));
	}

}
