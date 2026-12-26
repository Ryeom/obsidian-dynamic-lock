import { AbstractInputSuggest, App, Setting, TFolder } from 'obsidian';
import type DynamicLockPlugin from './main';
import { createTranslator } from './i18n';
import { createSettingGroup } from './settingGroup';
import type { DynamicLockSettings, FolderRule, Rule } from './types';

class FolderSuggest extends AbstractInputSuggest<TFolder> {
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
				if (child.path.toLowerCase().includes(lowerCaseInputStr)) folders.push(child);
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

export function renderRuleLists(
	container: HTMLElement, plugin: DynamicLockPlugin, redraw: () => void,
	paths: Map<FolderRule, HTMLInputElement>
): void {
	const t = createTranslator();
	const { rules, folderRules } = plugin.settings;

	const list = (key: 'frontmatter' | 'folder', items: (Rule | FolderRule)[], add: (settings: DynamicLockSettings) => void) => {
		const title = t(`${key}.heading`);
		const group = createSettingGroup(container, title);
		new Setting(group)
			.setClass('dynamic-lock-rule-heading')
			.setName(title)
			.setDesc(t(`${key}.description`))
			.addButton(button => button
				.setButtonText(t(`${key}.add`))
				.onClick(async () => {
					if (!await plugin.saveSettings(add)) return;
					redraw();
					// A long list can put the new row below the visible settings pane.
					const inputs = container.querySelectorAll<HTMLInputElement>(`[data-dynamic-lock-rule="${key}"] input:first-child`);
					inputs[inputs.length - 1]?.focus();
				}));
		for (const rule of items) renderRule(group, plugin, rule, redraw, paths);
	};

	list('frontmatter', rules, next => next.rules.push({ attribute: '', value: '', mode: 'preview' }));
	list('folder', folderRules, next => next.folderRules.push({ path: '', mode: 'preview' }));
}

function renderRule(
	container: HTMLElement, plugin: DynamicLockPlugin, rule: Rule | FolderRule,
	redraw: () => void, paths: Map<FolderRule, HTMLInputElement>
): void {
	const t = createTranslator();
	const row = new Setting(container).setClass('dynamic-lock-rule');
	const fields = row.controlEl.createDiv({ cls: 'dynamic-lock-condition' });
	fields.setAttribute('data-dynamic-lock-rule', 'attribute' in rule ? 'frontmatter' : 'folder');

	const key = 'attribute' in rule ? 'rules' : 'folderRules';
	const editRule = (change: (target: Rule | FolderRule) => void) => plugin.saveSettings(next => {
		const live: (Rule | FolderRule)[] = plugin.settings[key];
		const target = next[key][live.indexOf(rule)];
		if (target) change(target);
	});

	const addField = (label: string, value: string, field: 'attribute' | 'value' | 'path') => {
		row.addText(text => {
			fields.appendChild(text.inputEl);
			text.inputEl.setAttribute('aria-label', label);
			text.setPlaceholder(label).setValue(value).onChange(async input => {
				if (field === 'path') {
					if ('path' in rule) await plugin.saveFolderPath(rule, input);
					return;
				}
				await editRule(target => {
					if ('attribute' in target) target[field] = input;
				});
			});
			if ('path' in rule) {
				paths.set(rule, text.inputEl);
				new FolderSuggest(plugin.app, text.inputEl);
			}
		});
	};

	if ('attribute' in rule) {
		addField(t('frontmatter.attributePlaceholder'), rule.attribute, 'attribute');
		fields.createSpan({ text: '=', cls: 'dynamic-lock-equals' });
		addField(t('frontmatter.valuePlaceholder'), rule.value, 'value');
	} else {
		addField(t('folder.pathPlaceholder'), rule.path, 'path');
	}

	row.addDropdown(dropdown => {
		dropdown.selectEl.setAttribute('aria-label', t('rule.mode'));
		dropdown
			.addOption('preview', t('mode.reading'))
			.addOption('source', t('mode.editing'))
			.setValue(rule.mode)
			.onChange(async value => {
				if (value !== 'preview' && value !== 'source') return;
				const saved = await editRule(target => {
					target.mode = value;
					if (value === 'source') {
						target.keepReading = false;
						target.locked = false;
					}
				});
				if (saved) redraw();
			});
	});

	if (rule.mode === 'preview') {
		row.controlEl.createSpan({ text: t('rule.locked.label'), cls: 'dynamic-lock-keep-reading-label' });
		row.addToggle(toggle => toggle
			.setTooltip(`${t('rule.locked.name')}: ${t('rule.locked.description')}`, { delay: 100 })
			.setValue(rule.locked ?? rule.keepReading ?? false)
			.onChange(async value => {
				await editRule(target => {
					if (target.mode === 'preview') target.locked = value;
				});
			}));
	}

	row.addExtraButton(button => button
		.setIcon('trash-2')
		.setTooltip(t('rule.delete'))
		.onClick(async () => {
			const saved = await plugin.saveSettings(next => {
				const live: (Rule | FolderRule)[] = plugin.settings[key];
				const index = live.indexOf(rule);
				if (index >= 0) next[key].splice(index, 1);
			});
			if (saved) redraw();
		}));
}
