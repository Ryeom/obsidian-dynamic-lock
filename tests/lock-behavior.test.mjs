import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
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

function settingRows(tab) {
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

class TFolder {
  constructor(path) { this.path = path; }
}

class Component {
  load() {}
  unload() {}
  registerDomEvent(el, event, handler) { el[event] = handler; }
}

class MarkdownView {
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
      onChange(callback) { this.change = callback; return this; },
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
let appLanguage = 'en';
const notices = [];
const context = {
  module: { exports: {} }, console: { debug() {}, error: console.error },
  require: () => ({
    Plugin, MarkdownView, Notice: class { constructor(message) { notices.push(message); } }, setIcon(el, name) { el.renderedIcon = name; },
    setTooltip(el, text) { el.tooltip = text; },
    getLanguage: () => appLanguage,
    PluginSettingTab: class { constructor() { this.containerEl = element(); } },
    Setting, AbstractInputSuggest: class {}, TFolder, Component,
  }),
};
vm.runInNewContext(outputFiles[0].text, context);
const DynamicLockPlugin = context.module.exports.default;

async function fixture(settings = {}) {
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
  const plugin = new DynamicLockPlugin();
  plugin.saved = { rules: [], folderRules: [], ...settings };
  plugin.app = { workspace, metadataCache, vault };
  await plugin.onload();
  workspace.ready();
  await setImmediate();
  return { plugin, workspace, metadataCache, vault, caches, views };
}

async function command(plugin, id) {
  await plugin.commands.find(command => command.id === id).callback();
  await setImmediate();
}

function deferred() {
  let release;
  const promise = new Promise(resolve => { release = resolve; });
  return { promise, release };
}

test('saved global lock applies at startup, to both open panes', async () => {
  const { views } = await fixture({ globalMode: 'force-reading' });
  assert.deepEqual(views.map(view => view.mode), ['preview', 'preview']);
});

test('global commands update every pane but subsequent manual mode changes persist', async () => {
  const { plugin, views, workspace } = await fixture();
  await command(plugin, 'set-global-mode-reading');
  assert.deepEqual(views.map(view => view.mode), ['preview', 'preview']);
  views[1].mode = 'source';
  workspace.trigger('layout-change');
  await setImmediate();
  assert.equal(views[1].mode, 'source');
  workspace.trigger('active-leaf-change');
  workspace.trigger('file-open', views[1].file);
  await setImmediate();
  assert.equal(views[1].mode, 'source');
  await command(plugin, 'set-global-mode-editing');
  assert.deepEqual(views.map(view => view.mode), ['source', 'source']);
});

test('frontmatter changes update all views of that file, including inactive views', async () => {
  const { views, caches, metadataCache } = await fixture({
    rules: [{ attribute: 'status', value: 'done', mode: 'preview' }],
  });
  const duplicate = new MarkdownView(views[1].file, views[1].workspace);
  views.push(duplicate);
  caches.set('two.md', { frontmatter: { status: 'done' } });
  metadataCache.trigger('changed', views[1].file);
  await setImmediate();
  assert.deepEqual(views.map(view => view.mode), ['source', 'preview', 'preview']);
});

test('settings apply immediately; explicit file lock outranks global editing', async () => {
  const { plugin, views } = await fixture();
  views[1].file.path = 'Archive/two.md';
  plugin.settings.folderRules = [{ path: 'Archive', mode: 'preview' }];
  await plugin.saveSettings();
  assert.equal(views[1].mode, 'preview');
  await command(plugin, 'set-global-mode-editing');
  assert.deepEqual(views.map(view => view.mode), ['source', 'preview']);
});

test('explicit file lock blocks manual editing and explains the matching rule', async () => {
  const { plugin, views, caches } = await fixture({ rules: [
    { attribute: 'status', value: 'done', mode: 'preview', locked: true },
  ] });
  caches.set('one.md', { frontmatter: { status: 'done' } });
  await plugin.saveSettings();
  await views[0].setState({ mode: 'source' });
  assert.equal(views[0].mode, 'preview');
  assert.equal(notices.at(-1), 'Locked by the status = done rule.');
});

test('manual mode on unmatched files survives tab switches; navigation applies defaults', async () => {
  const { plugin, views, workspace } = await fixture({ defaultMode: 'source' });
  views[0].mode = 'preview';
  workspace.trigger('active-leaf-change');
  workspace.trigger('file-open', views[0].file);
  await setImmediate();
  assert.equal(views[0].mode, 'preview');
  views[0].file = { ...views[0].file, path: 'new.md' };
  workspace.trigger('file-open', views[0].file);
  await setImmediate();
  assert.equal(views[0].mode, 'source');
  plugin.settings.defaultMode = 'preview';
  await plugin.saveSettings();
  assert.deepEqual(views.map(view => view.mode), ['preview', 'preview']);
});

test('late metadata and folder moves re-evaluate open notes', async () => {
  const { views, caches, metadataCache, vault } = await fixture({
    rules: [{ attribute: 'status', value: 'done', mode: 'preview' }],
    folderRules: [{ path: 'Archive', mode: 'preview' }],
  });
  caches.set('one.md', { frontmatter: { status: 'done' } });
  metadataCache.trigger('changed', views[0].file);
  views[1].file.path = 'Archive/two.md';
  vault.trigger('rename', views[1].file, 'two.md');
  await setImmediate();
  assert.deepEqual(views.map(view => view.mode), ['preview', 'preview']);
});

test('overlapping updates serialize per view and finish with the latest setting', async () => {
  const { plugin, views } = await fixture();
  let release;
  views[0].delay = new Promise(resolve => { release = resolve; });
  plugin.settings.globalMode = 'force-reading';
  const first = plugin.saveSettings();
  await setImmediate();
  plugin.settings.globalMode = 'force-editing';
  const second = plugin.saveSettings();
  release();
  await Promise.all([first, second]);
  assert.deepEqual(views.map(view => view.mode), ['source', 'source']);
  assert.equal(views[0].writes, 2);
});

test('unload clears icons and queued updates do not restore them', async () => {
  const { plugin, views, workspace } = await fixture({ globalMode: 'force-reading' });
  // Global reading is not a per-file lock, so seed the tab indicator to verify
  // that unloading removes any indicator owned by the plugin.
  views[0].leaf.tabHeaderEl.addClass('dynamic-lock-locked');
  assert.ok(views[0].leaf.tabHeaderEl.classes.has('dynamic-lock-locked'));
  views[0].mode = 'source';
  workspace.trigger('layout-change');
  plugin.onunload();
  await setImmediate();
  assert.equal(views[0].mode, 'source');
  for (const view of views) assert.equal(view.leaf.tabHeaderEl.classes.size, 0);
});


test('removing a matching property restores the configured default without repeated resets', async () => {
  const { views, caches, metadataCache } = await fixture({
    defaultMode: 'source',
    rules: [{ attribute: 'status', value: 'done', mode: 'preview' }],
  });
  caches.set('one.md', { frontmatter: { status: 'done' } });
  metadataCache.trigger('changed', views[0].file);
  await setImmediate();
  assert.equal(views[0].mode, 'preview');
  caches.set('one.md', { frontmatter: { status: 'draft' } });
  metadataCache.trigger('changed', views[0].file);
  await setImmediate();
  assert.equal(views[0].mode, 'source');
  views[0].mode = 'preview';
  metadataCache.trigger('changed', views[0].file);
  await setImmediate();
  assert.equal(views[0].mode, 'preview');
});


test('Korean app language translates commands, status, and notices while preserving command IDs', async () => {
  appLanguage = 'ko';
  try {
    const { plugin } = await fixture();
    assert.deepEqual(Array.from(plugin.commands, c => [c.id, c.name]), [
      ['cycle-global-mode', '전체 노트 열기 방식 전환'],
      ['set-global-mode-auto', '전체 노트 열기 방식을 자동으로 설정'],
      ['set-global-mode-reading', '모든 노트를 항상 읽기로 열기'],
      ['set-global-mode-editing', '일치하는 규칙이 없으면 편집으로 열기'],
    ]);
    for (const [id, status, notice] of [
      ['set-global-mode-reading', '항상 읽기', '전체 노트 열기 방식을 ‘항상 읽기’로 변경했습니다. 읽기 전용이 아닌 노트는 편집할 수 있습니다.'],
      ['set-global-mode-editing', '기본 편집', '전체 노트 열기 방식을 ‘기본 편집’으로 변경했습니다. 일치하는 규칙이 없는 노트는 편집 모드로 엽니다.'],
      ['set-global-mode-auto', '자동', '전체 노트 열기 방식을 ‘자동’으로 변경했습니다. 일치하는 규칙이 없으면 기본 설정에 따라 노트를 엽니다.'],
    ]) {
      await command(plugin, id);
      assert.equal(plugin.statusBarItem.children.at(-1).text.trim(), status);
      assert.equal(notices.at(-1), notice);
    }
  } finally {
    appLanguage = 'en';
  }
});


test('manual override survives metadata changes until a new file or explicit settings change', async () => {
  const { plugin, views, workspace, caches, metadataCache } = await fixture({
    folderRules: [{ path: 'Archive', mode: 'preview' }],
  });
  views[0].file = { ...views[0].file, path: 'Archive/note.md' };
  workspace.trigger('file-open', views[0].file);
  await setImmediate();
  assert.equal(views[0].mode, 'preview');
  await views[0].setState({ mode: 'source' });
  await setImmediate();
  caches.set(views[0].file.path, { frontmatter: { status: 'draft' } });
  metadataCache.trigger('changed', views[0].file);
  workspace.trigger('active-leaf-change');
  await setImmediate();
  assert.equal(views[0].mode, 'source');
  assert.equal(views[0].leaf.tabHeaderEl.classes.has('dynamic-lock-locked'), false);
  await command(plugin, 'set-global-mode-reading');
  assert.equal(views[0].mode, 'preview');
  await views[0].setState({ mode: 'source' });
  await setImmediate();
  views[0].file = { ...views[0].file, path: 'new.md' };
  workspace.trigger('file-open', views[0].file);
  await setImmediate();
  assert.equal(views[0].mode, 'preview');
});

test('global editing also allows manually switching to reading', async () => {
  const { views, workspace } = await fixture({ globalMode: 'force-editing' });
  await views[0].setState({ mode: 'preview' });
  workspace.trigger('active-leaf-change');
  await setImmediate();
  assert.equal(views[0].mode, 'preview');
});

for (const kind of ['property', 'folder']) {
  test(`${kind} keep-reading restores both panes, stops when disabled, and does not loop`, async () => {
    const { plugin, views, workspace, caches } = await fixture();
    const rule = kind === 'property'
      ? { attribute: 'status', value: 'done', mode: 'preview', keepReading: true }
      : { path: 'Archive', mode: 'preview', keepReading: true };
    if (kind === 'property') {
      plugin.settings.rules = [rule];
      for (const view of views) caches.set(view.file.path, { frontmatter: { status: 'done' } });
    } else {
      plugin.settings.folderRules = [rule];
      for (const view of views) view.file.path = `Archive/${view.file.path}`;
    }
    await plugin.saveSettings();
    await Promise.all(views.map(view => view.setState({ mode: 'source' })));
    await setImmediate();
    assert.deepEqual(views.map(view => view.mode), ['preview', 'preview']);
    const writes = views.map(view => view.writes);
    workspace.trigger('layout-change');
    await setImmediate();
    assert.deepEqual(views.map(view => view.writes), writes);
    assert.equal(plugin.saved[kind === 'property' ? 'rules' : 'folderRules'][0].keepReading, true);
    rule.keepReading = false;
    await plugin.saveSettings();
    await views[0].setState({ mode: 'source' });
    await setImmediate();
    assert.equal(views[0].mode, 'source');
  });
}

test('property and more specific folder exceptions outrank a maintained parent folder', async () => {
  const { plugin, views, caches } = await fixture({ folderRules: [
    { path: 'Archive', mode: 'preview', keepReading: true },
    { path: 'Archive/Drafts', mode: 'preview' },
  ], rules: [{ attribute: 'status', value: 'draft', mode: 'source' }] });
  views[0].file.path = 'Archive/Drafts/one.md';
  views[1].file.path = 'Archive/two.md';
  caches.set(views[1].file.path, { frontmatter: { status: 'draft' } });
  await plugin.saveSettings();
  assert.deepEqual(views.map(view => view.mode), ['preview', 'source']);
  await views[0].setState({ mode: 'source' });
  await views[1].setState({ mode: 'preview' });
  await setImmediate();
  assert.deepEqual(views.map(view => view.mode), ['source', 'preview']);
});

test('first property rule wins even when a later match enables keep-reading', async () => {
  const { plugin, views, caches } = await fixture({ rules: [
    { attribute: 'status', value: 'done', mode: 'preview' },
    { attribute: 'status', value: 'done', mode: 'preview', keepReading: true },
  ] });
  caches.set('one.md', { frontmatter: { status: 'done' } });
  await plugin.saveSettings();
  await views[0].setState({ mode: 'source' });
  await setImmediate();
  assert.equal(views[0].mode, 'source');
});

test('new hard property match overrides an earlier manual choice and removal releases it', async () => {
  const { views, caches, metadataCache } = await fixture({ defaultMode: 'source', rules: [
    { attribute: 'status', value: 'done', mode: 'preview', keepReading: true },
  ] });
  await views[0].setState({ mode: 'preview' });
  await setImmediate();
  await views[0].setState({ mode: 'source' });
  await setImmediate();
  caches.set('one.md', { frontmatter: { status: 'done' } });
  metadataCache.trigger('changed', views[0].file);
  await setImmediate();
  assert.equal(views[0].mode, 'preview');
  caches.delete('one.md');
  metadataCache.trigger('changed', views[0].file);
  await setImmediate();
  assert.equal(views[0].mode, 'source');
});

test('editing rules ignore stale keep-reading flags; global reading keeps its existing priority', async () => {
  const { plugin, views, caches } = await fixture({ rules: [
    { attribute: 'status', value: 'done', mode: 'source', keepReading: true },
  ] });
  caches.set('one.md', { frontmatter: { status: 'done' } });
  await plugin.saveSettings();
  await views[0].setState({ mode: 'preview' });
  await setImmediate();
  assert.equal(views[0].mode, 'preview');
  plugin.settings.rules[0].mode = 'preview';
  await command(plugin, 'set-global-mode-reading');
  await views[0].setState({ mode: 'source' });
  await setImmediate();
  assert.equal(views[0].mode, 'preview');
  await command(plugin, 'set-global-mode-editing');
  await views[0].setState({ mode: 'source' });
  await setImmediate();
  assert.equal(views[0].mode, 'preview');
});

test('unload also stops maintained reading rules', async () => {
  const { plugin, views, caches } = await fixture({ rules: [
    { attribute: 'status', value: 'done', mode: 'preview', keepReading: true },
  ] });
  caches.set('one.md', { frontmatter: { status: 'done' } });
  await plugin.saveSettings();
  const change = views[0].setState({ mode: 'source' });
  plugin.onunload();
  await change;
  await setImmediate();
  assert.equal(views[0].mode, 'preview');
  await views[0].setState({ mode: 'source' });
  assert.equal(views[0].mode, 'source');
});

for (const kind of ['rules', 'folderRules']) {
  test(`${kind} settings show the toggle only for reading and save mode changes`, async () => {
    const rule = kind === 'rules'
      ? { attribute: 'status', value: 'done', mode: 'preview' }
      : { path: 'Archive', mode: 'preview' };
    const { plugin } = await fixture({ [kind]: [rule] });
    const tab = plugin.settingTab;
    tab.display();
    const ruleRow = () => settingRows(tab).find(row => row.controls.some(control => control.type === 'extra'));
    const toggles = () => ruleRow().controls.filter(control => control.type === 'toggle');
    assert.equal(toggles().length, 1);
    assert.equal(toggles()[0].value, false);
    await toggles()[0].change(true);
    assert.equal(plugin.saved[kind][0].locked, true);
    const modeDropdown = () => ruleRow().controls.find(control => control.type === 'dropdown');
    tab.containerEl.scrollTop = 480;
    await modeDropdown().change('source');
    assert.equal(tab.containerEl.scrollTop, 480);
    assert.equal(toggles().length, 0);
    assert.equal(plugin.saved[kind][0].locked, false);
    await modeDropdown().change('preview');
    assert.equal(tab.containerEl.scrollTop, 480);
    assert.equal(toggles().length, 1);
    assert.equal(toggles()[0].value, false);
  });
}

async function archiveFixture(settings = {}) {
  const fixtureData = await fixture({
    ...settings,
    defaultMode: 'source',
    folderRules: [
      { path: 'Archive/', mode: 'preview', locked: true },
      { path: 'Archive/Drafts', mode: 'source' },
      { path: 'Archive2', mode: 'preview' },
    ],
  });
  const view = fixtureData.views[0];
  await view.setState({ file: 'Archive/a.md', mode: 'source' });
  await setImmediate();
  assert.equal(view.mode, 'preview');
  assert.ok(view.leaf.tabHeaderEl.classes.has('dynamic-lock-locked'));
  return { ...fixtureData, view };
}

test('a locked note blocks editing itself but allows same-tab navigation with an explicit editing mode', async () => {
  const { view } = await archiveFixture();
  await view.setState({ file: 'Archive/a.md', mode: 'source' });
  assert.equal(view.mode, 'preview');
  const count = notices.length;
  await view.setState({ file: 'Archive/b.md', mode: 'source' });
  await setImmediate();
  assert.equal(view.file.path, 'Archive/b.md');
  assert.equal(view.mode, 'preview');
  await view.setState({ file: 'Archive/Drafts/c.md', mode: 'source' });
  await setImmediate();
  assert.equal(view.file.path, 'Archive/Drafts/c.md');
  assert.equal(view.mode, 'source');
  assert.equal(notices.length, count);
  assert.equal(view.leaf.tabHeaderEl.classes.size, 0);
});

test('folder moves persist nested rules, preserving exceptions, siblings and unrelated manual choices', async () => {
  const { plugin, view, views, vault } = await archiveFixture();
  await views[1].setState({ mode: 'preview' });
  await setImmediate();
  view.file.path = 'Notes/Old/a.md';
  vault.trigger('rename', new TFolder('Notes/Old'), 'Archive');
  await setImmediate();
  assert.deepEqual(plugin.saved.folderRules.map(r => r.path), ['Notes/Old/', 'Notes/Old/Drafts', 'Archive2']);
  assert.equal(views[1].mode, 'preview');
  await view.setState({ mode: 'source' });
  assert.equal(view.mode, 'preview');
  view.file.path = 'Notes/Old/Drafts/a.md';
  vault.trigger('rename', view.file, 'Notes/Old/a.md');
  await setImmediate();
  assert.equal(view.mode, 'source');
});

test('renaming a note preserves manual editing, moving it to another folder applies that rule', async () => {
  const { view, vault } = await archiveFixture();
  await view.setState({ file: 'Archive2/a.md', mode: 'preview' });
  await setImmediate();
  await view.setState({ mode: 'source' });
  await setImmediate();
  view.file.path = 'Archive2/b.md';
  vault.trigger('rename', view.file, 'Archive2/a.md');
  await setImmediate();
  assert.equal(view.mode, 'source');
  view.file.path = 'Archive/b.md';
  vault.trigger('rename', view.file, 'Archive2/b.md');
  await setImmediate();
  assert.equal(view.mode, 'preview');
  assert.ok(view.leaf.tabHeaderEl.classes.has('dynamic-lock-locked'));
});

test('switching to Canvas clears the tab lock and reusing the view leaves no guard after unload', async () => {
  const { view, views, plugin, workspace } = await archiveFixture();
  views.shift();
  workspace.trigger('layout-change');
  await setImmediate();
  assert.equal(view.leaf.tabHeaderEl.classes.size, 0);
  views.push(view);
  workspace.trigger('layout-change');
  await setImmediate();
  assert.ok(view.leaf.tabHeaderEl.classes.has('dynamic-lock-locked'));
  plugin.onunload();
  await view.setState({ mode: 'source' });
  assert.equal(view.mode, 'source');
});

test('unloading leaves a later plugin wrapper installed and deactivates our guard', async () => {
  const { view, plugin } = await archiveFixture();
  const previous = view.setState.bind(view);
  let calls = 0;
  view.setState = (...args) => { calls++; return previous(...args); };
  plugin.onunload();
  await view.setState({ mode: 'source' });
  assert.equal(calls, 1);
  assert.equal(view.mode, 'source');
});

for (const globalMode of ['auto', 'force-reading']) {
  test(`equivalent folder paths use the first rule in ${globalMode}`, async () => {
    const { view, plugin } = await archiveFixture();
    plugin.settings.globalMode = globalMode;
    plugin.settings.folderRules = [
      { path: 'Archive', mode: 'preview', locked: true },
      { path: 'Archive/', mode: 'source' },
    ];
    await plugin.saveSettings();
    await view.setState({ mode: 'source' });
    assert.equal(view.mode, 'preview');
    assert.ok(view.leaf.tabHeaderEl.classes.has('dynamic-lock-locked'));
    plugin.settings.folderRules.reverse();
    await plugin.saveSettings();
    await view.setState({ mode: 'source' });
    assert.equal(view.mode, 'source');
  });
}

test('days input commits only whole positive days and restores the last saved value on invalid input', async () => {
  const { plugin } = await fixture({ timeLockEnabled: true });
  const tab = plugin.settingTab;
  tab.display();
  const field = settingRows(tab).flatMap(row => row.controls).find(c => c.type === 'text');
  async function enter(value) {
    field.inputEl.value = value;
    await field.change?.(value);
    await field.inputEl.change?.();
    await setImmediate();
  }
  await enter('12');
  assert.equal(plugin.saved.timeLockDays, 12);
  for (const value of ['1.5', '2abc', '1e2', '0', '-3', '', '9007199254740992']) {
    await enter(value);
    assert.equal(plugin.saved.timeLockDays, 12);
    assert.equal(field.inputEl.value, '12');
  }
});

const autoHint = 'Click to set global mode to Locked.';

function reasonToggles(plugin) {
  const tab = plugin.settingTab;
  tab.display();
  const findToggle = name => settingRows(tab).find(row => row.name === name).controls[0];
  return [findToggle('Show rule in the status bar'), findToggle('Show lock reason on tabs'),
    findToggle('Show editing status on tabs'), findToggle('Show global mode in the status bar')];
}

test('hiding the status bar item preserves locks and restores the current mode and tooltip', async () => {
  const { plugin, view } = await archiveFixture();
  const [reason, , , visibility] = reasonToggles(plugin);
  const item = plugin.statusBarItem;
  assert.equal(visibility.value, true);
  assert.equal(item.hidden, false);
  await visibility.change(false);
  assert.equal(item.hidden, true);
  assert.equal(reason.disabled, true);
  assert.equal(plugin.saved.showStatusBar, false);
  assert.equal(plugin.saved.showStatusReason, true);
  await command(plugin, 'set-global-mode-editing');
  assert.equal(item.hidden, true);
  await view.setState({ mode: 'source' });
  assert.equal(view.mode, 'preview');
  assert.equal(view.leaf.tabHeaderEl.icon.renderedIcon, 'pencil-off');
  await visibility.change(true);
  assert.equal(reason.disabled, false);
  assert.equal(item.hidden, false);
  assert.equal(item.children.at(-1).text.trim(), 'Editing');
  assert.equal(item.tooltip, 'Locked by the Archive/ folder rule.\n\nClick to set global mode to Auto.');
});

test('a hidden status bar item stays hidden on startup and remembers a disabled tooltip', async () => {
  const { plugin } = await archiveFixture({ showStatusBar: false, showStatusReason: false });
  const [reason, , , visibility] = reasonToggles(plugin);
  assert.equal(plugin.statusBarItem.hidden, true);
  assert.equal(visibility.value, false);
  assert.equal(reason.disabled, true);
  await visibility.change(true);
  assert.equal(plugin.saved.showStatusBar, true);
  assert.equal(plugin.saved.showStatusReason, false);
  assert.equal(reason.disabled, false);
  assert.equal(plugin.statusBarItem.tooltip, autoHint);
});

test('hiding tab icons preserves read-only rules across tabs and manual modes on other notes', async () => {
  const { plugin, view, views, workspace } = await archiveFixture();
  const other = new MarkdownView(view.file, workspace);
  views.push(other);
  workspace.trigger('layout-change');
  await setImmediate();
  const editable = views[1];
  await editable.setState({ mode: 'preview' });
  await setImmediate();
  const [, reason, icons] = reasonToggles(plugin);
  assert.equal(icons.value, true);
  assert.equal(reason.disabled, false);
  const statusBefore = plugin.statusBarItem.tooltip;
  await icons.change(false);
  assert.equal(plugin.saved.showTabIcon, false);
  assert.equal(plugin.saved.showTabReason, true);
  assert.equal(reason.disabled, true);
  assert.equal(plugin.statusBarItem.tooltip, statusBefore);
  for (const tab of [view, other]) {
    assert.equal(tab.leaf.tabHeaderEl.icon, undefined);
    await tab.setState({ mode: 'source' });
    assert.equal(tab.mode, 'preview');
    assert.equal(notices.at(-1), 'Locked by the Archive/ folder rule.');
  }
  assert.equal(editable.mode, 'preview');
  await icons.change(true);
  assert.equal(reason.disabled, false);
  for (const tab of [view, other]) {
    assert.equal(tab.leaf.tabHeaderEl.icon.renderedIcon, 'pencil-off');
    assert.equal(tab.leaf.tabHeaderEl.icon.tooltip, 'Locked by the Archive/ folder rule.');
    assert.equal(tab.mode, 'preview');
  }
  assert.equal(editable.mode, 'preview');
});

test('reopening settings preserves the disabled tooltip preference and restores it with the icon', async () => {
  for (const enabled of [true, false]) {
    const { plugin } = await fixture({ showTabReason: enabled });
    const [, , icons] = reasonToggles(plugin);
    await icons.change(false);
    const { plugin: restored } = await fixture(plugin.saved);
    const [, reason, restoredIcons] = reasonToggles(restored);
    assert.equal(restoredIcons.value, false);
    assert.equal(reason.disabled, true);
    assert.equal(reason.value, enabled);
    await restoredIcons.change(true);
    assert.equal(reason.disabled, false);
    assert.equal(restored.saved.showTabReason, enabled);
  }
});

test('both explanations default on, persist independently and never disable the lock', async () => {
  const { plugin, view } = await archiveFixture();
  const [statusToggle, tabToggle] = reasonToggles(plugin);
  const header = view.leaf.tabHeaderEl;
  const status = plugin.statusBarItem;
  assert.equal(statusToggle.value, true);
  assert.equal(tabToggle.value, true);
  assert.equal(status.children.at(-1).text.trim(), 'Auto');
  const reason = 'Locked by the Archive/ folder rule.';
  assert.equal(status.tooltip, reason + '\n\n' + autoHint);
  assert.equal(header.icon.tooltip, reason);
  for (const [showStatus, showTab] of [[false, false], [true, false], [true, true], [false, true], [false, false]]) {
    await statusToggle.change(showStatus);
    await tabToggle.change(showTab);
    assert.equal(plugin.saved.showStatusReason, showStatus);
    assert.equal(plugin.saved.showTabReason, showTab);
    assert.equal(status.tooltip, showStatus ? reason + '\n\n' + autoHint : autoHint);
    assert.equal(header.icon.renderedIcon, 'pencil-off');
    assert.equal(header.icon.tooltip, showTab ? reason : undefined);
    assert.ok(header.classes.has('dynamic-lock-locked'));
    await view.setState({ mode: 'source' });
    assert.equal(view.mode, 'preview');
  }
});

test('loading saved preferences preserves explicit opt-outs and enables missing options', async () => {
  for (const saved of [{ showStatusReason: false }, { showTabReason: false },
    { showStatusReason: false, showTabReason: false }]) {
    const { plugin } = await fixture(saved);
    const [status, tab] = reasonToggles(plugin);
    assert.equal(status.value, saved.showStatusReason ?? true);
    assert.equal(tab.value, saved.showTabReason ?? true);
  }
});

test('tab reasons follow each note while the status bar follows only the active Markdown view', async () => {
  const { plugin, views, workspace, metadataCache, caches } = await fixture({
    showStatusReason: true, showTabReason: true,
    rules: [{ attribute: 'status', value: 'done', mode: 'preview', locked: true }],
    folderRules: [{ path: 'Docs/', mode: 'preview', locked: true }],
  });
  await views[0].setState({ file: 'Docs/test.md', mode: 'source' });
  await setImmediate();
  caches.set('two.md', { frontmatter: { status: 'done' } });
  metadataCache.trigger('changed', views[1].file);
  await setImmediate();
  const status = plugin.statusBarItem;
  const [first, second] = views.map(v => v.leaf.tabHeaderEl);
  assert.equal(first.icon.tooltip, 'Locked by the Docs/ folder rule.');
  assert.equal(second.icon.tooltip, 'Locked by the status = done rule.');
  assert.equal(status.tooltip, first.icon.tooltip + '\n\n' + autoHint);
  workspace.activeView = views[1];
  workspace.trigger('active-leaf-change');
  await setImmediate();
  assert.equal(status.tooltip, second.icon.tooltip + '\n\n' + autoHint);
  workspace.activeView = null;
  views.pop();
  workspace.trigger('active-leaf-change');
  await setImmediate();
  assert.equal(status.tooltip, autoHint);
  assert.equal(second.icon, undefined);
  plugin.onunload();
  assert.equal(first.icon, undefined);
});

test('Korean opening labels distinguish an editable reading rule from read-only', async () => {
  appLanguage = 'ko';
  try {
    const { plugin, views } = await fixture({
      folderRules: [{ path: '레퍼런스/', mode: 'preview' }],
    });
    const view = views[0];
    await view.setState({ file: '레퍼런스/하위 폴더/노트.md', mode: 'source' });
    await setImmediate();
    assert.equal(view.mode, 'preview');
    const hint = '\n\n클릭하면 전체 노트 열기 방식이 ‘항상 읽기’로 바뀝니다.';
    assert.equal(plugin.statusBarItem.tooltip, '이 노트에 ‘읽기로 열기’ 규칙이 적용되었습니다.\n폴더 경로 · 레퍼런스/' + hint);
    assert.equal(view.leaf.tabHeaderEl.icon, undefined);
    await view.setState({ mode: 'source' });
    await setImmediate();
    assert.equal(view.mode, 'source');

    plugin.settings.folderRules[0].locked = true;
    await plugin.saveSettings();
    await view.setState({ mode: 'source' });
    assert.equal(view.mode, 'preview');
    const reason = '이 노트는 폴더 규칙에 따라 읽기 전용입니다.\n폴더 경로 · 레퍼런스/';
    assert.equal(notices.at(-1), reason);
    assert.equal(view.leaf.tabHeaderEl.icon.tooltip, reason);
    assert.equal(plugin.statusBarItem.tooltip, reason + hint);
  } finally {
    appLanguage = 'en';
  }
});

test('Korean reasons show the winning lock rule even under global reading', async () => {
  appLanguage = 'ko';
  try {
    const { plugin, view, caches, metadataCache } = await archiveFixture();
    Object.assign(plugin.settings, { showTabReason: true, showStatusReason: true,
      rules: [{ attribute: 'status', value: 'done', mode: 'preview', locked: true }] });
    caches.set(view.file.path, { frontmatter: { status: 'done' } });
    await command(plugin, 'set-global-mode-reading');
    const header = view.leaf.tabHeaderEl;
    const reason = '이 노트는 속성 규칙에 따라 읽기 전용입니다.\n노트 속성 · status = done';
    assert.equal(header.icon.tooltip, reason);
    await view.setState({ mode: 'source' });
    assert.equal(notices.at(-1), reason);
    assert.equal(plugin.statusBarItem.tooltip, reason + '\n\n클릭하면 전체 노트 열기 방식이 ‘기본 편집’으로 바뀝니다.');
    caches.delete(view.file.path);
    metadataCache.trigger('changed', view.file);
    await setImmediate();
    assert.equal(header.icon.tooltip, '이 노트는 폴더 규칙에 따라 읽기 전용입니다.\n폴더 경로 · Archive/');
  } finally {
    appLanguage = 'en';
  }
});

test('changing tooltip preferences preserves manual modes and omits redundant details', async () => {
  const { plugin, views } = await fixture({
    showStatusReason: true, showTabReason: true,
    folderRules: [{ path: 'Docs', mode: 'preview' }],
  });
  const status = plugin.statusBarItem;
  assert.equal(status.tooltip, autoHint);
  await views[0].setState({ file: 'Docs/file.md', mode: 'source' });
  await setImmediate();
  assert.equal(status.tooltip, 'The Docs folder rule opened this note in Reading mode.\n\n' + autoHint);
  assert.equal(views[0].leaf.tabHeaderEl.icon, undefined);
  await views[0].setState({ mode: 'source' });
  await setImmediate();
  const [statusToggle, tabToggle] = reasonToggles(plugin);
  await statusToggle.change(false);
  await tabToggle.change(false);
  await statusToggle.change(true);
  assert.equal(views[0].mode, 'source');
  assert.equal(status.tooltip, autoHint);
  await command(plugin, 'set-global-mode-reading');
  assert.equal(status.tooltip, 'Click to set global mode to Editing.');
});

test('status tooltip explains age rules without adding a tab lock', async () => {
  const { plugin, views, metadataCache } = await fixture({
    showStatusReason: true, showTabReason: true, timeLockEnabled: true, timeLockMetric: 'mtime', timeLockDays: 1,
  });
  views[0].file.stat.mtime -= 2 * 86400000;
  metadataCache.trigger('changed', views[0].file);
  await setImmediate();
  assert.match(plugin.statusBarItem.tooltip, /last modified over a day ago/);
  assert.equal(views[0].leaf.tabHeaderEl.icon, undefined);
  plugin.settings.timeLockMetric = 'ctime';
  plugin.settings.timeLockDays = 30;
  views[0].file.stat.ctime -= 31 * 86400000;
  await plugin.saveSettings();
  assert.match(plugin.statusBarItem.tooltip, /created over 30 days ago/);
});

test('a missing property does not override a folder lock with a literal undefined rule', async () => {
  const { view, plugin, caches, metadataCache } = await archiveFixture();
  plugin.settings.rules = [{ attribute: 'status', value: 'undefined', mode: 'source' }];
  caches.set(view.file.path, { frontmatter: { title: 'Missing property' } });
  await plugin.saveSettings();
  await view.setState({ mode: 'source' });
  assert.equal(view.mode, 'preview');
  assert.equal(view.leaf.tabHeaderEl.icon.tooltip, 'Locked by the Archive/ folder rule.');

  caches.set(view.file.path, { frontmatter: { status: 'undefined' } });
  metadataCache.trigger('changed', view.file);
  await setImmediate();
  assert.equal(view.mode, 'source');
  assert.equal(view.leaf.tabHeaderEl.icon, undefined);
});

test('template tokens in property values and paths stay literal in both tooltips', async () => {
  const { plugin, views, caches, metadataCache } = await fixture({
    rules: [{ attribute: 'status', value: '{{mode}}', mode: 'preview', locked: true }],
    folderRules: [{ path: 'Archive/{{mode}}/', mode: 'preview', locked: true }],
  });
  const view = views[0];
  caches.set(view.file.path, { frontmatter: { status: '{{mode}}' } });
  metadataCache.trigger('changed', view.file);
  await setImmediate();
  const check = reason => {
    assert.equal(view.leaf.tabHeaderEl.icon.tooltip, reason);
    assert.equal(plugin.statusBarItem.tooltip, reason + '\n\n' + autoHint);
  };
  check('Locked by the status = {{mode}} rule.');
  await view.setState({ file: 'Archive/{{mode}}/Example.md', mode: 'preview' });
  await setImmediate();
  check('Locked by the Archive/{{mode}}/ folder rule.');
});

test('settings put rules first, explain priority, and leave an empty vault unchanged', async () => {
  appLanguage = 'ko';
  try {
    const { plugin } = await fixture();
    const before = structuredClone(plugin.saved);
    plugin.settingTab.display();
    const rows = settingRows(plugin.settingTab);
    assert.deepEqual(rows.filter(row => row.heading).map(row => row.name), ['내 규칙', '고급 설정', '표시 설정']);
    assert.match(rows[0].desc, /속성 → 폴더 → 기간/);
    assert.match(rows[0].desc, /읽기 전용/);
    assert.deepEqual(rows.slice(1, 4).map(row => row.name), ['속성별 규칙', '폴더별 규칙', '오래된 노트를 읽기로 열기']);
    assert.equal(rows.some(row => row.cls === 'dynamic-lock-rule'), false);
    assert.equal(plugin.settings.rules.length + plugin.settings.folderRules.length, 0);
    assert.deepEqual(plugin.saved, before);
    const mode = rows.find(row => row.name === '전체 노트 열기 방식');
    assert.deepEqual(Object.values(mode.controls[0].options), ['자동', '항상 읽기', '기본 편집']);
  } finally {
    appLanguage = 'en';
  }
});

test('settings apply the global mode to open panes and track commands without replacing the Auto preference', async () => {
  const { plugin, views } = await fixture({ defaultMode: 'source' });
  const tab = plugin.settingTab;
  tab.display();
  const find = name => settingRows(tab).find(row => row.name === name);
  const mode = find('Global mode');
  const fallback = find('Default mode');
  const [dropdown] = mode.controls;
  const [preference] = fallback.controls;
  assert.equal(preference.disabled, false);
  await dropdown.change('force-reading');
  assert.equal(plugin.saved.globalMode, 'force-reading');
  assert.deepEqual(views.map(view => view.mode), ['preview', 'preview']);
  assert.equal(plugin.statusBarItem.children.at(-1).text.trim(), 'Locked');
  assert.equal(preference.disabled, true);
  assert.match(fallback.desc, /only in Auto/);
  await preference.change('preview');
  assert.equal(plugin.settings.defaultMode, 'source');

  await command(plugin, 'set-global-mode-editing');
  assert.equal(dropdown.value, 'force-editing');
  assert.equal(preference.disabled, true);
  assert.match(mode.desc, /unmatched notes in Editing/);
  await command(plugin, 'set-global-mode-auto');
  assert.equal(dropdown.value, 'auto');
  assert.equal(preference.disabled, false);
  assert.equal(preference.value, 'source');
  assert.equal(plugin.saved.defaultMode, 'source');
  await preference.change('preview');
  assert.equal(plugin.saved.defaultMode, 'preview');
  assert.deepEqual(views.map(view => view.mode), ['preview', 'preview']);
});

test('property and folder controls save conditions, clear read-only in Editing and delete only the selected rule', async () => {
  const { plugin } = await fixture({ rules: [{ attribute: 'status', value: 'done', mode: 'preview', keepReading: true }] });
  const tab = plugin.settingTab;
  tab.display();
  const add = name => settingRows(tab).find(row => row.name === name).controls[0].click();
  const controls = index => settingRows(tab).filter(row => row.cls === 'dynamic-lock-rule')[index].controls;
  const control = (index, type) => controls(index).find(item => item.type === type);
  assert.equal(control(0, 'toggle').value, true);
  await control(0, 'dropdown').change('source');
  assert.equal(control(0, 'toggle'), undefined);
  await control(0, 'dropdown').change('preview');
  assert.equal(control(0, 'toggle').value, false);
  assert.equal(plugin.saved.rules[0].keepReading, false);

  await add('Property rules');
  await controls(1)[0].change('type');
  await controls(1)[1].change('hub');
  await control(1, 'toggle').change(true);
  assert.deepEqual(plugin.saved.rules[1], { attribute: 'type', value: 'hub', mode: 'preview', locked: true });
  await add('Folder rules');
  await controls(2)[0].change('Archive/');
  await control(2, 'toggle').change(true);
  await control(2, 'dropdown').change('source');
  assert.equal(plugin.saved.folderRules[0].locked, false);
  assert.equal(plugin.saved.folderRules[0].path, 'Archive/');
  await control(1, 'extra').click();
  assert.deepEqual(plugin.saved.rules.map(rule => rule.attribute), ['status']);
  await control(1, 'extra').click();
  assert.deepEqual(plugin.saved.folderRules, []);
  assert.equal(plugin.saved.rules.length, 1);
});

test('each group starts with its parent and keeps the header when its list becomes empty', async () => {
  const { plugin } = await fixture({
    rules: [{ attribute: 'status', value: 'done', mode: 'preview' }],
    folderRules: [{ path: 'Archive/', mode: 'preview' }, { path: 'Drafts/', mode: 'source' }],
    timeLockEnabled: true,
  });
  const tab = plugin.settingTab;
  tab.display();
  const groups = () => {
    const items = tab.containerEl.children;
    const result = {};
    for (const group of items) {
      if (group.role !== 'group') continue;
      const parent = group.children[0].name;
      assert.equal(group['aria-label'], parent);
      assert.ok(!result[parent]);
      result[parent] = group.children.slice(1);
    }
    return result;
  };
  const initial = groups();
  assert.deepEqual(Object.keys(initial), [
    'Property rules', 'Folder rules', 'Open older notes in Reading', 'Global mode',
    'Show global mode in the status bar', 'Show editing status on tabs',
  ]);
  assert.equal(initial['Property rules'].length, 1);
  assert.deepEqual(initial['Folder rules'].map(row => row.controls[0].value), ['Archive/', 'Drafts/']);
  assert.deepEqual(initial['Open older notes in Reading'].map(row => row.name), ['Measure from', 'Age in days']);
  assert.equal(initial['Global mode'][0].name, 'Default mode');
  assert.equal(initial['Show global mode in the status bar'][0].name, 'Show rule in the status bar');
  assert.equal(initial['Show editing status on tabs'][0].name, 'Show lock reason on tabs');
  await initial['Property rules'][0].controls.at(-1).click();
  assert.deepEqual(groups()['Property rules'], []);
  const header = settingRows(tab).find(row => row.name === 'Property rules');
  await header.controls[0].click();
  assert.equal(groups()['Property rules'].length, 1);
  await groups()['Folder rules'][1].controls.at(-1).click();
  assert.equal(groups()['Folder rules'].length, 1);
  await settingRows(tab).find(row => row.name === 'Open older notes in Reading').controls[0].change(false);
  assert.deepEqual(groups()['Open older notes in Reading'], []);
});

test('the default mode stays disabled through a global save and slow view refresh', async () => {
  const { plugin, views } = await fixture({ defaultMode: 'source' });
  const tab = plugin.settingTab;
  tab.display();
  const field = name => settingRows(tab).find(row => row.name === name).controls[0];
  const write = deferred();
  const refresh = deferred();
  const save = plugin.saveData.bind(plugin);
  plugin.saveData = async data => { await write.promise; await save(data); };
  views[0].delay = refresh.promise;
  const pending = field('Global mode').change('force-reading');
  assert.equal(field('Default mode').disabled, true);
  tab.display();
  assert.equal(field('Default mode').disabled, true);
  write.release();
  await setImmediate();
  assert.equal(plugin.saved.globalMode, 'force-reading');
  const fallback = field('Default mode');
  assert.equal(fallback.disabled, true);
  // A change event can already be in flight when the field is disabled.
  fallback.setValue('preview');
  await fallback.change('preview');
  assert.equal(fallback.value, 'source');
  refresh.release();
  await pending;
  await command(plugin, 'set-global-mode-auto');
  assert.equal(field('Default mode').disabled, false);
  assert.equal(field('Default mode').value, 'source');
  assert.equal(plugin.saved.defaultMode, 'source');
  assert.equal(views[0].mode, 'source');
});

test('failed mode changes restore both selectors, leave views alone and never announce success', async t => {
  const { plugin, views } = await fixture({ defaultMode: 'source', globalMode: 'auto' });
  const tab = plugin.settingTab;
  tab.display();
  const field = name => settingRows(tab).find(row => row.name === name).controls[0];
  const start = notices.length;
  t.mock.method(context.console, 'error', () => {});
  plugin.saveData = async () => { throw new Error('Disk full'); };
  const mode = field('Global mode');
  mode.setValue('force-reading');
  await mode.change('force-reading');
  await command(plugin, 'set-global-mode-reading');
  assert.equal(field('Global mode').value, 'auto');
  assert.equal(field('Default mode').disabled, false);
  assert.equal(field('Default mode').value, 'source');
  assert.equal(plugin.settings.globalMode, 'auto');
  assert.equal(plugin.statusBarItem.children.at(-1).text.trim(), 'Auto');
  assert.equal(plugin.saved.globalMode, 'auto');
  assert.deepEqual(views.map(view => view.mode), ['source', 'source']);
  assert.equal(notices.length, start + 2);
  for (const message of notices.slice(start)) assert.match(message, /could not save/i);
});

test('a pending or failed unlock cannot enable editing or leak into a queued display preference', async t => {
  const { plugin, view } = await archiveFixture();
  const tab = plugin.settingTab;
  tab.display();
  const firstRule = () => settingRows(tab).find(row => row.cls === 'dynamic-lock-rule');
  const toggle = () => firstRule().controls.find(c => c.type === 'toggle');
  const save = plugin.saveData.bind(plugin);
  t.mock.method(context.console, 'error', () => {});
  let reject;
  const blocked = new Promise((_, fail) => { reject = fail; });
  let writes = 0;
  plugin.saveData = data => ++writes === 1 ? blocked : save(data);
  const unlock = toggle().change(false);
  const display = settingRows(tab).find(row => row.name === 'Show rule in the status bar').controls[0].change(false);
  await setImmediate();
  await view.setState({ mode: 'source' });
  const during = view.mode;
  reject(new Error('Disk full'));
  await Promise.all([unlock, display]);
  assert.equal(during, 'preview');
  await view.setState({ mode: 'source' });
  assert.equal(view.mode, 'preview');
  assert.equal(toggle().value, true);
  assert.equal(plugin.settings.folderRules[0].locked, true);
  assert.equal(plugin.saved.folderRules[0].locked, true);
  assert.equal(plugin.saved.showStatusReason, false);
  assert.equal(settingRows(tab).find(row => row.name === 'Show rule in the status bar').controls[0].value, false);
  assert.equal(writes, 2);
});

test('failed rule changes restore the saved list, mode, lock and text before another save', async t => {
  const { plugin, view, caches, metadataCache } = await archiveFixture({
    rules: [{ attribute: 'status', value: 'done', mode: 'preview', locked: true }],
  });
  caches.set(view.file.path, { frontmatter: { status: 'done' } });
  metadataCache.trigger('changed', view.file);
  await setImmediate();
  t.mock.method(context.console, 'error', () => {});
  const tab = plugin.settingTab;
  tab.display();
  const rows = () => settingRows(tab).filter(row => row.cls === 'dynamic-lock-rule');
  const control = type => rows()[0].controls.find(c => c.type === type);
  const save = plugin.saveData;
  plugin.saveData = async () => { throw new Error('Disk full'); };
  await control('toggle').change(false);
  await control('dropdown').change('source');
  await control('text').change('type');
  await control('extra').click();
  await settingRows(tab).find(row => row.name === 'Property rules').controls[0].click();
  assert.equal(rows().length, 4);
  assert.equal(control('text').value, 'status');
  assert.equal(control('dropdown').value, 'preview');
  assert.equal(control('toggle').value, true);
  plugin.saveData = save;
  await command(plugin, 'set-global-mode-editing');
  assert.deepEqual(plugin.saved.rules, [{ attribute: 'status', value: 'done', mode: 'preview', locked: true }]);
});

test('folder moves follow in-flight and queued path edits without losing the lock', async () => {
  const { plugin, view, vault } = await archiveFixture();
  const tab = plugin.settingTab;
  tab.display();
  const path = settingRows(tab).find(row => row.cls === 'dynamic-lock-rule').controls[0];
  const write = deferred();
  const save = plugin.saveData.bind(plugin);
  plugin.saveData = async data => { await write.promise; await save(data); };
  const first = path.change('Archive');
  await setImmediate();
  const second = path.change('Archive/');
  for (const [from, to] of [['Archive', 'Moved'], ['Moved', 'Books/Old']]) {
    view.file.path = to + '/a.md';
    vault.trigger('rename', new TFolder(to), from);
    await setImmediate();
    assert.equal(path.inputEl.value, to + '/');
    assert.equal(view.mode, 'preview');
  }
  write.release();
  await Promise.all([first, second]);
  await setImmediate();
  assert.equal(plugin.settings.folderRules[0].path, 'Books/Old/');
  assert.equal(plugin.saved.folderRules[0].path, path.inputEl.value);
  await view.setState({ mode: 'source' });
  assert.equal(view.mode, 'preview');
  assert.equal(view.leaf.tabHeaderEl.icon.tooltip, 'Locked by the Books/Old/ folder rule.');
});

test('a move also updates a newly selected folder while its first save is pending', async () => {
  const { plugin, vault } = await archiveFixture();
  plugin.settingTab.display();
  const path = settingRows(plugin.settingTab).find(row => row.cls === 'dynamic-lock-rule').controls[0];
  const write = deferred();
  const save = plugin.saveData.bind(plugin);
  plugin.saveData = async data => { await write.promise; await save(data); };
  path.inputEl.value = 'Notes/Work/';
  const pending = path.change(path.inputEl.value);
  await setImmediate();
  vault.trigger('rename', new TFolder('Files'), 'Notes');
  write.release();
  await pending;
  await setImmediate();
  assert.equal(plugin.settings.folderRules[0].path, 'Files/Work/');
  assert.equal(plugin.saved.folderRules[0].path, 'Files/Work/');
  assert.equal(path.inputEl.value, 'Files/Work/');
});

test('an open settings tab tracks renamed parent folders without replacing unrelated inputs', async () => {
  const { plugin, vault } = await archiveFixture();
  const tab = plugin.settingTab;
  tab.display();
  tab.containerEl.scrollTop = 230;
  const fields = () => settingRows(tab).filter(row => row.cls === 'dynamic-lock-rule').map(row => row.controls[0]);
  const other = fields()[2];
  other.inputEl.value = 'Archive2/unfinished';
  vault.trigger('rename', new TFolder('Notes/Old'), 'Archive');
  await setImmediate();
  assert.deepEqual(fields().map(field => field.inputEl.value), ['Notes/Old/', 'Notes/Old/Drafts', 'Archive2/unfinished']);
  assert.equal(fields()[2], other);
  assert.equal(tab.containerEl.scrollTop, 230);
  tab.hide();
  vault.trigger('rename', new TFolder('New'), 'Notes/Old');
  await setImmediate();
  tab.display();
  assert.deepEqual(fields().map(field => field.inputEl.value), ['New/', 'New/Drafts', 'Archive2']);
});

test('rename failures keep the moved folder locked, warn and persist the path on recovery', async t => {
  const { plugin, view, vault } = await archiveFixture();
  const tab = plugin.settingTab;
  tab.display();
  const save = plugin.saveData;
  t.mock.method(context.console, 'error', () => {});
  plugin.saveData = async () => { throw new Error('Disk full'); };
  view.file.path = 'Moved/a.md';
  vault.trigger('rename', new TFolder('Moved'), 'Archive');
  await setImmediate();
  assert.match(notices.at(-1), /could not save the new folder path/i);
  assert.equal(settingRows(tab).find(row => row.cls === 'dynamic-lock-rule').controls[0].inputEl.value, 'Moved/');
  assert.equal(plugin.saved.folderRules[0].path, 'Archive/');
  await view.setState({ mode: 'source' });
  assert.equal(view.mode, 'preview');
  plugin.saveData = save;
  await command(plugin, 'set-global-mode-auto');
  assert.equal(plugin.saved.folderRules[0].path, 'Moved/');
});

test('a fresh plugin bundle waits for the previous vault writes before loading settings', async () => {
  const { plugin } = await archiveFixture();
  const write = deferred();
  const calls = [];
  let disk = structuredClone(plugin.saved);
  plugin.saveData = async data => {
    await write.promise;
    calls.push('old');
    disk = structuredClone(data);
  };
  const [status, reason, icons] = reasonToggles(plugin);
  const edits = [status.change(false), reason.change(false), icons.change(false)];
  await setImmediate();
  plugin.onunload();
  for (const event of plugin.events) event.off();

  const fresh = { ...context, module: { exports: {} } };
  vm.runInNewContext(outputFiles[0].text, fresh);
  const next = new fresh.module.exports.default();
  next.app = plugin.app;
  next.loadData = async () => { calls.push('read'); return structuredClone(disk); };
  next.saveData = async data => { calls.push('new'); disk = structuredClone(data); };
  const loading = next.onload();
  await setImmediate();
  assert.deepEqual(calls, []);
  write.release();
  await Promise.all([...edits, loading]);
  next.settingTab.display();
  const row = settingRows(next.settingTab).find(item => item.cls === 'dynamic-lock-rule');
  await row.controls.find(control => control.type === 'toggle').change(false);
  await status.change(true);
  assert.deepEqual(calls, ['old', 'old', 'old', 'read', 'new']);
  assert.equal(disk.folderRules[0].locked, false);
  assert.equal(disk.showStatusReason, false);
  assert.equal(disk.showTabReason, false);
  assert.equal(disk.showTabIcon, false);
  assert.deepEqual(disk, structuredClone(next.settings));
});

test('a failed write at unload only delays the same vault and leaves its last saved mode intact', async t => {
  const { plugin } = await fixture({ globalMode: 'auto' });
  t.mock.method(context.console, 'error', () => {});
  const write = deferred();
  plugin.saveData = async () => { await write.promise; throw new Error('Disk full'); };
  const start = notices.length;
  const pending = plugin.setGlobalMode('force-reading');
  await setImmediate();
  plugin.onunload();
  for (const event of plugin.events) event.off();
  const next = new DynamicLockPlugin();
  next.app = plugin.app;
  next.saved = plugin.saved;
  const loading = next.onload();
  const other = await fixture({ globalMode: 'force-editing' });
  assert.equal(other.plugin.settings.globalMode, 'force-editing');
  assert.equal(next.settingTab, undefined);
  write.release();
  await Promise.all([pending, loading]);
  assert.equal(next.settings.globalMode, 'auto');
  assert.equal(notices.length, start);
  await next.setGlobalMode('force-editing', false);
  assert.equal(next.saved.globalMode, 'force-editing');
});

test('repeated mode requests only announce the final successful choice after a failed write', async t => {
  const { plugin } = await fixture({ globalMode: 'auto' });
  const tab = plugin.settingTab;
  tab.display();
  const save = plugin.saveData.bind(plugin);
  t.mock.method(context.console, 'error', () => {});
  let writes = 0;
  plugin.saveData = async data => {
    if (++writes === 1) throw new Error('Disk full');
    await save(data);
  };
  const start = notices.length;
  await Promise.all([
    command(plugin, 'set-global-mode-reading'),
    command(plugin, 'set-global-mode-editing'),
    command(plugin, 'set-global-mode-reading'),
  ]);
  assert.equal(plugin.saved.globalMode, 'force-reading');
  assert.deepEqual(notices.slice(start), [
    'Could not save the change. Your previous settings are still in effect.',
    'Dynamic Lock: Switched to reading mode',
  ]);
  assert.equal(settingRows(tab).find(row => row.name === 'Global mode').controls[0].value, 'force-reading');
});
