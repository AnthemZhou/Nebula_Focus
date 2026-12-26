/** Keyboard geometry can come from Obsidian's CSS, the visual viewport, or
 * both during the same gesture. CSS takes the larger inset on each side. */
export function sheetInsets(height: number, viewport?: Pick<VisualViewport,'offsetTop'|'height'> | null) {
  if (!viewport || !(viewport.height > 0) || !(height > 0)) return {top:0,bottom:0};
  const top = Math.max(0, Math.min(height - 1, viewport.offsetTop));
  return {top, bottom: Math.max(0, height - top - viewport.height)};
}

export function fieldOffset(top: number, bottom: number, fieldTop: number, fieldBottom: number) {
  if (bottom <= top || fieldBottom <= fieldTop) return 0;
  const free = bottom - top - (fieldBottom - fieldTop);
  if (free < 0) return fieldTop < top && fieldBottom > bottom ? 0 : fieldTop - top;
  const gap = Math.min(14, free / 2);
  if (fieldBottom > bottom - gap) return fieldBottom - bottom + gap;
  if (fieldTop < top + gap) return fieldTop - top - gap;
  return 0;
}

/** Keep the focused field mounted (IME, paste menu, selection) and scroll
 * only its modal content, never the underlying note or drawer. */
export function fitMobileSheet(content: HTMLElement, mode: 'form' | 'search' = 'form'): () => void {
  const doc = content.ownerDocument, win = doc?.defaultView;
  if (!win || !doc.body.matches('.is-mobile, .is-phone')) return () => {};
  const layer = content.closest<HTMLElement>('.modal-container');
  if (!layer) return () => {};
  const viewport = win.visualViewport;
  const marker = mode === 'search' ? 'bui-search-frame' : 'bui-input-frame';
  layer.classList.add(marker);
  let closed = false;
  const adjust = () => {
    if (closed || !layer.isConnected) return;
    const css = win.getComputedStyle(layer);
    const room = layer.clientHeight - (parseFloat(css.paddingTop) || 0) - (parseFloat(css.paddingBottom) || 0);
    if (room > 0) layer.style.setProperty('--bui-sheet-room', `${Math.floor(room)}px`);
    layer.classList.toggle('bui-sheet-short', room > 0 && room < 430);
    layer.classList.toggle('bui-sheet-landscape', room > 0 && room < 248);
    if (mode === 'search') return;
    const input = doc.activeElement;
    if (!input || !content.contains(input) ||
        !input.matches('input:not([type=checkbox]), textarea, select, [contenteditable=true]')) return;
    const area = content.getBoundingClientRect(), field = input.getBoundingClientRect();
    const actions = content.querySelector<HTMLElement>('.modal-button-container');
    const fixed = actions && win.getComputedStyle(actions).position === 'sticky';
    const bottom = fixed ? Math.min(area.bottom, actions.getBoundingClientRect().top) : area.bottom;
    const delta = fieldOffset(area.top, bottom, field.top, field.bottom);
    if (Math.abs(delta) >= 1) content.scrollTop += delta;
  };
  const resize = () => {
    if (closed) return;
    const {top,bottom} = sheetInsets(win.innerHeight,viewport);
    layer.style.setProperty('--bui-sheet-top', `${top}px`);
    layer.style.setProperty('--bui-sheet-bottom', `${bottom}px`);
    adjust();
  };
  const observer = win.ResizeObserver && new win.ResizeObserver(adjust);
  observer?.observe(layer);
  observer?.observe(content);
  content.addEventListener('focusin',adjust);
  win.addEventListener('resize',resize);
  viewport?.addEventListener('resize',resize);
  viewport?.addEventListener('scroll',resize);
  resize();
  return () => {
    if (closed) return;
    closed = true;
    observer?.disconnect();
    content.removeEventListener('focusin',adjust);
    win.removeEventListener('resize',resize);
    viewport?.removeEventListener('resize',resize);
    viewport?.removeEventListener('scroll',resize);
    layer.classList.remove(marker,'bui-sheet-short','bui-sheet-landscape');
    layer.style.removeProperty('--bui-sheet-top');
    layer.style.removeProperty('--bui-sheet-bottom');
    layer.style.removeProperty('--bui-sheet-room');
  };
}
