import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import {
  archiveFixture, command, createPlugin, deferred, displayControls, fixture, ruleRows, settingControl, TFolder,
} from './helpers/obsidian-mock.mjs';

function delayWrites(plugin) {
  const write = deferred();
  const save = plugin.saveData.bind(plugin);
  plugin.saveData = async data => { await write.promise; await save(data); };
  return write;
}

test('the default mode stays disabled through a global save and slow view refresh', async () => {
  const { plugin, views } = await fixture({ defaultMode: 'source' });
  const tab = plugin.settingTab;
  tab.display();
  const write = delayWrites(plugin);
  const refresh = deferred();
  views[0].delay = refresh.promise;
  const pending = settingControl(tab, 'Global mode').change('force-reading');
  assert.equal(settingControl(tab, 'Default mode').disabled, true);
  tab.display();
  assert.equal(settingControl(tab, 'Default mode').disabled, true);
  write.release();
  await setImmediate();
  assert.equal(plugin.saved.globalMode, 'force-reading');
  const fallback = settingControl(tab, 'Default mode');
  assert.equal(fallback.disabled, true);
  // A change event can already be in flight when the field is disabled.
  await fallback.change('preview');
  assert.equal(fallback.value, 'source');
  refresh.release();
  await pending;
  await command(plugin, 'set-global-mode-auto');
  assert.equal(settingControl(tab, 'Default mode').disabled, false);
  assert.equal(settingControl(tab, 'Default mode').value, 'source');
  assert.equal(plugin.saved.defaultMode, 'source');
  assert.equal(views[0].mode, 'source');
});

test('failed mode changes restore both selectors, leave views alone and never announce success', async t => {
  const { plugin, notices, logger, views } = await fixture({ defaultMode: 'source', globalMode: 'auto' });
  const tab = plugin.settingTab;
  tab.display();
  t.mock.method(logger, 'error', () => {});
  plugin.saveData = async () => { throw new Error('Disk full'); };
  const mode = settingControl(tab, 'Global mode');
  await mode.change('force-reading');
  await command(plugin, 'set-global-mode-reading');
  assert.equal(settingControl(tab, 'Global mode').value, 'auto');
  assert.equal(settingControl(tab, 'Default mode').disabled, false);
  assert.equal(settingControl(tab, 'Default mode').value, 'source');
  assert.equal(plugin.settings.globalMode, 'auto');
  assert.equal(plugin.statusBarItem.children.at(-1).text.trim(), 'Auto');
  assert.equal(plugin.saved.globalMode, 'auto');
  assert.deepEqual(views.map(view => view.mode), ['source', 'source']);
  assert.equal(notices.length, 2);
  for (const message of notices) assert.match(message, /could not save/i);
});

test('a pending or failed unlock cannot enable editing or leak into a queued display preference', async t => {
  const { plugin, logger, view } = await archiveFixture();
  const tab = plugin.settingTab;
  tab.display();
  const toggle = () => ruleRows(tab)[0].controls.find(c => c.type === 'toggle');
  const save = plugin.saveData.bind(plugin);
  t.mock.method(logger, 'error', () => {});
  let reject;
  const blocked = new Promise((_, fail) => { reject = fail; });
  let writes = 0;
  plugin.saveData = data => ++writes === 1 ? blocked : save(data);
  const unlock = toggle().change(false);
  const display = settingControl(tab, 'Show rule in the status bar').change(false);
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
  assert.equal(settingControl(tab, 'Show rule in the status bar').value, false);
  assert.equal(writes, 2);
});

