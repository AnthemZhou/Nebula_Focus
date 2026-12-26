import type {PageNode} from './page-tree';

interface Block {
  element: HTMLElement;
  nodes: PageNode[];
  key: string;
  draw: (host: HTMLElement) => void;
  release: () => void;
  mounted: boolean;
}

// Walk only the mounted rows immediately before a jump. Expanding previous
// virtual blocks to choose a scroll offset would defeat windowing.
function precedingRow(root:HTMLElement, row:Element) {
  for (let at:Element|null=row; at && at!==root; at=at.parentElement) {
    let before=at.previousElementSibling;
    if (!before) continue;
    while (before && !before.matches('.bui-page-row,.bui-page-favorite,.bui-pages-section')) {
      if (before.matches('.is-spacer,[hidden]')) return;
      before=before.lastElementChild;
    }
    return before;
  }
}

/** Choose a real row boundary near the upper third of the list. A wrapped
 * parent is useful context when it fits, not a reason to clip the target. */
function contextOffset(root:HTMLElement, target:HTMLElement, top:number, room:number) {
  if (room<=0) return 0;
  const ideal=Math.min(92,room/3);
  let best=0, at:Element=target;
  for (let i=0;i<5;i++) {
    const previous=precedingRow(root,at);
    if (!previous) break;
    const rect=previous.getBoundingClientRect(), offset=top-rect.top;
    if (!rect.height || offset<=0 || offset>room) break;
    const parent=!i && previous===target.closest('.bui-page-children')?.previousElementSibling;
    if (parent || Math.abs(offset-ideal)<=Math.abs(best-ideal))
      best=offset;
    if (offset>=ideal) break;
    at=previous;
  }
  return best;
}

/** Keep the complete navigation order, but only build controls for nearby
 * siblings. Expanded branches stay as ordinary nested ARIA groups. */
export class SidebarViewport {
  private observer?: IntersectionObserver;
  private blocks = new Map<Element, Block>();
  private lookup = new Map<string, Block>();
  private measured = new Map<string, number>();
  private outside = new Set<Block>();
  private queued = false;
  private generation = 0;
  private destination?: HTMLElement;
  private resize?: ResizeObserver;
  private position?: {offset:number;top:number;width:number;height:number;total:number};

  constructor(private root: HTMLElement, private keep: (node: PageNode) => boolean) {
    root.addEventListener('scroll',this.scrolled,{passive:true});
  }

  /** Stick to the top when already following new items. Otherwise keep the
   * first untouched visible record in place when updates arrive above it. */
  anchor(rows: ReadonlyMap<string,HTMLElement>, changed: ReadonlySet<PageNode>) {
    if (this.root.scrollTop < 8) return;
    const frame = this.root.getBoundingClientRect();
    if (!frame.height) return;
    const active = this.root.ownerDocument.activeElement;
    const edited = new Set([...changed].map(node => node.id));
    let first: {id:string; top:number} | undefined;
    for (const [id,row] of rows) {
      const rect = row.getBoundingClientRect();
      if (!rect.height || rect.bottom <= frame.top || rect.top >= frame.bottom) continue;
      if (active && row.contains(active)) return {id,top:rect.top};
      if (!edited.has(id) && (!first || rect.top < first.top)) first = {id,top:rect.top};
    }
    return first;
  }

  clear(dispose = false) {
    this.generation++;
    this.stopFollowing();
    if (dispose) this.root.removeEventListener('scroll',this.scrolled);
    this.observer?.disconnect();
    this.observer = undefined;
    this.blocks.clear();
    this.lookup.clear();
    this.outside.clear();
    this.queued = false;
    this.root.classList.remove('has-windowed-pages');
    if (dispose || this.measured.size > 500) this.measured.clear();
  }

  add(parent: HTMLElement, nodes: PageNode[], start: number, draw: Block['draw'], release: Block['release'], defer = false) {
    const Observer = this.root.ownerDocument.defaultView?.IntersectionObserver;
    if (!this.observer && Observer) {
      const run = this.generation;
      this.observer = new Observer(entries => {
        if (run === this.generation) this.update(entries);
      }, {root: this.root, rootMargin: '850px 0px'});
      this.root.classList.add('has-windowed-pages');
    }
    const element = parent.createDiv({cls: 'bui-pages-block', attr: {role: 'presentation'}});
    const layout = parent.closest('.is-by-date') ? 'date' : 'tree';
    const key = layout + '\n' + nodes[0].id + '\n' + nodes.length + '\n' + nodes[nodes.length - 1].id;
    const block: Block = {element, nodes, key, draw, release, mounted: false};
    this.blocks.set(element,block);
    for (const node of nodes) this.lookup.set(node.id,block);
    if ((!start && (!defer || !this.observer)) || nodes.some(this.keep)) this.mount(block);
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
    if (block && !block.mounted) {
      this.mount(block);
      if (this.observer) this.outside.add(block);
    }
  }

  get revealed() {return this.destination;}

  /** Scroll only this tree, never the editor or another split. */
  show(row:HTMLElement, footerTop?:number) {
    const frame=this.root.getBoundingClientRect();
    const rect=row.getBoundingClientRect();
    // The phone drawer often has no layout box when a file-open event
    // arrives. Keep only the latest destination until the drawer can lay
    // out its rows. Never use an old footer coordinate after rotation.
    if (!frame.height || !rect.height) {
      if (this.root.contains(row)) this.reveal(row);
      return;
    }
    const bottom=Math.min(footerTop ?? frame.bottom,frame.bottom);
    if (rect.top<frame.top || rect.bottom>bottom) {
      const inset=contextOffset(this.root,row,rect.top,bottom-frame.top-rect.height);
      this.root.scrollTop+=rect.top-frame.top-inset;
    }
    this.reveal(row);
  }

