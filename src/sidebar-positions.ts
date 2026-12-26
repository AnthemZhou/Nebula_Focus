import type {PageSort} from './page-tree';

type Anchor = {id:string; offset:number; pinned:boolean};
type Position = {scroll:number; anchors:Anchor[]};
export type ReadingPlaces = [string, Position][];

/** A position belongs to a particular view of a particular branch. Keep only
 * a few nearby ids, never live nodes or a persistent file history. */
export class SidebarPositions {
  private current?: string;
  private saved = new Map<string,Position>();

  constructor(private scroller: HTMLElement, private revealed:()=>HTMLElement|undefined) {}

  private remember() {
    const key=this.current;
    if (!key) return;
    const scroll=Math.max(0,this.scroller.scrollTop);
    const anchors:Anchor[]=[];
    if (scroll>7) {
      const frame=this.scroller.getBoundingClientRect();
      // DOM order covers the pinned copy first. Never restore that copy in
      // place of a selected record deep in the original directory.
      const add=(row:HTMLElement)=>{
        const rect=row.getBoundingClientRect();
        if (!rect.height || !row.dataset.id || rect.bottom<=frame.top || rect.top>=frame.bottom) return;
        anchors.push({id:row.dataset.id,offset:rect.top-frame.top,pinned:row.classList.contains('bui-page-favorite')});
      };
      // A previous explicit location is stronger than a sliver of text
      // above it, especially if that text reflows while switching views.
      const target=this.revealed();
      if (target && frame.height && this.scroller.contains(target)) add(target);
      if (frame.height) for (const row of this.scroller.querySelectorAll<HTMLElement>('.bui-page-row, .bui-page-favorite')) {
        if (row!==target) add(row);
        if (anchors.length===3) break;
      }
    }
    this.saved.delete(key);
    this.saved.set(key,{scroll,anchors});
    if (this.saved.size>24) {
      // The four root views must survive browsing many small folders.
      for (const name of this.saved.keys()) if (!name.endsWith('\n')) {this.saved.delete(name);break;}
    }
  }

  switchTo(folder:string|undefined, sort:PageSort, dates:boolean) {
    const key=(dates?'dates':sort)+'\n'+(folder??'');
    if (key===this.current) return;
    this.remember();
    this.current=key;
    return this.saved.get(key) ?? {scroll:0,anchors:[]};
  }

  apply(place:Position, find:(id:string)=>HTMLElement|undefined) {
    for (const {id,offset,pinned} of place.anchors) {
      const row=pinned ? [...this.scroller.querySelectorAll<HTMLElement>('.bui-page-favorite')].find(r=>r.dataset.id===id) : find(id);
      if (!row) continue;
      const frame=this.scroller.getBoundingClientRect(),rect=row.getBoundingClientRect();
      if (!frame.height || !rect.height) continue;
      // A rotated display may wrap titles onto fewer lines than before.
      const top=Math.min(Math.max(0,frame.height-rect.height), Math.max(1-rect.height,offset));
      this.scroller.scrollTop+=rect.top-frame.top-top;
      return row;
    }
    this.scroller.scrollTop=place.scroll;
  }

  snapshot():ReadingPlaces {
    this.remember();
    return [...this.saved.entries()];
  }

  restore(places?:ReadingPlaces) {
    this.current=undefined;
    this.saved=new Map(places);
  }
}
