import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setImmediate } from 'node:timers/promises';
import vm from 'node:vm';
import { build } from 'esbuild';
import { archiveFixture, command, fixture, settingControl, settingRows } from './helpers/obsidian-mock.mjs';

const directory = await mkdtemp(path.join(tmpdir(), 'dynamic-lock-i18n-'));
after(() => rm(directory, { recursive: true, force: true }));
await cp('src/i18n', directory, { recursive: true });
// New languages must be discoverable without changing an import or language registry.
await writeFile(path.join(directory, 'locales/zz.json'), JSON.stringify({
  'defaultMode.name': 'New language',
  'mode.reading': 'Base reading',
  'mode.editing': 42,
}));
await writeFile(path.join(directory, 'locales/zz-region.json'), JSON.stringify({
  'defaultMode.name': 'Regional language',
  'mode.reading': '',
}));
const { outputFiles } = await build({
  entryPoints: [path.join(directory, 'index.ts')], bundle: true, write: false,
  platform: 'browser', format: 'cjs', external: ['obsidian'],
});
const ko = JSON.parse(await readFile('src/i18n/locales/ko.json', 'utf8'));

function loadModule(obsidian = { getLanguage: () => 'en' }) {
  const context = {
    module: { exports: {} },
    require: name => {
      assert.equal(name, 'obsidian', 'Locale JSON must be bundled, not loaded through Node');
      return obsidian;
    },
  };
  vm.runInNewContext(outputFiles[0].text, context);
  return context.module.exports.createTranslator;
}
const createTranslator = loadModule();

test('follows the Obsidian language when the settings screen is rendered again', () => {
  let language = 'ko';
  const translate = loadModule({ getLanguage: () => language });
  assert.equal(translate()('defaultMode.name'), ko['defaultMode.name']);
  language = 'en';
  assert.equal(translate()('defaultMode.name'), 'Default mode');
});

test('regional codes fall back to the base language and unsupported languages to English', () => {
  assert.equal(createTranslator('KO_kr')('mode.reading'), ko['mode.reading']);
  assert.equal(createTranslator('unsupported')('mode.reading'), 'Reading');
  assert.equal(createTranslator('')('mode.reading'), 'Reading');
});

test('new JSON files are automatically bundled, with regional and per-key fallback', () => {
  assert.equal(createTranslator('zz')('defaultMode.name'), 'New language');
  const t = createTranslator('zz-region');
  assert.equal(t('defaultMode.name'), 'Regional language');
  assert.equal(t('mode.reading'), 'Base reading');
  assert.equal(t('mode.editing'), 'Editing');
  assert.equal(t('rule.delete'), 'Delete rule');
});

test('older Obsidian versions without getLanguage can still render settings in English', () => {
  assert.equal(loadModule({})()('mode.reading'), 'Reading');
});

test('Korean messages cover every English key and preserve its placeholders', async () => {
  const en = JSON.parse(await readFile('src/i18n/locales/en.json', 'utf8'));
  assert.deepEqual(Object.keys(ko).sort(), Object.keys(en).sort());
  const placeholders = text => (text.match(/\{\{\w+\}\}/g) ?? []).sort();
  for (const [key, value] of Object.entries(ko)) {
    assert.ok(typeof value === 'string' && value.trim(), key);
    assert.deepEqual(placeholders(value), placeholders(en[key]), key);
    assert.doesNotMatch(value, /요[.!?](?:\s|$)/, key);
  }
});

test('Korean age explanations identify the reference date and the elapsed time', () => {
  const t = createTranslator('ko');
  assert.match(t('tooltip.ageOne', { metric: t('tooltip.modified') }), /마지막 수정.*1일.*읽기/);
  assert.match(t('tooltip.age', { metric: t('tooltip.created'), days: '30' }), /생성.*30일.*읽기/);
});

