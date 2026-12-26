import {compareRecent, flattenPages, type PageNode} from './page-tree';
import {indexSidebarNodes, pageParents} from './sidebar-catalog';

export type ActivityPeriod = '未来日期' | '今天' | '昨天' | '近七天' | '近三十天' | '更早' | '时间未知';
export type ActivityGroup = {period: ActivityPeriod; items: PageNode[]};
export interface ActivityChange {
  files: Set<PageNode>;
  times: Set<PageNode>;
  moved: Set<PageNode[]>;
}

/** A merged folder's timestamp is the newest descendant for outline sorting.
 * In a flat list it is the note that was edited, never all its ancestors. */
export function fileTime(node: PageNode) {
  const time = node.fileModifiedTime ?? node.modifiedTime ?? 0;
  return time > 0 && time <= 8640000000000000 ? time : 0;
}

function calendarDay(date: Date) {
  // The day after a daylight saving transition might be only 23 hours later.
  return Date.UTC(date.getFullYear(),date.getMonth(),date.getDate()) / 86400000;
}

export function activityPeriod(time: number, today: Date): ActivityPeriod {
  if (!time) return '时间未知';
  const days = calendarDay(today) - calendarDay(new Date(time));
  if (days < 0) return '未来日期';
  if (days === 0) return '今天';
  if (days === 1) return '昨天';
  if (days < 7) return '近七天';
  if (days < 30) return '近三十天';
  return '更早';
}

/** Use only the visible tree. A pinned alias does not become a second edit. */
export function activityGroups(nodes: PageNode[], today: Date): ActivityGroup[] {
  const unique = new Map<string,PageNode>();
  for (const node of flattenPages(nodes)) {
    if (node.filePath && !unique.has(node.filePath)) unique.set(node.filePath,node);
  }
  const ordered = [...unique.values()].sort((a,b)=>fileTime(b)-fileTime(a));
  const groups: ActivityGroup[] = [];
  for (const node of ordered) {
    const period = activityPeriod(fileTime(node),today);
    let group = groups.at(-1);
    if (group?.period !== period) {
      group = {period,items:[]};
      groups.push(group);
    }
    group.items.push(node);
  }
  return groups;
}

export function activityStamp(time: Date, today: Date, includeClock = false) {
  const clock = time.toTimeString().slice(0,5);
  if (time.toDateString() === today.toDateString()) return clock;
  const short = `${time.getMonth() + 1}/${time.getDate()}`;
  const date = time.getFullYear() === today.getFullYear() ? short : `${time.getFullYear()}/${short}`;
  return includeClock ? date + ' ' + clock : date;
}

/** Apply an edit batch to one cached, time-sorted tree. Only the paths and
 * timestamp metadata are used. Renames, title changes and settings changes
 * invalidate this snapshot and continue through the full builder. */
export class ActivityIndex {
  private lookup: Map<string,PageNode>;

  constructor(readonly root: PageNode[]) {
    this.lookup = indexSidebarNodes(flattenPages(root));
  }

  apply(edits: ReadonlyMap<string,number>): ActivityChange {
    const files = new Set<PageNode>(), times = new Set<PageNode>(), moved = new Set<PageNode[]>();
    const parents = new Map<PageNode,number>();
    const lists = new Set<PageNode[]>();
    const changed = (node: PageNode, time: number) => {
      if (node.modifiedTime === time) return;
      node.modifiedTime = time;
      times.add(node);
      lists.add(this.lookup.get(node.parent)?.children ?? this.root);
    };
    for (const [path,time] of edits) {
      const node = this.lookup.get(path);
      if (!node || node.filePath !== path || time === (node.fileModifiedTime ?? node.modifiedTime)) continue;
      files.add(node);
      const ancestors = pageParents(node,this.lookup);
      // A folder note can also be directly edited. Preserve that timestamp
      // when one of its children is newer or moves back in time after sync.
      if (node.folderPath) {
        node.fileModifiedTime = time;
        ancestors.push(node);
      } else changed(node,time);
      ancestors.forEach((parent,index) => parents.set(parent,index));
    }
    for (const [parent] of [...parents].sort((a,b)=>b[1]-a[1])) {
      const time = parent.children.reduce((max,child)=>Math.max(max,child.modifiedTime ?? 0),parent.fileModifiedTime ?? 0);
      changed(parent,time);
    }
    for (const list of lists) {
      if (!list.some((node,i)=>i>0 && compareRecent(list[i-1],node)>0)) continue;
      list.sort(compareRecent);
      moved.add(list);
    }
    return {files,times,moved};
  }
}

export function sameActivity(a: readonly ActivityGroup[], b: readonly ActivityGroup[]) {
  return a.length === b.length && a.every(({period,items},i) => b[i].period === period &&
    items.length === b[i].items.length && items.every((node,j) => node === b[i].items[j]));
}

/** Calendar labels and groups must also change when no file is edited,
 * including a phone waking after the local midnight timer was suspended. */
export class ActivityCalendar {
  private active = false;
  private timer?: number;
  private day?: string;
  constructor(private win: Window, private redraw: () => void, private now = () => new Date()) {}

  setActive(active: boolean) {
    if (active === this.active) return;
    this.active = active;
    if (active) {
      this.win.document.addEventListener('visibilitychange',this.check);
      this.win.addEventListener('focus',this.check);
      this.check();
    } else {
      this.win.document.removeEventListener('visibilitychange',this.check);
      this.win.removeEventListener('focus',this.check);
      this.win.clearTimeout(this.timer);
      this.day = undefined;
    }
  }

  private check = () => {
    if (!this.active) return;
    this.win.clearTimeout(this.timer);
    const now = this.now();
    const next = new Date(now.getFullYear(),now.getMonth(),now.getDate()+1);
    this.timer = this.win.setTimeout(this.check,Math.max(1000,next.getTime()-now.getTime()+100));
    const day = now.toDateString() + '/' + now.getTimezoneOffset();
    const changed = this.day !== undefined && this.day !== day;
    this.day = day;
    if (changed) this.redraw();
  };
}
