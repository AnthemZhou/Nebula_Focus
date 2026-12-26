import {Notice, setIcon} from 'obsidian';

/** Keep iOS selection handles native. A press may start in a nested Markdown
 * element, but extending it must never select another turn or its controls. */
export function containMessageSelection(log: HTMLElement) {
  const doc = log.ownerDocument;
  let origin: HTMLElement | undefined;
  const press = (event: Event) => {
    const target = event.target as Element;
    origin = target.closest<HTMLElement>('.bui-ai-selectable') ?? undefined;
  };
  const constrain = () => {
    const selection = doc.getSelection();
    if (!selection?.rangeCount || selection.isCollapsed) return;
    const range = selection.getRangeAt(0);
    const body = origin ?? selection.anchorNode?.parentElement?.closest<HTMLElement>('.bui-ai-selectable');
    if (!body || !log.contains(body) || !range.intersectsNode(body) || body.contains(range.commonAncestorContainer)) return;
    const clipped = range.cloneRange();
    if (!body.contains(range.startContainer)) clipped.setStart(body, 0);
    if (!body.contains(range.endContainer)) clipped.setEnd(body, body.childNodes.length);
    selection.removeAllRanges();
    selection.addRange(clipped);
  };
  log.addEventListener('pointerdown', press, true);
  doc.addEventListener('selectionchange', constrain);
  return () => {
    log.removeEventListener('pointerdown', press, true);
    doc.removeEventListener('selectionchange', constrain);
  };
}

export async function copyMessage(doc: Document, text: string) {
  try {
    await doc.defaultView!.navigator.clipboard.writeText(text);
  } catch {
    // A local WKWebView may not expose navigator.clipboard. Keep this
    // fallback inside the click and remove the temporary control immediately.
    const field = doc.createElement('textarea');
    const previous = doc.activeElement as HTMLElement | null;
    field.className = 'bui-ai-copy-buffer';
    field.value = text; field.readOnly = true;
    doc.body.append(field);
    try {
      field.focus({preventScroll:true});
      field.select(); field.setSelectionRange(0, text.length);
      if (!doc.execCommand('copy')) throw Error();
    } catch {new Notice('无法使用剪贴板，请长按文字复制'); return;}
    finally {field.remove(); previous?.focus?.({preventScroll:true});}
  }
  new Notice('已复制整段消息');
}

export function messageCopyButton(parent: HTMLElement, text: string, label: string) {
  const button = parent.ownerDocument.createElement('button');
  button.type = 'button'; button.className = 'bui-ai-copy-message';
  button.setAttribute('aria-label', label); button.title = label;
  setIcon(button, 'copy');
  button.addEventListener('click', () => void copyMessage(parent.ownerDocument, text));
  parent.append(button);
  return button;
}
