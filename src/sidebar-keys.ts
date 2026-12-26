import type {PageNode} from './page-tree';

const normalize = (text: string) => text.normalize('NFKC').toLocaleLowerCase();

/** Tree-style incremental selection is restricted to visible rows. It never
 * opens a file or writes to the user's search history. */
export class SidebarTypeahead {
  private prefix = '';
  private at = 0;
  private last?: PageNode;
  private names = new WeakMap<PageNode,string>();

  reset() {this.prefix = ''; this.last = undefined;}

  next(rows: PageNode[], index: number, key: string, at: number) {
    if (!rows.length || index < 0) return;
    if (at - this.at > 750 || at < this.at || this.last !== rows[index]) this.reset();
    const character = normalize(key);
    // Repeated initials cycle, while a second distinct character refines
    // the current match first. Leading decorative symbols are optional.
    const prefix = this.prefix === character ? character : this.prefix + character;
    const find = (value:string, start:number) => {
      for (let offset = start; offset < rows.length+start; offset++) {
        const node = rows[(index+offset) % rows.length];
        let name = this.names.get(node);
        if (name === undefined) {
          name = normalize(node.title).trim();
          this.names.set(node,name);
        }
        if (name.startsWith(value) || name.replace(/^[^\p{L}\p{N}]+/u,'').startsWith(value)) return node;
      }
    };
    this.at = at;
    this.prefix = prefix;
    this.last = find(prefix,prefix === character ? 1 : 0);
    if (!this.last && prefix !== character) {
      this.prefix = character;
      this.last = find(character,1);
    }
    return this.last;
  }
}

export function pageStep(viewHeight: number, rowHeight: number) {
  if (!viewHeight || !rowHeight) return 8;
  return Math.max(1,Math.floor(viewHeight / rowHeight)-1);
}
