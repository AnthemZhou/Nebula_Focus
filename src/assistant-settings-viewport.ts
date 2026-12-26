/** Obsidian can report the keyboard through CSS, the visual viewport, or both.
 * Resize just the settings sheet and scroll its content, never the underlying
 * note. Keep the native input mounted so iOS can show its paste menu. */
export function fitAssistantSettings(content: HTMLElement): () => void {
  const doc = content.ownerDocument, win = doc.defaultView;
  const layer = content.closest<HTMLElement>('.modal-container');
  if (!win || !layer) return () => {};
  for (const field of content.querySelectorAll('input')) {
    field.autocapitalize = 'off';
    field.spellcheck = false;
    field.setAttribute('autocorrect', 'off');
  }
  const viewport = win.visualViewport;
  const reveal = () => {
    const input = doc.activeElement;
    if (!input || !content.contains(input) || !input.matches('input:not([type=checkbox])')) return;
    const area = content.getBoundingClientRect(), field = input.getBoundingClientRect();
    if (!field.height || area.height < field.height) return;
    // Make room for the long-press menu above and the save action below the key.
    // On small landscape screens prioritize the input over its description.
    const spare = area.height - field.height;
    const above = Math.min(72, spare * 0.6);
    const save = input.matches('[type=password]') ? content.querySelector('button.mod-cta') : null;
    const below = Math.min(save ? Math.max(20, save.getBoundingClientRect().bottom - field.bottom + 12) : 20, spare - above);
    if (field.bottom > area.bottom - below) content.scrollTop += field.bottom - area.bottom + below;
    else if (field.top < area.top + above) content.scrollTop -= area.top + above - field.top;
  };
  const resize = () => {
    const top = viewport?.offsetTop ?? 0;
    const bottom = viewport?.height ? Math.max(0, win.innerHeight - top - viewport.height) : 0;
    layer.style.setProperty('--bui-settings-top', `${top}px`);
    layer.style.setProperty('--bui-settings-bottom', `${bottom}px`);
  };
  // A change to --keyboard-height alone does not fire a window resize in iOS.
  // Adjust scroll before paint, without waiting for another animation frame.
  const observer = new win.ResizeObserver(reveal);
  observer.observe(content);
  content.addEventListener('focusin', reveal);
  win.addEventListener('resize', resize);
  viewport?.addEventListener('resize', resize);
  viewport?.addEventListener('scroll', resize);
  resize();
  return () => {
    observer.disconnect();
    content.removeEventListener('focusin', reveal);
    win.removeEventListener('resize', resize);
    viewport?.removeEventListener('resize', resize);
    viewport?.removeEventListener('scroll', resize);
    layer.style.removeProperty('--bui-settings-top');
    layer.style.removeProperty('--bui-settings-bottom');
  };
}
