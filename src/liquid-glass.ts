import lightRim from '../assets/glass/rim-light.png';
import darkRim from '../assets/glass/rim-dark.png';
import settingsLens from '../assets/glass/settings-lens.png';

interface GlassHost {
  isDesktopApp?: boolean;
  isIosApp?: boolean;
  isMacOS?: boolean;
  isAndroidApp?: boolean;
  isWin?: boolean;
  isLinux?: boolean;
  osVersion?: unknown;
}

function supportsGlassVersion(version: unknown): boolean {
  return typeof version === 'string' && /^\d+(?:[._]\d+)*$/.test(version.trim()) &&
    parseInt(version, 10) >= 26;
}

export function appleGlassPlatform(host: GlassHost | undefined, macSystemVersion: () => unknown): 'ios' | 'mac' | null {
  if (!host || host.isAndroidApp || host.isWin || host.isLinux) return null;
  // iOS 26 freezes the version in its UA. Use the native app's OS version.
  if (host.isIosApp) return supportsGlassVersion(host.osVersion) ? 'ios' : null;
  if (!host.isDesktopApp || !host.isMacOS) return null;
  // Electron exposes the macOS product version separately from Darwin's release.
  return supportsGlassVersion(macSystemVersion()) ? 'mac' : null;
}

const svgNS = 'http://www.w3.org/2000/svg';

function createSettingsLens(doc: Document): SVGSVGElement {
  const svg = doc.createElementNS(svgNS, 'svg');
  svg.classList.add('bui-glass-filters');
  svg.setAttribute('width', '0');
  svg.setAttribute('height', '0');
  svg.setAttribute('aria-hidden', 'true');
  const defs = doc.createElementNS(svgNS, 'defs');
  svg.append(defs);
  const filter = doc.createElementNS(svgNS, 'filter');
  filter.id = 'bui-glass-settings-lens';
  filter.setAttribute('color-interpolation-filters', 'sRGB');
  filter.setAttribute('x', '0');
  filter.setAttribute('y', '0');
  filter.setAttribute('width', '100%');
  filter.setAttribute('height', '100%');
  const map = doc.createElementNS(svgNS, 'feImage');
  map.setAttribute('href', settingsLens);
  // Percentages on feImage can resolve against the viewport in Electron.
  // Fit the map to the actual control so its flat center stays undisplaced.
  map.setAttribute('x', '0');
  map.setAttribute('y', '0');
  map.setAttribute('width', '32');
  map.setAttribute('height', '32');
  map.setAttribute('preserveAspectRatio', 'none');
  map.setAttribute('result', 'bevel');
  const lens = doc.createElementNS(svgNS, 'feDisplacementMap');
  lens.setAttribute('in', 'SourceGraphic');
  lens.setAttribute('in2', 'bevel');
  lens.setAttribute('xChannelSelector', 'R');
  lens.setAttribute('yChannelSelector', 'G');
  lens.setAttribute('scale', '28.8');
  filter.append(map, lens);
  defs.append(filter);
  doc.body.append(svg);
  return svg;
}

const contrastPreferences = '(prefers-reduced-transparency: reduce), (prefers-contrast: more), (forced-colors: active)';

export class LiquidGlass {
  private releases = new Map<Document, () => void>();

  sync(doc: Document, enabled: boolean, host: GlassHost) {
    if (!enabled) { this.forget(doc); return; }
    const win = doc.defaultView;
    if (!win || !doc.body || this.releases.has(doc)) return;
    const platform = appleGlassPlatform(host, () =>
      (win as Window & {process?: {getSystemVersion?: () => string}}).process?.getSystemVersion?.());
    if (!platform || !win.matchMedia || !(win.CSS?.supports('backdrop-filter', 'blur(1px)') ||
      win.CSS?.supports('-webkit-backdrop-filter', 'blur(1px)'))) return;

    const body = doc.body;
    const preferences = win.matchMedia(contrastPreferences);
    let filters: SVGSVGElement | undefined;
    const reset = () => {
      delete body.dataset.buiGlassSettings;
      body.style.removeProperty('--bui-glass-rim-light');
      body.style.removeProperty('--bui-glass-rim-dark');
      filters?.remove();
      filters = undefined;
    };
    const update = () => {
      if (preferences.matches) { reset(); return; }
      if (body.dataset.buiGlassSettings === platform) return;
      if (platform === 'mac') filters = createSettingsLens(doc);
      body.style.setProperty('--bui-glass-rim-light', 'url("' + lightRim + '")');
      body.style.setProperty('--bui-glass-rim-dark', 'url("' + darkRim + '")');
      body.dataset.buiGlassSettings = platform;
    };
    preferences.addEventListener('change', update);
    this.releases.set(doc, () => { preferences.removeEventListener('change', update); reset(); });
    update();
  }

  forget(doc: Document) {
    this.releases.get(doc)?.();
    this.releases.delete(doc);
  }
}
