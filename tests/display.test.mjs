import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { archiveFixture, command, displayControls, fixture, MarkdownView } from './helpers/obsidian-mock.mjs';

const autoHint = 'Click to set global mode to Locked.';

test('hiding the status bar item preserves locks and restores the current mode and tooltip', async () => {
  const { plugin, view } = await archiveFixture();
  const { showStatusReason: reason, showStatusBar: visibility } = displayControls(plugin);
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

test('hiding tab icons preserves read-only rules across tabs and manual modes on other notes', async () => {
  const { plugin, view, views, workspace, notices } = await archiveFixture();
  const other = new MarkdownView(view.file, workspace);
  views.push(other);
  workspace.trigger('layout-change');
  await setImmediate();
  const editable = views[1];
  await editable.setState({ mode: 'preview' });
  await setImmediate();
  const { showTabReason: reason, showTabIcon: icons } = displayControls(plugin);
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

for (const [visibility, reason] of [['showStatusBar', 'showStatusReason'], ['showTabIcon', 'showTabReason']]) {
  test(`${visibility} remembers ${reason} across reloads`, async () => {
    for (const enabled of [true, false]) {
      const { plugin } = await archiveFixture({ [reason]: enabled });
      const controls = displayControls(plugin);
      const status = visibility === 'showStatusBar';
      assert.equal(controls[reason].value, enabled);
      assert.equal(controls[status ? 'showTabReason' : 'showStatusReason'].value, true);
      await controls[visibility].change(false);

      const { plugin: restored, view } = await archiveFixture(plugin.saved);
      const reopened = displayControls(restored);
      const toggle = reopened[visibility];
      const tooltip = reopened[reason];
      assert.equal(toggle.value, false);
      assert.equal(tooltip.disabled, true);
      assert.equal(tooltip.value, enabled);
      if (status) assert.equal(restored.statusBarItem.hidden, true);
      else assert.equal(view.leaf.tabHeaderEl.icon, undefined);
      await toggle.change(true);
      assert.equal(tooltip.disabled, false);
      assert.equal(restored.saved[visibility], true);
      assert.equal(restored.saved[reason], enabled);
      const text = status ? restored.statusBarItem.tooltip : view.leaf.tabHeaderEl.icon.tooltip;
      assert.equal(text?.includes('Archive/') ?? false, enabled);
    }
  });
}

test('tooltip settings start enabled and change independently without unlocking the note', async () => {
  const { plugin, view } = await archiveFixture();
  const { showStatusReason, showTabReason } = displayControls(plugin);
  const header = view.leaf.tabHeaderEl;
  const reason = 'Locked by the Archive/ folder rule.';
  assert.equal(showStatusReason.value, true);
  assert.equal(showTabReason.value, true);
  assert.equal(header.icon.tooltip, reason);
  for (const [toggle, status, tab] of [
    [showStatusReason, false, true],
    [showTabReason, false, false],
    [showStatusReason, true, false],
    [showTabReason, true, true],
  ]) {
    await toggle.change(!toggle.value);
    assert.equal(plugin.saved.showStatusReason, status);
    assert.equal(plugin.saved.showTabReason, tab);
    assert.equal(plugin.statusBarItem.tooltip, status ? reason + '\n\n' + autoHint : autoHint);
    assert.equal(header.icon.tooltip, tab ? reason : undefined);
    assert.equal(header.icon.renderedIcon, 'pencil-off');
    await view.setState({ mode: 'source' });
    assert.equal(view.mode, 'preview');
  }
});

test('tab reasons follow each note while the status bar follows only the active Markdown view', async () => {
  const { plugin, views, workspace, metadataCache, caches } = await fixture({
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
  plugin.unload();
  assert.equal(first.icon, undefined);
});

test('changing tooltip preferences preserves manual modes and omits redundant details', async () => {
  const { plugin, views } = await fixture({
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
  const { showStatusReason, showTabReason } = displayControls(plugin);
  await showStatusReason.change(false);
  await showTabReason.change(false);
  await showStatusReason.change(true);
  assert.equal(views[0].mode, 'source');
  assert.equal(status.tooltip, autoHint);
  await command(plugin, 'set-global-mode-reading');
  assert.equal(status.tooltip, 'Click to set global mode to Editing.');
});

test('status tooltip explains age rules without adding a tab lock', async () => {
  const { plugin, views, metadataCache } = await fixture({
    timeLockEnabled: true, timeLockMetric: 'mtime', timeLockDays: 1,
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
