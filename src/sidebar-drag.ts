import type {PageNode} from './page-tree';

interface Gesture {
  pointer: number;
  row: HTMLElement;
  source: PageNode;
  pinned: boolean;
  x: number;
  y: number;
  peers?: Map<string, PageNode>;
  candidate?: {target: PageNode; row: HTMLElement; after: boolean};
  frame?: number;
  previous?: number;
}

interface SidebarOrder {
  siblings(node: PageNode, pinned: boolean): PageNode[];
  move(source: PageNode, target: PageNode, after: boolean, pinned: boolean): void;
  release(): void;
}

/** Pointer capture keeps desktop drops in Obsidian. Touch continues to scroll
 * normally and can reorder through the row menu. Only the presentation order
 * of siblings (or pins) can be changed. */
export class SidebarDrag {
  private gesture?: Gesture;
  private win: Window;
  private releaseTimer?: number;

  constructor(private scroll: HTMLElement, private order: SidebarOrder) {
    this.win = scroll.ownerDocument.defaultView!;
  }

  get sourceId() {return this.gesture?.source.id;}
  get suppressClick() {return !!this.gesture?.peers || this.releaseTimer !== undefined;}

  bind(row: HTMLElement, source: PageNode, pinned = false) {
    row.addEventListener('pointerdown', event => {
      const button = (event.target as HTMLElement).closest('button');
      if (event.button !== 0 || event.pointerType === 'touch' ||
        (button && !(pinned && button.classList.contains('bui-page-favorite-open')))) return;
      this.dispose();
      row.focus({preventScroll:true});
      try {row.setPointerCapture?.(event.pointerId);} catch {return;}
      this.gesture = {row, source, pinned, pointer:event.pointerId, x:event.clientX, y:event.clientY};
      this.win.addEventListener('blur', this.cancel);
    });
    const current = (event: PointerEvent) => this.gesture?.row === row && this.gesture.pointer === event.pointerId;
    row.addEventListener('pointermove', event => {
      if (!current(event)) return;
      const drag = this.gesture!;
      if (!drag.peers) {
        if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 5) return;
        drag.peers = new Map(this.order.siblings(source, pinned).map(node => [node.id, node]));
        drag.peers.delete(source.id);
        row.classList.add('is-dragging');
      }
      event.preventDefault();
      drag.x = event.clientX; drag.y = event.clientY;
      this.hitTest(drag);
      if (drag.frame === undefined && this.speed(drag)) this.schedule(drag);
    });
    row.addEventListener('pointerup', event => {
      if (!current(event)) return;
      const drag = this.gesture!;
      if (drag.peers) {
        event.preventDefault(); event.stopPropagation();
        drag.x = event.clientX; drag.y = event.clientY;
        this.hitTest(drag);
      }
      const drop = drag.candidate;
      this.cancel();
      if (drop) this.order.move(source,drop.target,drop.after,pinned);
    });
    const abort = (event: PointerEvent) => {if (current(event)) this.cancel();};
    row.addEventListener('pointercancel', abort);
    row.addEventListener('lostpointercapture', abort);
  }

  private hitTest(drag: Gesture) {
    const row = this.scroll.ownerDocument.elementFromPoint(drag.x,drag.y)
      ?.closest<HTMLElement>(drag.pinned ? '.bui-page-favorite' : '.bui-page-row');
    const target = row && this.scroll.contains(row) && drag.peers?.get(row.dataset.id ?? '');
    const bounds = target && row.getBoundingClientRect();
    const after = !!bounds && drag.y > bounds.top + bounds.height / 2;
    const previous = drag.candidate;
    if (previous && previous.row === row && previous.after === after && target) return;
    previous?.row.classList.remove('drop-before','drop-after');
    drag.candidate = undefined;
    if (target && row) {
      drag.candidate = {row,target,after};
      row.classList.add(after ? 'drop-after' : 'drop-before');
    }
  }

  // Continue while a stationary pointer is held at an edge, including over
  // section headings and the spacers of not-yet-mounted blocks.
  private speed({x,y}: Gesture) {
    const {left,right,top,bottom,height} = this.scroll.getBoundingClientRect();
    const band = Math.min(40,height/4);
    if (!band || x < left || x > right || y < top || y > bottom) return 0;
    const delta = Math.max(0, y - bottom + band) - Math.max(0, top + band - y);
    return delta * 720 / band;
  }

  private schedule(drag: Gesture) {
    drag.frame = this.win.requestAnimationFrame(time => {
      drag.frame = undefined;
      if (drag !== this.gesture) return;
      if (!this.scroll.isConnected || !drag.row.isConnected) {this.cancel(); return;}
      const velocity = this.speed(drag);
      const elapsed = drag.previous === undefined ? 16 : Math.min(32,time-drag.previous);
      const before = this.scroll.scrollTop;
      if (velocity) this.scroll.scrollTop += Math.sign(velocity) * Math.max(1, Math.abs(velocity * elapsed / 1000));
      if (before === this.scroll.scrollTop) {drag.previous = undefined; return;}
      drag.previous = time;
      this.hitTest(drag);
      this.schedule(drag);
    });
  }

  cancel = () => {
    const drag = this.gesture;
    if (!drag) return;
    this.gesture = undefined;
    this.win.removeEventListener('blur', this.cancel);
    if (drag.frame !== undefined) this.win.cancelAnimationFrame(drag.frame);
    drag.candidate?.row.classList.remove('drop-before','drop-after');
    drag.row.classList.remove('is-dragging');
    if (drag.peers) this.releaseTimer = this.win.setTimeout(() => {this.releaseTimer = undefined;},0);
    if (drag.row.hasPointerCapture?.(drag.pointer)) drag.row.releasePointerCapture(drag.pointer);
    this.order.release();
  };

  dispose() {
    this.cancel();
    if (this.releaseTimer !== undefined) this.win.clearTimeout(this.releaseTimer);
    this.releaseTimer = undefined;
  }
}
