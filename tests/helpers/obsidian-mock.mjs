import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import vm from 'node:vm';
import { build } from 'esbuild';

class Events {
  listeners = new Map();
  on(name, callback) {
    const callbacks = this.listeners.get(name) ?? new Set();
    callbacks.add(callback);
    this.listeners.set(name, callbacks);
    return { off: () => callbacks.delete(callback) };
  }
  trigger(name, ...args) {
    for (const callback of this.listeners.get(name) ?? []) callback(...args);
  }
}

function element() {
  const classes = new Set();
  return {
    classes, children: [], text: '', scrollTop: 0,
    addClass: name => classes.add(name),
    removeClass: (...names) => names.forEach(name => classes.delete(name)),
    toggle(show) { this.hidden = !show; },
    empty() { this.children = []; this.scrollTop = 0; },
    createSpan() { const child = element(); this.children.push(child); return child; },
    createDiv() { const child = element(); this.children.push(child); return child; },
    appendChild(node) { this.children.push(node); },
    querySelectorAll() { return []; },
    setAttribute(name, value) { this[name] = value; },
    setText(text) { this.text = text; }, setCssProps() {},
  };
}

export function settingRows(tab) {
  return tab.containerEl.children.flatMap(item => item.role === 'group' ? item.children : [item]);
}

function tabHeader() {
  const header = element();
  const title = { before(icon) { icon.nextElementSibling = title; } };
  header.querySelector = selector => selector === '.workspace-tab-header-inner-title' ? title : header.icon;
  header.createSpan = () => {
    assert.ok(!header.icon, 'only one lock per tab');
    header.icon = {
      remove() { delete header.icon; },
      getAttribute() { return this.tooltip; },
    };
    return header.icon;
  };
  return header;
}

export class TFolder {
  constructor(path) { this.path = path; }
}

class Component {
  load() {}
  unload() {}
  registerDomEvent(el, event, handler) { el[event] = handler; }
}

export class MarkdownView {
  constructor(file, workspace) {
    this.file = file;
    this.workspace = workspace;
    this.mode = 'source';
    this.leaf = { view: this, tabHeaderEl: tabHeader() };
    this.writes = 0;
  }
  getMode() { return this.mode; }
  getState() { return { file: this.file.path, mode: this.mode }; }
  async setState(state) {
    this.writes++;
    if (state.file && state.file !== this.file.path) {
      this.file = { path: state.file, stat: this.file.stat };
      this.workspace.trigger('file-open', this.file);
    }
    this.mode = state.mode;
    this.workspace.trigger('layout-change');
    if (this.delay) await this.delay;
  }
}

class Plugin {
  commands = [];
  events = [];
  addSettingTab(tab) { this.settingTab = tab; }
  addStatusBarItem() { return element(); }
  addCommand(command) { this.commands.push(command); }
  registerDomEvent() {}
  registerEvent(event) { this.events.push(event); }
  unload() {
    this.onunload();
    for (const event of this.events) event.off();
  }
  async loadData() { return this.saved; }
  async saveData(data) { this.saved = structuredClone(data); }
}
class Setting {
  constructor(container) { container.children.push(this); this.controls = []; this.controlEl = element(); }
  setName(name) { this.name = name; return this; }
  setDesc(desc) { this.desc = desc; return this; }
  setHeading() { this.heading = true; return this; }
  setClass(name) { this.cls = name; return this; }
  setDisabled(disabled) {
    for (const control of this.controls) control.disabled = disabled;
    return this;
  }
  then(callback) { callback(this); return this; }
  addControl(type, callback) {
    const control = {
      type, inputEl: element(), selectEl: element(), options: {},
      setValue(value) { this.value = this.inputEl.value = value; return this; },
      setPlaceholder() { return this; }, addOption(key, value) { this.options[key] = value; return this; },
      setButtonText(label) { this.label = label; return this; }, setCta() { return this; },
      setIcon() { return this; }, setTooltip() { return this; },
      onClick(callback) { this.click = callback; return this; },
      onChange(callback) {
        this.change = value => { this.setValue(value); return callback(value); };
        return this;
      },
    };
    this.controls.push(control); callback(control); return this;
  }
  addText(cb) { return this.addControl('text', cb); }
  addDropdown(cb) { return this.addControl('dropdown', cb); }
  addToggle(cb) { return this.addControl('toggle', cb); }
  addButton(cb) { return this.addControl('button', cb); }
  addExtraButton(cb) { return this.addControl('extra', cb); }
}