test('Korean command IDs select the correct localized status and notice', async () => {
  const { plugin, notices } = await fixture({}, 'ko');
  const commands = new Map(plugin.commands.map(c => [c.id, c.name]));
  assert.equal(commands.get('cycle-global-mode'), ko['command.cycle']);
  for (const [action, mode] of [['reading', 'force-reading'], ['editing', 'force-editing'], ['auto', 'auto']]) {
    const id = 'set-global-mode-' + action;
    assert.equal(commands.get(id), ko['command.' + action]);
    await command(plugin, id);
    assert.equal(plugin.statusBarItem.children.at(-1).text.trim(), ko['status.' + mode]);
    assert.equal(notices.at(-1), ko['notice.' + mode]);
  }
});

test('Korean settings explain rule priority and label the global mode choices', async () => {
  const { plugin } = await fixture({}, 'ko');
  const tab = plugin.settingTab;
  tab.display();
  const headings = settingRows(tab).filter(row => row.heading);
  for (const key of ['rules.heading', 'advanced.heading', 'reasons.heading']) {
    assert.ok(headings.some(row => row.name === ko[key]));
  }
  const rules = headings.find(row => row.name === ko['rules.heading']);
  assert.match(rules.desc, /속성.*폴더.*기간/);
  assert.match(rules.desc, /읽기 전용/);
  const { options } = settingControl(tab, ko['globalMode.name']);
  for (const mode of ['auto', 'force-reading', 'force-editing']) {
    assert.equal(options[mode], ko['status.' + mode]);
  }
});

test('Korean folder messages distinguish opening in Reading from blocking edits', async () => {
  const { plugin, views: [view], notices } = await fixture({
    folderRules: [{ path: '레퍼런스/', mode: 'preview' }],
  }, 'ko');
  await view.setState({ file: '레퍼런스/하위 폴더/노트.md', mode: 'source' });
  await setImmediate();
  const status = plugin.statusBarItem;
  assert.equal(view.mode, 'preview');
  assert.match(status.tooltip, /폴더 경로.*레퍼런스\//);
  assert.match(status.tooltip, /읽기/);
  assert.doesNotMatch(status.tooltip, /읽기 전용/);
  assert.equal(view.leaf.tabHeaderEl.icon, undefined);
  await view.setState({ mode: 'source' });
  await setImmediate();
  assert.equal(view.mode, 'source');

  plugin.settings.folderRules[0].locked = true;
  await plugin.saveSettings();
  await view.setState({ mode: 'source' });
  assert.equal(view.mode, 'preview');
  const reason = view.leaf.tabHeaderEl.icon.tooltip;
  assert.match(reason, /읽기 전용/);
  assert.match(reason, /폴더 경로.*레퍼런스\//);
  assert.equal(notices.at(-1), reason);
  assert.ok(status.tooltip.includes(reason));
  assert.ok(status.tooltip.includes(ko['tooltip.auto']));
});

test('Korean lock messages follow the winning property or folder under global reading', async () => {
  const { plugin, view, caches, metadataCache, notices } = await archiveFixture({
    rules: [{ attribute: 'status', value: 'done', mode: 'preview', locked: true }],
  }, 'ko');
  caches.set(view.file.path, { frontmatter: { status: 'done' } });
  await command(plugin, 'set-global-mode-reading');
  const header = view.leaf.tabHeaderEl;
  const reason = header.icon.tooltip;
  assert.match(reason, /읽기 전용/);
  assert.match(reason, /속성.*status.*done/);
  await view.setState({ mode: 'source' });
  assert.equal(notices.at(-1), reason);
  assert.ok(plugin.statusBarItem.tooltip.includes(reason));
  assert.ok(plugin.statusBarItem.tooltip.includes(ko['tooltip.force-reading']));
  caches.delete(view.file.path);
  metadataCache.trigger('changed', view.file);
  await setImmediate();
  assert.match(header.icon.tooltip, /폴더 경로.*Archive\//);
});
