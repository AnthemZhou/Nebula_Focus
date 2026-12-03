type Slice = {start: number; end: number};
type Run = {text: string; color: string};

function sourceRuns(data: unknown, key: string): Run[] | undefined {
  if (!data || typeof data !== 'object' || !Object.hasOwn(data, key)) return;
  const runs: unknown = (data as Record<string, unknown>)[key];
  if (!Array.isArray(runs) || !runs.every((r: unknown): r is Run =>
    !!r && typeof r === 'object' && 'text' in r && typeof r.text === 'string' &&
    'color' in r && typeof r.color === 'string')) return;
  return runs;
}

/** Offsets refer to the editable plain value, including whitespace and punctuation. */
export function completedTextSlices(properties: Record<string, unknown>, key: string): Slice[] {
  const text = properties[key];
  if (!text || typeof text !== 'string') return [];
  const runs = sourceRuns(properties.nf_rich_text, key);
  const imported = runs?.map(run => run.text).join('') === text;
  const gray: Slice[] = [];
  if (runs && imported) {
    let offset = 0;
    for (const run of runs) {
      const end = offset + run.text.length;
      if (run.color === 'gray' && end > offset) {
        const last = gray[gray.length - 1];
        if (last && last.end === offset) last.end = end;
        else gray.push({start: offset, end});
      }
      offset = end;
    }
  }
  if (key !== '还缺什么') return gray;
  const done = properties['已办说明'];
  if (typeof done !== 'string' || !done.trim()) return [];
  const start = text.indexOf(done);
  if (start < 0 || text.lastIndexOf(done) !== start) return [];
  const end = start + done.length;
  if (imported && (gray.length !== 1 || gray[0].start !== start || gray[0].end !== end)) return [];
  return [{start, end}];
}

const highlightName = 'nebula-focus-completed';
type Painted = {registry: HighlightRegistry; highlight: Highlight; ranges: Range[]; signature: string; editor: HTMLElement};

/** Paint native text nodes. The original editor, its selection, undo and hit area stay intact. */
export class NativeRichText {
  private painted = new Map<HTMLElement, Painted>();

  refresh(inner: HTMLElement, properties: Record<string, unknown> | undefined, key: string) {
    const slices = properties ? completedTextSlices(properties, key) : [];
    const editor = slices.length ? inner.querySelector<HTMLElement>('.metadata-input-longtext, .bases-rendered-value') : null;
    const text = properties?.[key];
    const win = inner.ownerDocument.defaultView;
    if (!editor || typeof text !== 'string' || editor.textContent !== text || !win?.CSS?.highlights || !win.Highlight) {
      this.remove(inner); return;
    }
    const signature = JSON.stringify([text, slices]);
    const old = this.painted.get(inner);
    if (old?.editor === editor && old.signature === signature && old.ranges.every(range =>
      range.startContainer.nodeType === 3 && editor.contains(range.startContainer) && editor.contains(range.endContainer))) return;
    this.remove(inner);
    const walker = editor.ownerDocument.createTreeWalker(editor, win.NodeFilter.SHOW_TEXT);
    const ranges: Range[] = [];
    let offset = 0;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const end = offset + (node.nodeValue?.length ?? 0);
      for (const slice of slices) {
        const from = Math.max(slice.start, offset), to = Math.min(slice.end, end);
        if (from >= to) continue;
        const range = editor.ownerDocument.createRange();
        range.setStart(node, from - offset); range.setEnd(node, to - offset); ranges.push(range);
      }
      offset = end;
    }
    if (!ranges.length) return;
    const registry = win.CSS.highlights;
    const highlight = registry.get(highlightName) ?? new win.Highlight();
    for (const range of ranges) highlight.add(range);
    if (!registry.has(highlightName)) registry.set(highlightName, highlight);
    this.painted.set(inner, {registry, highlight, ranges, signature, editor});
    editor.addEventListener('beforeinput', this.editing);
  }

  private editing = (event: Event) => {
    const inner = (event.currentTarget as HTMLElement).closest<HTMLElement>('.bases-table-cell');
    if (inner) this.remove(inner);
  };

  private remove(inner: HTMLElement) {
    const state = this.painted.get(inner);
    if (!state) return;
    for (const range of state.ranges) state.highlight.delete(range);
    if (!state.highlight.size && state.registry.get(highlightName) === state.highlight) state.registry.delete(highlightName);
    state.editor.removeEventListener('beforeinput', this.editing);
    this.painted.delete(inner);
  }

  prune() {for (const [inner, state] of this.painted) if (!inner.isConnected || !inner.contains(state.editor)) this.remove(inner);}
  clear() {for (const inner of this.painted.keys()) this.remove(inner);}
}
