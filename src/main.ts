import { Notice, Plugin, TFolder } from 'obsidian';
import { DEFAULT_SETTINGS, DynamicLockSettings, FolderRule } from './types';
import { DynamicLockSettingTab } from './settings';
import { FolderPathEdit, renameFolderRules } from './folderRules';
import { ViewController } from './viewController';
import { copySettings, SettingsEdit, SettingsWriter } from './settingsWriter';
import { createTranslator } from './i18n';

export default class DynamicLockPlugin extends Plugin {
	settings: DynamicLockSettings;
	statusBarItem: HTMLElement;
	private viewController: ViewController;
	private writer: SettingsWriter;
	private settingsTab: DynamicLockSettingTab;
	private pendingPaths = new Set<FolderPathEdit>();
	private pendingMode?: { mode: DynamicLockSettings['globalMode'] };
	private unloaded = false;

	async onload() {
		await this.loadSettings();
		if (this.unloaded) return;

		this.settingsTab = new DynamicLockSettingTab(this.app, this);
		this.addSettingTab(this.settingsTab);

		this.statusBarItem = this.addStatusBarItem();

		this.viewController = new ViewController({
			app: this.app,
			getSettings: () => this.settings,
			statusBarItem: this.statusBarItem,
		});

		this.viewController.updateStatusBar();

		this.registerDomEvent(this.statusBarItem, 'click', () => this.cycleGlobalMode());

		this.registerCommands();
		this.registerEvents();
		this.app.workspace.onLayoutReady(() => this.viewController.refreshInBackground());
	}

	private cycleGlobalMode(): Promise<void> {
		const modes: DynamicLockSettings['globalMode'][] = ['auto', 'force-reading', 'force-editing'];
		const current = modes.indexOf(this.pendingGlobalMode ?? this.settings.globalMode);
		return this.setGlobalMode(modes[(current + 1) % modes.length]!);
	}

	get pendingGlobalMode(): DynamicLockSettings['globalMode'] | undefined {
		return this.pendingMode?.mode;
	}

	async setGlobalMode(mode: DynamicLockSettings['globalMode'], announce = true): Promise<void> {
		const request = { mode };
		this.pendingMode = request;
		this.settingsTab.refreshOpeningMode();
		const saved = await this.saveSettings(settings => { settings.globalMode = mode; });
		if (this.pendingMode !== request) return;
		this.pendingMode = undefined;
		this.settingsTab.refreshOpeningMode();
		if (saved && announce) new Notice(createTranslator()(`notice.${mode}`));
	}

	private registerCommands() {
		const t = createTranslator();
		this.addCommand({
			id: 'cycle-global-mode',
			name: t('command.cycle'),
			callback: () => this.cycleGlobalMode()
		});

		this.addCommand({
			id: 'set-global-mode-auto',
			name: t('command.auto'),
			callback: () => this.setGlobalMode('auto')
		});

		this.addCommand({
			id: 'set-global-mode-reading',
			name: t('command.reading'),
			callback: () => this.setGlobalMode('force-reading')
		});

		this.addCommand({
			id: 'set-global-mode-editing',
			name: t('command.editing'),
			callback: () => this.setGlobalMode('force-editing')
		});
	}

	private registerEvents() {
		this.registerEvent(this.app.workspace.on('file-open', () => {
			this.viewController.refreshInBackground();
		}));
		this.registerEvent(this.app.workspace.on('layout-change', () => {
			this.viewController.refreshInBackground();
		}));
		this.registerEvent(this.app.workspace.on('active-leaf-change', () => {
			this.viewController.refreshInBackground();
		}));
		this.registerEvent(this.app.metadataCache.on('changed', file => {
			this.viewController.refreshInBackground(file);
		}));
		this.registerEvent(this.app.vault.on('rename', (file, oldPath) => {
			if (file instanceof TFolder && renameFolderRules(
				this.settings.folderRules, this.pendingPaths, oldPath, file.path,
				(rule, path) => this.settingsTab.refreshFolderPath(rule, path)
			)) {
				// The folder has already moved. Keep the matching rule active even if saving fails.
				void this.saveFolderRename();
			}
			this.viewController.refreshInBackground();
		}));
	}

	onunload() {
		this.unloaded = true;
		this.pendingMode = undefined;
		this.writer?.close(this.app.vault);
		this.settingsTab?.hide();
		this.viewController?.dispose();
	}

	async loadSettings() {
		await SettingsWriter.waitForPreviousWrites(this.app.vault);
		if (this.unloaded) return;
		const stored = await this.loadData() as Partial<DynamicLockSettings> | null;
		this.settings = copySettings({ ...DEFAULT_SETTINGS, ...stored });
		this.writer = new SettingsWriter(this.settings, next => this.saveData(next));
	}

	async saveFolderPath(rule: FolderRule, path: string): Promise<void> {
		const edit = { rule, path };
		this.pendingPaths.add(edit);
		try {
			await this.saveSettings(next => {
				const target = next.folderRules[this.settings.folderRules.indexOf(rule)];
				if (target) target.path = edit.path;
			});
		} finally {
			this.pendingPaths.delete(edit);
		}
	}

	private async saveFolderRename(): Promise<void> {
		if (!await this.writer.save() && !this.unloaded) new Notice(createTranslator()('notice.folderRenameSaveFailed'));
	}

	async saveSettings(edit?: SettingsEdit, reapplyModes = true): Promise<boolean> {
		const revision = this.settingsTab.renderRevision;
		const saved = await this.writer.save(edit);
		if (this.unloaded) return false;
		if (!saved || revision !== this.settingsTab.renderRevision) this.settingsTab.refreshIfVisible();
		if (!saved) {
			new Notice(createTranslator()('notice.settingsSaveFailed'));
			return false;
		}
		this.viewController.updateStatusBar();
		await this.viewController.refreshViews(undefined, reapplyModes);
		return true;
	}
}
