const {test} = require('node:test');
const assert = require('node:assert/strict');
const {JSDOM} = require('jsdom');
const {buildSync} = require('esbuild');
const code = buildSync({entryPoints:['src/liquid-glass.ts'], bundle:true, format:'cjs', write:false,
  loader:{'.png':'dataurl'}}).outputFiles[0].text;
const compiled = {exports:{}};
new Function('module', 'exports', code)(compiled, compiled.exports);
const {appleGlassPlatform, LiquidGlass} = compiled.exports;
const mac = {isDesktopApp:true, isMacOS:true, osVersion:'25.5.0'};
const ios = {isIosApp:true, osVersion:'26.1'};

test('glass requires an Apple app with a verified product version', () => {
  const noDesktopProbe = () => {assert.fail('accessed Electron outside the Mac app');};
  for (const host of [undefined, {isAndroidApp:true}, {isWin:true}, {isLinux:true},
    {...ios, isAndroidApp:true}, {...mac, isWin:true}, {isMacOS:true}, {}]) {
    assert.equal(appleGlassPlatform(host, noDesktopProbe), null);
  }
  for (const version of ['18.6', '25', undefined, 'unknown', 'Version/26.1']) {
    assert.equal(appleGlassPlatform({...ios, osVersion:version}, noDesktopProbe), null);
  }
  assert.equal(appleGlassPlatform(ios, noDesktopProbe), 'ios');
  assert.equal(appleGlassPlatform(mac, () => '26.0'), 'mac');
  for (const version of ['15.7.2', undefined, 'Darwin 26.0']) {
    assert.equal(appleGlassPlatform(mac, () => version), null);
  }
});

function fixture({support=true, reduced=false} = {}) {
  const {window} = new JSDOM('<body><button>Search</button></body>', {pretendToBeVisual:true});
  const listeners = new Set();
  const prefs = {matches:reduced, addEventListener:(_, f) => listeners.add(f),
    removeEventListener:(_, f) => listeners.delete(f)};
  window.CSS = {supports:(_, value) => support && value === 'blur(1px)'};
  window.process = {getSystemVersion:() => '26.5.2'};
  window.matchMedia = query => {
    assert.ok(query.includes('prefers-reduced-transparency') && query.includes('prefers-contrast') &&
      query.includes('forced-colors'));
    return prefs;
  };
  return {doc:window.document, glass:new LiquidGlass(), listeners,
    reduce(value) {prefs.matches=value; for (const fn of listeners) fn();},
    close() {window.close();}};
}

test('mac optics are scoped to each window, follow accessibility changes, and clean up on unload', () => {
  const f = fixture();
  try {
    const {doc, glass} = f, button = doc.querySelector('button');
    button.focus();
    glass.sync(doc, true, mac);
    glass.sync(doc, true, mac);
    assert.equal(doc.body.dataset.buiGlassSettings, 'mac');
    assert.equal(doc.querySelectorAll('.bui-glass-filters').length, 1);
    assert.equal(doc.querySelectorAll('feDisplacementMap').length, 1);
    assert.deepEqual([...doc.querySelectorAll('feImage')].map(map =>
      [map.getAttribute('width'), map.getAttribute('height')]), [['32', '32']]);
    assert.match(doc.querySelector('feImage').getAttribute('href'), /^data:image\/png/);
    assert.equal(f.listeners.size, 1);
    f.reduce(true);
    assert.equal(doc.body.dataset.buiGlassSettings, undefined);
    assert.equal(doc.querySelector('svg'), null);
    assert.equal(doc.body.style.getPropertyValue('--bui-glass-rim-light'), '');
    f.reduce(false);
    assert.equal(doc.body.dataset.buiGlassSettings, 'mac');
    assert.equal(doc.activeElement, button);
    glass.sync(doc, false, mac);
    assert.equal(f.listeners.size, 0);
    assert.equal(doc.querySelector('svg'), null);
    assert.equal(doc.body.dataset.buiGlassSettings, undefined);
  } finally {f.close();}
});

test('iOS uses the optical rim with a live backdrop, unsupported compositors leave the DOM intact', () => {
  const f = fixture({reduced:true}), unsupported = fixture({support:false});
  try {
    f.glass.sync(f.doc, true, ios);
    assert.equal(f.doc.body.dataset.buiGlassSettings, undefined);
    f.reduce(false);
    assert.equal(f.doc.body.dataset.buiGlassSettings, 'ios');
    assert.match(f.doc.body.style.getPropertyValue('--bui-glass-rim-dark'), /data:image\/png/);
    assert.equal(f.doc.querySelector('svg'), null);
    f.glass.forget(f.doc);
    assert.equal(f.doc.body.dataset.buiGlassSettings, undefined);
    unsupported.glass.sync(unsupported.doc, true, mac);
    assert.equal(unsupported.doc.body.dataset.buiGlassSettings, undefined);
    assert.equal(unsupported.listeners.size, 0);
  } finally {f.close(); unsupported.close();}
});

test('only the application settings button receives the material on each Apple platform', () => {
  const {readFileSync} = require('node:fs');
  const css = readFileSync('styles.css','utf8');
  const f = new JSDOM(`<body class="bui-enabled"><div class="bui-ribbon-vault-actions">
    <button id="help" class="clickable-icon"><svg class="help"></svg></button>
    <button id="deskSettings" class="clickable-icon"><svg class="lucide-settings"></svg></button></div>
    <div class="bui-pages-mobile-settings-slot"><button id="phoneSettings" class="workspace-drawer-header-icon mod-settings"></button></div>
    <div class="bui-pages-toolbar"><button class="bui-pages-search-button"></button></div>
    <div class="bui-pages-mobile-footer"><button class="bui-pages-create"></button></div>
    <div class="bui-desktop-navigation-host"><div class="view-header-nav-buttons"></div></div>
    <div class="bui-ai-dock-host"></div></body>`);
  try {
    const doc = f.window.document, style = doc.createElement('style');
    style.textContent = css.slice(css.indexOf('.bui-glass-filters {'));
    doc.head.append(style);
    const rules = [...style.sheet.cssRules].filter(rule => rule.style?.getPropertyValue('backdrop-filter'));
    assert.ok(rules.length);
    for (const [platform, expected] of [['mac',['deskSettings']],['ios',['phoneSettings']],['',[]]]) {
      if (platform) doc.body.dataset.buiGlassSettings = platform;
      else delete doc.body.dataset.buiGlassSettings;
      const ids = new Set(rules.flatMap(rule => [...doc.querySelectorAll(rule.selectorText)].map(el => el.id)));
      assert.deepEqual([...ids], expected);
    }
  } finally {f.window.close();}
});
