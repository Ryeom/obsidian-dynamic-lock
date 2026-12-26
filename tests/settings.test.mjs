import assert from 'node:assert/strict';
import { test } from 'node:test';
import { command, fixture, ruleRows, settingControl, settingRows } from './helpers/obsidian-mock.mjs';

test('days input commits only whole positive days and restores the last saved value on invalid input', async () => {
  const { plugin } = await fixture({ timeLockEnabled: true });
  const tab = plugin.settingTab;
  tab.display();
  const field = settingControl(tab, 'Age in days');
  async function enter(value) {
    field.inputEl.value = value;
    await field.inputEl.change();
  }
  await enter('12');
  assert.equal(plugin.saved.timeLockDays, 12);
  for (const value of ['1.5', '2abc', '1e2', '0', '-3', '', '9007199254740992']) {
    await enter(value);
    assert.equal(plugin.saved.timeLockDays, 12);
    assert.equal(field.inputEl.value, '12');
  }
});

test('opening settings explains rule priority without adding rules or saving defaults', async () => {
  const { plugin } = await fixture();
  const before = structuredClone(plugin.saved);
  plugin.settingTab.display();
  const rows = settingRows(plugin.settingTab);
  const rules = rows.find(row => row.heading && row.name === 'My rules');
  assert.match(rules.desc, /property.*folder.*age/i);
  assert.match(rules.desc, /read-only/i);
  assert.equal(ruleRows(plugin.settingTab).length, 0);
  assert.deepEqual(plugin.saved, before);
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

for (const kind of ['rules', 'folderRules']) {
  test(`${kind} clear read-only when switching to editing and keep the scroll position`, async () => {
    const rule = kind === 'rules'
      ? { attribute: 'status', value: 'done', mode: 'preview', keepReading: true }
      : { path: 'Archive', mode: 'preview' };
    const { plugin } = await fixture({ [kind]: [rule] });
    const tab = plugin.settingTab;
    tab.display();
    const control = type => ruleRows(tab)[0].controls.find(item => item.type === type);
    assert.equal(control('toggle').value, rule.keepReading ?? false);
    await control('toggle').change(true);
    assert.equal(plugin.saved[kind][0].locked, true);
    tab.containerEl.scrollTop = 480;
    await control('dropdown').change('source');
    assert.equal(control('toggle'), undefined);
    assert.equal(plugin.saved[kind][0].locked, false);
    assert.equal(plugin.saved[kind][0].keepReading, false);
    await control('dropdown').change('preview');
    assert.equal(tab.containerEl.scrollTop, 480);
    assert.equal(control('toggle').value, false);
  });
}

test('editing and deleting a new rule leaves its siblings intact', async () => {
  const existing = { attribute: 'status', value: 'done', mode: 'preview' };
  const { plugin } = await fixture({ rules: [existing] });
  const tab = plugin.settingTab;
  tab.display();
  const controls = (name, index = 0) => groupChildren(tab, name)[index].controls;
  await settingControl(tab, 'Property rules').click();
  const property = controls('Property rules', 1);
  assert.equal(property.find(c => c.type === 'toggle').value, false);
  await property[0].change('type');
  await property[1].change('hub');
  await property.find(c => c.type === 'toggle').change(true);
  assert.deepEqual(plugin.saved.rules[1], { attribute: 'type', value: 'hub', mode: 'preview', locked: true });
  await settingControl(tab, 'Folder rules').click();
  await controls('Folder rules')[0].change('Archive/');
  assert.equal(plugin.saved.folderRules[0].path, 'Archive/');
  await controls('Property rules', 1).find(c => c.type === 'extra').click();
  await controls('Folder rules').find(c => c.type === 'extra').click();
  assert.deepEqual(plugin.saved.folderRules, []);
  assert.deepEqual(plugin.saved.rules, [existing]);
});

function groupChildren(tab, name) {
  const group = tab.containerEl.children.find(item => item.role === 'group' && item['aria-label'] === name);
  assert.equal(group.children[0].name, name);
  return group.children.slice(1);
}

test('setting groups label their children and keep controls available when empty', async () => {
  const { plugin } = await fixture({ timeLockEnabled: true });
  const tab = plugin.settingTab;
  tab.display();
  const children = name => groupChildren(tab, name);
  for (const name of ['Property rules', 'Folder rules']) {
    assert.deepEqual(children(name), []);
    await settingControl(tab, name).click();
    assert.equal(children(name).length, 1);
    await children(name)[0].controls.find(c => c.type === 'extra').click();
    assert.deepEqual(children(name), []);
  }
  for (const [parent, child] of [
    ['Global mode', 'Default mode'],
    ['Show global mode in the status bar', 'Show rule in the status bar'],
    ['Show editing status on tabs', 'Show lock reason on tabs'],
  ]) {
    assert.ok(children(parent).some(row => row.name === child));
  }
  const age = 'Open older notes in Reading';
  assert.deepEqual(children(age).map(row => row.name).sort(), ['Age in days', 'Measure from']);
  await settingControl(tab, age).change(false);
  assert.deepEqual(children(age), []);
});
