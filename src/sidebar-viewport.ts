import type {PageNode} from './page-tree';

interface Block {
  element: HTMLElement;
  nodes: PageNode[];
  key: string;
  draw: (host: HTMLElement) => void;
  release: () => void;
  mounted: boolean;
}

/** Keep the complete navigation order, but only build controls for nearby
 * siblings. Expanded branches stay as ordinary nested ARIA groups. */
export class SidebarViewport {
  private observer?: IntersectionObserver;
  private blocks = new Map<Element, Block>();
  private lookup = new Map<string, Block>();
  private measured = new Map<string, number>();
  private generation = 0;

  constructor(private root: HTMLElement, private keep: (node: PageNode) => boolean) {}

  clear(dispose = false) {
    this.generation++;
    this.observer?.disconnect();
    this.observer = undefined;
    this.blocks.clear();
    this.lookup.clear();
    this.root.classList.remove('has-windowed-pages');
    if (dispose || this.measured.size > 500) this.measured.clear();
  }

  add(parent: HTMLElement, nodes: PageNode[], start: number, draw: Block['draw'], release: Block['release']) {
    const Observer = this.root.ownerDocument.defaultView?.IntersectionObserver;
    if (!this.observer && Observer) {
      const run = this.generation;
      this.observer = new Observer(entries => {
        if (run === this.generation) this.update(entries);
      }, {root: this.root, rootMargin: '850px 0px'});
      this.root.classList.add('has-windowed-pages');
    }
    const element = parent.createDiv({cls: 'bui-pages-block', attr: {role: 'presentation'}});
    const key = nodes[0].id + '\n' + nodes.length + '\n' + nodes[nodes.length - 1].id;
    const block: Block = {element, nodes, key, draw, release, mounted: false};
    this.blocks.set(element,block);
    for (const node of nodes) this.lookup.set(node.id,block);
    if (!start || nodes.some(this.keep)) this.mount(block);
    else if (this.observer) this.space(block);
    else {
      // Older WebViews and assistive hosts without observers can still reach
      // every row, including with the same arrow/Home/End shortcuts.
      const button = element.createEl('button', {cls: 'bui-pages-show-block', attr: {type:'button'},
        text: `显示第 ${start + 1}–${start + nodes.length} 项`});
      button.addEventListener('click', () => {
        if (!this.blocks.has(element)) return;
        this.mount(block);
        element.querySelector<HTMLElement>('[role="treeitem"]')?.focus();
      });
    }
    this.observer?.observe(element);
  }

  ensure(id: string) {
    const block = this.lookup.get(id);
    if (block && !block.mounted) this.mount(block);
  }

  private mount(block: Block) {
    const el = block.element;
    el.classList.remove('is-spacer');
    el.style.removeProperty('--bui-pages-size');
    el.replaceChildren();
    block.draw(el);
    block.mounted = true;
  }

  private space(block: Block) {
    const el = block.element, size = this.measured.get(block.key);
    el.style.setProperty('--bui-pages-size', size ? size + 'px' :
      `calc(${block.nodes.length} * var(--bui-sidebar-row-height, 30px))`);
    el.classList.add('is-spacer');
    if (block.mounted) {
      block.release();
      el.replaceChildren();
      block.mounted = false;
    }
  }

  private update(entries: IntersectionObserverEntry[]) {
    const mount: Block[] = [], release: Block[] = [];
    // A fast flick can cross both boundaries before one delivery.
    const latest = new Map(entries.map(entry => [entry.target,entry]));
    for (const entry of latest.values()) {
      const block = this.blocks.get(entry.target);
      if (!block) continue;
      if (entry.isIntersecting && !block.mounted) mount.push(block);
      if (!entry.isIntersecting && block.mounted && !block.nodes.some(this.keep) &&
          !block.element.contains(this.root.ownerDocument.activeElement)) release.push(block);
    }
    if (!mount.length && !release.length) return;
    // Measure before writing. A wrapped title or larger system font can make
    // a block taller than its estimate. Changing a block entirely above the
    // reading position must not move the text under the user's finger.
    const top = this.root.getBoundingClientRect().top;
    const above = new Map<Block,number>();
    for (const block of mount) {
      const rect = block.element.getBoundingClientRect();
      if (rect.bottom <= top && rect.height > 0) above.set(block, rect.height);
    }
    for (const block of release) {
      const height = block.element.getBoundingClientRect().height;
      if (height > 0) this.measured.set(block.key, height);
    }
    for (const block of release) this.space(block);
    for (const block of mount) this.mount(block);
    let adjustment = 0;
    for (const [block,height] of above) adjustment += block.element.getBoundingClientRect().height - height;
    if (adjustment) this.root.scrollTop += adjustment;
  }
}
