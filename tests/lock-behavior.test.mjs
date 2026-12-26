import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { archiveFixture, command, deferred, fixture, MarkdownView, TFolder } from './helpers/obsidian-mock.mjs';

test('global modes apply to all panes on load and command, but allow manual changes', async () => {
  const { plugin, views, workspace } = await fixture({ globalMode: 'force-reading' });
  assert.deepEqual(views.map(view => view.mode), ['preview', 'preview']);
  for (const [manual, id] of [['source', 'set-global-mode-editing'], ['preview', 'set-global-mode-reading']]) {
    await views[1].setState({ mode: manual });
    await setImmediate();
    workspace.trigger('active-leaf-change');
    workspace.trigger('file-open', views[1].file);
    await setImmediate();
    assert.equal(views[1].mode, manual);
    await command(plugin, id);
    assert.deepEqual(views.map(view => view.mode), [manual, manual]);
  }
});

test('a metadata change alone updates all panes of the matching file, including inactive panes', async () => {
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

test('saving a folder reading rule overrides global editing for matching files', async () => {
  const { plugin, views } = await fixture();
  views[1].file.path = 'Archive/two.md';
  plugin.settings.folderRules = [{ path: 'Archive', mode: 'preview' }];
  await plugin.saveSettings();
  assert.equal(views[1].mode, 'preview');
  await command(plugin, 'set-global-mode-editing');
  assert.deepEqual(views.map(view => view.mode), ['source', 'preview']);
});

test('explicit file lock blocks manual editing and explains the matching rule', async () => {
  const { plugin, views, caches, notices } = await fixture({ rules: [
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

test('overlapping updates serialize per view and finish with the latest setting', async () => {
  const { plugin, views } = await fixture();
  const { promise, release } = deferred();
  views[0].delay = promise;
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

test('unload removes the lock and its icon even with a queued layout update', async () => {
  const { plugin, views, caches, workspace } = await fixture({ rules: [
    { attribute: 'status', value: 'done', mode: 'preview', keepReading: true },
  ] });
  caches.set('one.md', { frontmatter: { status: 'done' } });
  await plugin.saveSettings();
  const header = views[0].leaf.tabHeaderEl;
  assert.ok(header.icon);
  workspace.trigger('layout-change');
  plugin.unload();
  await setImmediate();
  assert.equal(header.icon, undefined);
  assert.equal(header.classes.size, 0);
  await views[0].setState({ mode: 'source' });
  assert.equal(views[0].mode, 'source');
});

test('a locked note blocks editing itself but allows same-tab navigation with an explicit editing mode', async () => {
  const { view, notices } = await archiveFixture();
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
  const { views: [view], vault } = await fixture({ folderRules: [
    { path: 'Archive2', mode: 'preview' },
    { path: 'Archive', mode: 'preview', locked: true },
  ] });
  view.file.path = 'Archive2/a.md';
  vault.trigger('rename', view.file, 'one.md');
  await setImmediate();
  assert.equal(view.mode, 'preview');
  assert.equal(view.leaf.tabHeaderEl.icon, undefined);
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
  plugin.unload();
  await view.setState({ mode: 'source' });
  assert.equal(view.mode, 'source');
});

test('unloading leaves a later plugin wrapper installed and deactivates our guard', async () => {
  const { view, plugin } = await archiveFixture();
  const previous = view.setState.bind(view);
  let calls = 0;
  view.setState = (...args) => { calls++; return previous(...args); };
  plugin.unload();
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