const { outputFiles } = await build({
  entryPoints: ['src/main.ts'], bundle: true, write: false, platform: 'node',
  format: 'cjs', external: ['obsidian'],
});

const bundle = new vm.Script(outputFiles[0].text);

// Each instance gets its own module scope, language, logger and notices, including on reload.
export function createPlugin(language = 'en') {
  const notices = [];
  const logger = { debug() {}, error: console.error };
  const module = { exports: {} };
  const obsidian = {
    Plugin, MarkdownView, Setting, TFolder, Component,
    Notice: class { constructor(message) { notices.push(message); } },
    PluginSettingTab: class { constructor() { this.containerEl = element(); } },
    AbstractInputSuggest: class {},
    setIcon(el, name) { el.renderedIcon = name; },
    setTooltip(el, text) { el.tooltip = text; },
    getLanguage: () => language,
  };
  bundle.runInNewContext({ module, console: logger, require: name => {
    assert.equal(name, 'obsidian');
    return obsidian;
  } });
  return { plugin: new module.exports.default(), notices, logger };
}

export async function fixture(settings = {}, language = 'en') {
  const workspace = new Events();
  const metadataCache = new Events();
  const vault = new Events();
  const caches = new Map();
  metadataCache.getFileCache = file => caches.get(file.path);
  const views = ['one.md', 'two.md'].map(path => new MarkdownView({ path, stat: {
    ctime: Date.now(), mtime: Date.now(),
  } }, workspace));
  workspace.activeView = views[0];
  workspace.getActiveViewOfType = type => workspace.activeView instanceof type ? workspace.activeView : null;
  workspace.getLeavesOfType = () => views.map(view => view.leaf);
  workspace.onLayoutReady = callback => { workspace.ready = callback; };
  const { plugin, notices, logger } = createPlugin(language);
  plugin.saved = { rules: [], folderRules: [], ...settings };
  plugin.app = { workspace, metadataCache, vault };
  await plugin.onload();
  workspace.ready();
  await setImmediate();
  return { plugin, notices, logger, workspace, metadataCache, vault, caches, views };
}

export async function command(plugin, id) {
  await plugin.commands.find(command => command.id === id).callback();
  await setImmediate();
}

export function deferred() {
  let release;
  const promise = new Promise(resolve => { release = resolve; });
  return { promise, release };
}

export async function archiveFixture(settings = {}, language = 'en') {
  const fixtureData = await fixture({
    defaultMode: 'source',
    folderRules: [
      { path: 'Archive/', mode: 'preview', locked: true },
      { path: 'Archive/Drafts', mode: 'source' },
      { path: 'Archive2', mode: 'preview' },
    ],
    ...settings,
  }, language);
  const view = fixtureData.views[0];
  await view.setState({ file: 'Archive/a.md', mode: 'source' });
  await setImmediate();
  assert.equal(view.mode, 'preview');
  assert.equal(view.leaf.tabHeaderEl.classes.has('dynamic-lock-locked'), settings.showTabIcon ?? true);
  return { ...fixtureData, view };
}

export function settingControl(tab, name) {
  const row = settingRows(tab).find(item => item.name === name);
  assert.ok(row, 'Missing setting: ' + name);
  return row.controls[0];
}

export function ruleRows(tab) {
  return settingRows(tab).filter(row => row.cls === 'dynamic-lock-rule');
}

export function displayControls(plugin) {
  const tab = plugin.settingTab;
  tab.display();
  return {
    showStatusBar: settingControl(tab, 'Show global mode in the status bar'),
    showStatusReason: settingControl(tab, 'Show rule in the status bar'),
    showTabIcon: settingControl(tab, 'Show editing status on tabs'),
    showTabReason: settingControl(tab, 'Show lock reason on tabs'),
  };
}
