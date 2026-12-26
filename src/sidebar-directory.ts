import type {PageNode} from './page-tree';
import {pageParents, readableName} from './sidebar-catalog';

// Kept per view, never written to frontmatter or a sharing/sync preference.
export type DirectoryStep = {id:string; expanded:string[]};

/** An isolated branch has its own disclosure state. The back button restores
 * the previous location, including when we entered it from a pinned shortcut. */
export class SidebarDirectory {
  private steps: DirectoryStep[] = [];
  private opened = new Set<string>();
  private current?: PageNode;

  get node() {return this.current;}
  get title() {return this.current && readableName(this.current.title, '未命名目录');}

  snapshot(): DirectoryStep[] {
    this.saveExpanded();
    return this.steps.map(step=>({...step,expanded:[...step.expanded]}));
  }

  restore(snapshot: DirectoryStep[], index: ReadonlyMap<string,PageNode>) {
    this.steps = snapshot.map(step=>({...step,expanded:[...step.expanded]}));
    this.resolve(index, true);
  }

  resolve(index: ReadonlyMap<string,PageNode>, restoring = false) {
    const previous = this.current;
    let current: PageNode | undefined;
    while (this.steps.length) {
      const step = this.steps[this.steps.length-1];
      current = index.get(step.id);
      if (current && (current.folderPath || current.children.length)) break;
      current = undefined;
      this.steps.pop();
    }
    this.current = current;
    if (restoring || current?.id !== previous?.id) this.opened = new Set(this.steps.at(-1)?.expanded);
  }

  contains(node: PageNode, index: ReadonlyMap<string,PageNode>) {
    return !this.current || pageParents(node,index).some(parent=>parent.id===this.current?.id);
  }

  enter(node: PageNode) {
    if (node.id === this.current?.id || (!node.children.length && !node.folderPath)) return false;
    this.saveExpanded();
    const previous = this.steps.findIndex(step=>step.id===node.id);
    if (previous >= 0) this.steps.length = previous+1;
    else this.steps.push({id:node.id, expanded:[]});
    this.opened = new Set(this.steps.at(-1)?.expanded);
    this.current = node;
    return true;
  }

  back(index: ReadonlyMap<string,PageNode>, all = false) {
    const previous = all ? this.steps[0] : this.steps.at(-1);
    if (!previous) return;
    this.steps.length = all ? 0 : this.steps.length-1;
    this.resolve(index,true);
    return previous;
  }

  private saveExpanded() {
    const step = this.steps.at(-1);
    if (step) step.expanded = Array.from(this.opened);
  }

  resetExpanded() {this.opened.clear();}
  isExpanded(id: string) {return this.opened.has(id);}
  setExpanded(id: string, expanded: boolean) {
    if (expanded) this.opened.add(id);
    else this.opened.delete(id);
  }
}