test('failed rule changes restore the saved list, mode, lock and text before another save', async t => {
  const { plugin, logger, view, caches, metadataCache } = await archiveFixture({
    rules: [{ attribute: 'status', value: 'done', mode: 'preview', locked: true }],
  });
  caches.set(view.file.path, { frontmatter: { status: 'done' } });
  metadataCache.trigger('changed', view.file);
  await setImmediate();
  t.mock.method(logger, 'error', () => {});
  const tab = plugin.settingTab;
  tab.display();
  const control = type => ruleRows(tab)[0].controls.find(c => c.type === type);
  const save = plugin.saveData;
  plugin.saveData = async () => { throw new Error('Disk full'); };
  await control('toggle').change(false);
  await control('dropdown').change('source');
  await control('text').change('type');
  await control('extra').click();
  await settingControl(tab, 'Property rules').click();
  assert.equal(ruleRows(tab).length, 4);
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
  const path = ruleRows(tab)[0].controls[0];
  const write = delayWrites(plugin);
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
  const path = ruleRows(plugin.settingTab)[0].controls[0];
  const write = delayWrites(plugin);
  const pending = path.change('Notes/Work/');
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
  const fields = () => ruleRows(tab).map(row => row.controls[0]);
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
  const { plugin, notices, logger, view, vault } = await archiveFixture();
  const tab = plugin.settingTab;
  tab.display();
  const save = plugin.saveData;
  t.mock.method(logger, 'error', () => {});
  plugin.saveData = async () => { throw new Error('Disk full'); };
  view.file.path = 'Moved/a.md';
  vault.trigger('rename', new TFolder('Moved'), 'Archive');
  await setImmediate();
  assert.match(notices.at(-1), /could not save the new folder path/i);
  assert.equal(ruleRows(tab)[0].controls[0].inputEl.value, 'Moved/');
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
  const { showStatusReason, showTabReason, showTabIcon } = displayControls(plugin);
  const edits = [showStatusReason.change(false), showTabReason.change(false), showTabIcon.change(false)];
  await setImmediate();
  plugin.unload();

  const { plugin: next } = createPlugin();
  next.app = plugin.app;
  next.loadData = async () => { calls.push('read'); return structuredClone(disk); };
  next.saveData = async data => { calls.push('new'); disk = structuredClone(data); };
  const loading = next.onload();
  await setImmediate();
  assert.deepEqual(calls, []);
  write.release();
  await Promise.all([...edits, loading]);
  next.settingTab.display();
  const row = ruleRows(next.settingTab)[0];
  await row.controls.find(control => control.type === 'toggle').change(false);
  await showStatusReason.change(true);
  assert.deepEqual(calls, ['old', 'old', 'old', 'read', 'new']);
  assert.equal(disk.folderRules[0].locked, false);
  assert.equal(disk.showStatusReason, false);
  assert.equal(disk.showTabReason, false);
  assert.equal(disk.showTabIcon, false);
  assert.deepEqual(disk, structuredClone(next.settings));
});

test('a failed write at unload only delays the same vault and leaves its last saved mode intact', async t => {
  const { plugin, notices, logger } = await fixture({ globalMode: 'auto' });
  t.mock.method(logger, 'error', () => {});
  const write = deferred();
  plugin.saveData = async () => { await write.promise; throw new Error('Disk full'); };
  const pending = plugin.setGlobalMode('force-reading');
  await setImmediate();
  plugin.unload();
  const { plugin: next } = createPlugin();
  next.app = plugin.app;
  next.saved = plugin.saved;
  const loading = next.onload();
  const other = await fixture({ globalMode: 'force-editing' });
  assert.equal(other.plugin.settings.globalMode, 'force-editing');
  assert.equal(next.settingTab, undefined);
  write.release();
  await Promise.all([pending, loading]);
  assert.equal(next.settings.globalMode, 'auto');
  assert.equal(notices.length, 0);
  await next.setGlobalMode('force-editing', false);
  assert.equal(next.saved.globalMode, 'force-editing');
});

test('repeated mode requests only announce the final successful choice after a failed write', async t => {
  const { plugin, notices, logger } = await fixture({ globalMode: 'auto' });
  const tab = plugin.settingTab;
  tab.display();
  const save = plugin.saveData.bind(plugin);
  t.mock.method(logger, 'error', () => {});
  let writes = 0;
  plugin.saveData = async data => {
    if (++writes === 1) throw new Error('Disk full');
    await save(data);
  };
  await Promise.all([
    command(plugin, 'set-global-mode-reading'),
    command(plugin, 'set-global-mode-editing'),
    command(plugin, 'set-global-mode-reading'),
  ]);
  assert.equal(plugin.saved.globalMode, 'force-reading');
  assert.deepEqual(notices, [
    'Could not save the change. Your previous settings are still in effect.',
    'Dynamic Lock: Switched to reading mode',
  ]);
  assert.equal(settingControl(tab, 'Global mode').value, 'force-reading');
});