  /** Keep the trigger on screen. At the lower edge, reveal up to two rows
   * so a tap that opens a folder never looks like a missed tap. */
  disclose(parent:HTMLElement,first?:HTMLElement,second?:HTMLElement) {
    const frame=this.root.getBoundingClientRect();
    if (!frame.height) return;
    const head=parent.getBoundingClientRect();
    if (!head.height || head.bottom<=frame.top || head.top>=frame.bottom) return;
    const initial=first?.getBoundingClientRect();
    if (initial?.height && initial.bottom>frame.bottom-.5) {
      const more=second?.getBoundingClientRect();
      const end=more?.height && more.top>=initial.bottom-.5 ? more.bottom : initial.bottom;
      const shift=Math.min(head.top-frame.top-4,end-frame.bottom+6);
      if (shift>0) this.root.scrollTop+=shift;
    }
    this.reveal(parent);
  }

  /** The block immediately before an explicitly revealed row can still have
   * a few pixels visible. It may double in height when its titles wrap. */
  reveal(row: HTMLElement) {
    if (this.destination!==row) {
      this.stopFollowing();
      this.destination = row;
    }
    const Observer=this.root.ownerDocument.defaultView?.ResizeObserver;
    this.snapshot(!!Observer);
    if (!this.destination || this.resize || !Observer) return;
    this.resize=new Observer(()=>{
      if (this.destination!==row) return;
      if (!this.root.contains(row)) {this.stopFollowing();return;}
      const frame=this.root.getBoundingClientRect(), target=row.getBoundingClientRect();
      if (!frame.height || !target.height) return;
      if (!this.position) {this.show(row);return;}
      const offset=Math.min(this.position.offset,Math.max(0,frame.height-target.height));
      const shift=target.top-frame.top-offset;
      if (Math.abs(shift)>1) this.root.scrollTop+=shift;
      this.snapshot();
    });
    this.resize.observe(this.root);
    this.resize.observe(row);
    // A title above the destination can wrap even when the destination itself
    // does not. One tree observer suffices regardless of the number of rows.
    const tree=row.closest('.bui-pages-tree');
    if (tree) this.resize.observe(tree);
  }

  private stopFollowing() {
    this.resize?.disconnect();
    this.resize=undefined;
    this.position=undefined;
    this.destination=undefined;
  }

  private snapshot(waitForLayout=false) {
    if (!this.destination) return;
    const frame=this.root.getBoundingClientRect();
    const target=this.destination.getBoundingClientRect();
    if (waitForLayout && (!frame.height || !target.height)) {this.position=undefined;return;}
    if (!frame.height || !target.height || target.top>=frame.bottom || target.bottom<=frame.top) {
      this.stopFollowing();
      return;
    }
    this.position={offset:target.top-frame.top,top:this.root.scrollTop,width:frame.width,
      height:frame.height,total:this.root.scrollHeight};
  }

  private scrolled=()=>{
    const before=this.position;
    if (!before || Math.abs(this.root.scrollTop-before.top)<1) return;
    const frame=this.root.getBoundingClientRect();
    // The browser clamps scrollTop on rotation *before* ResizeObserver. Keep
    // the old anchor for that callback, but respect deliberate manual scrolling.
    if (Math.abs(frame.width-before.width)>.5 || Math.abs(frame.height-before.height)>.5 ||
        this.root.scrollHeight!==before.total) return;
    this.snapshot();
  };

  private retained(block: Block) {
    return block.nodes.some(this.keep) || block.element.contains(this.root.ownerDocument.activeElement);
  }

  /** An observer doesn't send a second "left the viewport" event when a
   * formerly focused, dragged or selected row stops being protected. */
  trim() {
    if (this.queued || !this.outside.size) return;
    const generation = this.generation;
    this.queued = true;
    void Promise.resolve().then(() => {
      if (generation !== this.generation) return;
      this.queued = false;
      const drop: Block[] = [];
      const frame = this.root.getBoundingClientRect();
      for (const block of this.outside) {
        if (this.retained(block)) continue;
        const rect = block.element.getBoundingClientRect();
        if (rect.height && rect.bottom > frame.top && rect.top < frame.bottom) continue;
        if (rect.height > 0) this.measured.set(block.key,rect.height);
        drop.push(block);
      }
      for (const block of drop) this.space(block);
    });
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
    this.outside.delete(block);
    const el = block.element, size = this.measured.get(block.key);
    el.style.setProperty('--bui-pages-size', size ? size + 'px' :
      `calc(${block.nodes.length} * var(--bui-page-estimate, var(--bui-sidebar-row-height, 30px)))`);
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
      if (entry.isIntersecting) {
        this.outside.delete(block);
        if (!block.mounted) mount.push(block);
      } else if (block.mounted) {
        if (this.retained(block)) this.outside.add(block);
        else release.push(block);
      }
    }
    if (!mount.length && !release.length) return;
    // Measure before writing. A wrapped title or larger system font can make
    // a block taller than its estimate. Changing a block entirely above the
    // reading position must not move the text under the user's finger.
    const frame = this.root.getBoundingClientRect();
    const anchor = this.destination && this.root.contains(this.destination) ? this.destination.getBoundingClientRect() : undefined;
    // Stop following as soon as the user scrolls away. Heights in a nested
    // fractional layout can differ by a subpixel across the two DOM reads.
    const visible = anchor && anchor.bottom > frame.top && anchor.top < frame.bottom;
    const top = visible ? Math.max(frame.top,anchor.top) : frame.top;
    const above = new Map<Block,number>();
    for (const block of mount) {
      const rect = block.element.getBoundingClientRect();
      if (rect.bottom <= top + .5 && rect.height > 0) above.set(block, rect.height);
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
    if (this.position) this.snapshot();
  }
}
