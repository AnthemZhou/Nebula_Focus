const {test} = require('node:test');
const assert = require('node:assert/strict');
const {buildSync} = require('esbuild');
const code = buildSync({entryPoints: ['src/settings.ts'], bundle: true, write: false, platform: 'node', format: 'cjs', external: ['obsidian']}).outputFiles[0].text;

function fixture(mobile = false) {
  const module = {exports: {}};
  const writes = [];
  new Function('module', 'exports', 'require', code)(module, module.exports, () => ({
    Platform: {isMobileApp: mobile},
    PluginSettingTab: class {update() {this.updates = (this.updates || 0) + 1;}},
  }));
  const sidebar = {
    settings: {openOnStartup: true, showAttachments: false, hiddenPaths: ['private'], sort: 'manual'},
    archives: {directory: '/archive', browse() {}},
    ribbon: {available: !mobile, listItems: () => [{id: 'graph', label: '关系图谱'}]},
    reminders: {preferences: {openOnStartup: true, databases: ['Ideas.base'], name: '我的计划'},
      get displayName() {return this.preferences.name || '提醒事项';},
      async setOpenOnStartup(value) {writes.push(['startup', value]); return true;},
      async update(change) {this.preferences = change(this.preferences); writes.push(['name', this.preferences.name]); return true;}},
    reminderName: () => '我的计划', renameReminders: () => writes.push(['rename']),
    async update(change) {writes.push(change); sidebar.settings = change(sidebar.settings); return true;},
  };
  const font = {get: () => 'default', set: async value => {writes.push(['font', value]); return true;}};
  const tab = new module.exports.NebulaFocusSettings({app: {}}, sidebar, font);
  const visible = definition => typeof definition.visible === 'function' ? definition.visible() : definition.visible !== false;
  const buttonFor = definition => {
    const attrs = new Map(), listeners = new Map();
    const input = {value: '', disabled: false, setAttribute() {},
      addEventListener(type, callback) {listeners.set(type, callback);},
      emit(type, event = {}) {listeners.get(type)?.(event);}};
    const button = {buttonEl: {setAttribute: (key, value) => attrs.set(key, value)}, attrs,
      input, setDisabled(value) {this.disabled = value; return this;},
      setButtonText(text) {this.text = text; return this;}, onClick(callback) {this.click = callback; return this;}};
    definition.render({addButton(callback) {callback(button); return this;},
      addText(callback) {callback({inputEl: input, setValue(value) {input.value = value; return this;}}); return this;}});
    return button;
  };
  return {tab, sidebar, writes, visible, buttonFor};
}

test('settings disclose advanced controls locally while preserving all saved preferences and common controls', async () => {
  const f = fixture();
  const groups = () => f.tab.getSettingDefinitions();
  const initiallyVisible = groups().filter(f.visible);
  assert.deepEqual(initiallyVisible.map(item => item.heading || item.name), ['字体', '提醒事项', '更多设置']);
  const advanced = groups().filter(group => ['页面侧栏', '左侧工具按钮', '外部归档（桌面）'].includes(group.heading));
  assert.ok(advanced.every(group => !f.visible(group)));
  const expand = f.buttonFor(groups().find(item => item.name === '更多设置'));
  assert.equal(expand.attrs.get('aria-expanded'), 'false');
  expand.click();
  assert.ok(advanced.every(f.visible));
  const expanded = groups();
  assert.ok(expanded.find(group => group.heading === '页面侧栏').items.some(item => item.name === '隐藏页面路径'));
  assert.ok(expanded.find(group => group.heading === '左侧工具按钮').items.some(item => item.control?.key === 'ribbon:graph'));
  assert.deepEqual(f.writes, [], 'opening controls does not save new preferences');
  const collapse = f.buttonFor(expanded.find(item => item.name === '更多设置'));
  assert.equal(collapse.attrs.get('aria-expanded'), 'true'); collapse.click();
  assert.ok(advanced.every(group => !f.visible(group)));
  const reminder = groups().find(group => group.heading === '提醒事项');
  const name = reminder.items.find(item => item.name === '页面名称');
  const save = f.buttonFor(name);
  assert.equal(save.input.value, '我的计划');
  save.input.emit('compositionstart'); save.input.value = 'mei';
  save.input.emit('input'); save.input.emit('keydown', {key: 'Enter'});
  save.input.emit('blur'); await save.click();
  assert.deepEqual(f.writes, [], 'IME, typing and blur never save or navigate');
  save.input.value = '每日安排'; save.input.emit('compositionend');
  assert.deepEqual(f.writes, [], 'accepting a candidate does not save');
  await save.click();
  assert.equal(save.input.value, '每日安排'); assert.equal(save.input.disabled, false);
  assert.deepEqual(f.sidebar.reminders.preferences.databases, ['Ideas.base']);
  await f.tab.setControlValue('remindersStartup', false);
  await f.tab.setControlValue('fontFamily', 'lxgw-wenkai');
  assert.deepEqual(f.writes, [['name', '每日安排'], ['startup', false], ['font', 'lxgw-wenkai']]);
  assert.deepEqual(f.sidebar.settings.hiddenPaths, ['private']);
});

