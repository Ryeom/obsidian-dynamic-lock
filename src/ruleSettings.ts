import { AbstractInputSuggest, App, Setting, TFolder } from 'obsidian';
import type DynamicLockPlugin from './main';
import { createTranslator } from './i18n';
import { createSettingGroup } from './settingGroup';
import type { FolderRule, Rule } from './types';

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

export function renderRuleLists(container: HTMLElement, plugin: DynamicLockPlugin, redraw: () => void): void {
	const t = createTranslator();
	const { rules, folderRules } = plugin.settings;

	const list = (key: 'frontmatter' | 'folder', items: (Rule | FolderRule)[], add: () => void) => {
		const title = t(`${key}.heading`);
		const group = createSettingGroup(container, title);
		new Setting(group)
			.setClass('dynamic-lock-rule-heading')
			.setName(title)
			.setDesc(t(`${key}.description`))
			.addButton(button => button
				.setButtonText(t(`${key}.add`))
				.onClick(async () => {
					add();
					await plugin.saveSettings();
					redraw();
					// A long list can put the new row below the visible settings pane.
					const inputs = container.querySelectorAll<HTMLInputElement>(`[data-dynamic-lock-rule="${key}"] input:first-child`);
					inputs[inputs.length - 1]?.focus();
				}));
		for (const rule of items) renderRule(group, plugin, rule, redraw);
	};

	list('frontmatter', rules, () => rules.push({ attribute: '', value: '', mode: 'preview' }));
	list('folder', folderRules, () => folderRules.push({ path: '', mode: 'preview' }));
}

function renderRule(container: HTMLElement, plugin: DynamicLockPlugin, rule: Rule | FolderRule, redraw: () => void): void {
	const t = createTranslator();
	const row = new Setting(container).setClass('dynamic-lock-rule');
	const fields = row.controlEl.createDiv({ cls: 'dynamic-lock-condition' });
	fields.setAttribute('data-dynamic-lock-rule', 'attribute' in rule ? 'frontmatter' : 'folder');

	const addField = (label: string, value: string, update: (input: string) => void) => {
		row.addText(text => {
			fields.appendChild(text.inputEl);
			text.inputEl.setAttribute('aria-label', label);
			text.setPlaceholder(label).setValue(value).onChange(async input => {
				update(input);
				await plugin.saveSettings();
			});
			if ('path' in rule) new FolderSuggest(plugin.app, text.inputEl);
		});
	};

	if ('attribute' in rule) {
		addField(t('frontmatter.attributePlaceholder'), rule.attribute, input => { rule.attribute = input; });
		fields.createSpan({ text: '=', cls: 'dynamic-lock-equals' });
		addField(t('frontmatter.valuePlaceholder'), rule.value, input => { rule.value = input; });
	} else {
		addField(t('folder.pathPlaceholder'), rule.path, input => { rule.path = input; });
	}

	row.addDropdown(dropdown => {
		dropdown.selectEl.setAttribute('aria-label', t('rule.mode'));
		dropdown
			.addOption('preview', t('mode.reading'))
			.addOption('source', t('mode.editing'))
			.setValue(rule.mode)
			.onChange(async value => {
				if (value !== 'preview' && value !== 'source') return;
				rule.mode = value;
				if (value === 'source') {
					rule.keepReading = false;
					rule.locked = false;
				}
				await plugin.saveSettings();
				redraw();
			});
	});

	if (rule.mode === 'preview') {
		row.controlEl.createSpan({ text: t('rule.locked.label'), cls: 'dynamic-lock-keep-reading-label' });
		row.addToggle(toggle => toggle
			.setTooltip(`${t('rule.locked.name')}: ${t('rule.locked.description')}`, { delay: 100 })
			.setValue(rule.locked ?? rule.keepReading ?? false)
			.onChange(async value => {
				rule.locked = value;
				await plugin.saveSettings();
			}));
	}

	row.addExtraButton(button => button
		.setIcon('trash-2')
		.setTooltip(t('rule.delete'))
		.onClick(async () => {
			const rules: (Rule | FolderRule)[] = 'attribute' in rule ? plugin.settings.rules : plugin.settings.folderRules;
			const index = rules.indexOf(rule);
			if (index < 0) return;
			rules.splice(index, 1);
			await plugin.saveSettings();
			redraw();
		}));
}
