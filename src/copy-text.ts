export async function copyText(doc: Document, text: string) {
  try {
    await doc.defaultView!.navigator.clipboard.writeText(text);
  } catch {
    // A local WKWebView may not expose navigator.clipboard. Keep this
    // fallback inside the click and remove the temporary control immediately.
    const field = doc.createElement('textarea');
    const previous = doc.activeElement as HTMLElement | null;
    field.className = 'bui-copy-buffer';
    field.value = text; field.readOnly = true;
    doc.body.append(field);
    try {
      field.focus({preventScroll:true});
      field.select(); field.setSelectionRange(0, text.length);
      if (!doc.execCommand('copy')) throw Error();
    } catch {return false;}
    finally {field.remove(); previous?.focus?.({preventScroll:true});}
  }
  return true;
}