test('phone settings omit automatic drawer opening and desktop-only tools while retaining reminder startup and sidebar management', () => {
  const f = fixture(true);
  f.buttonFor(f.tab.getSettingDefinitions().find(item => item.name === '更多设置')).click();
  const definitions = f.tab.getSettingDefinitions();
  const controls = definitions.flatMap(group => group.items || []).map(item => item.control?.key).filter(Boolean);
  assert.equal(controls.includes('openOnStartup'), false);
  assert.equal(controls.includes('remindersStartup'), true);
  assert.equal(controls.includes('showAttachments'), true);
  assert.equal(controls.includes('sort'), true);
  assert.equal(definitions.some(group => /左侧工具按钮|外部归档/.test(group.heading || '')), false);
  assert.deepEqual(f.writes, []);
});

const manifest = require('../manifest.json');
const buildModule = {exports: {}};
const buildInfoCode = buildSync({entryPoints: ['src/build-info.ts'], bundle: true, write: false, platform: 'node', format: 'cjs', external: ['obsidian']}).outputFiles[0].text;
new Function('module', 'exports', 'require', buildInfoCode)(buildModule, buildModule.exports, () => ({}));
const {runningVersion, installedVersion, versionReport, checkBuild} = buildModule.exports;

function withManifest(read, dir) {
  return {manifest: {...manifest, dir}, app: {vault: {configDir: '.obsidian-phone', adapter: {read}}}};
}

test('phone and desktop report the actual bundled version and use a matching CSS probe', () => {
  const css = require('node:fs').readFileSync('styles.css', 'utf8');
  assert.equal(runningVersion, manifest.version);
  assert.deepEqual([...css.matchAll(/--nebula-focus-css-version:\s*([^;]+);/g)].map(m => m[1]), [runningVersion]);
  for (const mobile of [true, false]) {
    const f = fixture(mobile);
    const find = name => f.tab.getSettingDefinitions().find(item => item.name === name);
    assert.ok(find('更多设置').desc.includes(runningVersion));
    assert.equal(find('检查本机版本').visible(), false);
    f.buttonFor(find('更多设置')).click();
    assert.equal(find('检查本机版本').visible(), true);
    assert.deepEqual(f.writes, []);
  }
});

test('device check reads a single manifest in the selected plugin folder and cleans up the active CSS probe', async () => {
  const reads = [];
  const read = async path => {reads.push(path); return JSON.stringify(manifest);};
  const target = withManifest(read, 'custom/plugins/nebula-focus');
  let removed = 0;
  const doc = {body: {createSpan({cls}) {
    assert.equal(cls, 'bui-build-probe');
    return {remove: () => ++removed};
  }}, defaultView: {setTimeout, clearTimeout, getComputedStyle: el => {
    assert.equal(el.hidden, true);
    return {getPropertyValue: key => key === '--nebula-focus-css-version' ? runningVersion : ''};
  }}};
  assert.match(await checkBuild(target, doc), /本机版本一致/);
  assert.equal(removed, 1);
  assert.equal(await installedVersion(withManifest(read), globalThis), runningVersion);
  for (const path of ['bad/../dir', '/outside', 'proto:dir', 'dir\\back', '']) {
    assert.equal(await installedVersion(withManifest(read, path), globalThis), undefined);
  }
  assert.deepEqual(reads, ['custom/plugins/nebula-focus/manifest.json', '.obsidian-phone/plugins/nebula-focus/manifest.json']);
});

test('WebKit CSS token separators preserve the detected version without masking missing or stale styles', async () => {
  const target = withManifest(async () => JSON.stringify(manifest));
  const check = css => checkBuild(target, {
    body: {createSpan: () => ({remove() {}})},
    defaultView: {setTimeout, clearTimeout, getComputedStyle: () => ({getPropertyValue: () => css})},
  });
  const webkit = version => version.replace(/^(\d+\.\d+)(?=\.)/, '$1/**/');
  assert.match(await check(webkit(runningVersion)), /本机版本一致/);
  const stale = '1.12.0';
  const report = await check('  ' + webkit(stale) + '  ');
  assert.ok(report.includes('当前样式　' + stale));
  assert.match(report, /版本不一致/);
  for (const invalid of ['', '1.1/**/2.0', '1.12/*x*/.0', '1.12/**/.0/**/', '1.12/**/.']) {
    assert.match(await check(invalid), /当前样式　未识别/);
  }
});

test('missing files, cloud timeouts and mismatched program, CSS or manifests never report a successful update', async () => {
  for (const data of ['{', null, '{}', '{"id":"other","version":"1.2.3"}', JSON.stringify({...manifest, version: 'not a version'})]) {
    assert.equal(await installedVersion(withManifest(async () => data), globalThis), undefined);
  }
  assert.equal(await installedVersion(withManifest(async () => {throw new Error('offline');}), globalThis), undefined);
  let cleared;
  const clock = {setTimeout(cb, ms) {assert.equal(ms, 3000); queueMicrotask(cb); return 42;}, clearTimeout(id) {cleared = id;}};
  assert.equal(await installedVersion(withManifest(() => new Promise(() => {})), clock), undefined);
  assert.equal(cleared, 42);
  for (const values of [['0.1.2', runningVersion], [runningVersion, '2.1.0'], [runningVersion, runningVersion, '0.1.2']]) {
    assert.match(versionReport(...values), /版本不一致/);
  }
  assert.match(versionReport(undefined, runningVersion), /未识别.*\n.*\n暂时无法核对/);
  assert.match(versionReport(runningVersion), /暂未读取/);
});
