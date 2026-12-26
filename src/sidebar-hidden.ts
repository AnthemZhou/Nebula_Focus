import {fitMobileSheet} from './mobile-sheet';
import {type App, Modal, Notice, setIcon} from 'obsidian';
import {flattenPages, type PageNode, readHiddenPagePaths} from './page-tree';
import {indexSidebarNodes, pageLocation, pageParents, readableName} from './sidebar-catalog';

/** A folder note or database can have a second file outside its directory.
 * Hiding only the folder would leave that file as a new top-level row. */
export function hiddenForNode(node: PageNode) {
  const folder = node.folderPath;
  const paths = folder ? [folder] : [];
  if (node.filePath && (!folder || !node.filePath.startsWith(folder + '/'))) paths.push(node.filePath);
  const normalized = readHiddenPagePaths(paths);
  return paths.every(path => normalized.includes(path)) ? paths : [];
}

type Entry = {title: string; where: string; paths: string[]; icon: string};
type Restore = (paths: readonly string[]) => Promise<boolean>;

function entriesFor(paths: string[], nodes: PageNode[]) {
  const index = indexSidebarNodes(flattenPages(nodes));
  const groups = new Map<string,Entry>();
  for (const path of paths) {
    const node = index.get(path);
    const key = node?.id ?? path;
    const group = groups.get(key);
    if (group) { group.paths.push(path); continue; }
    const parts = path.split('/');
    const basename = (parts.pop() ?? '').replace(/\.(md|base|canvas)$/i,'');
    const title = readableName(node?.title ?? basename, '未命名项目');
    const where = node ? pageLocation(pageParents(node,index)) :
      parts.map(part => readableName(part,'未命名文件夹')).join(' › ');
    const icon = node?.kind === 'database' ? 'table-2' : node?.kind === 'folder' ? 'folder' : 'file-text';
    groups.set(key,{title,where:where || '库的根目录',paths:[path],icon});
  }
  return [...groups.values()];
}

export function hiddenNotice(doc: Document, title: string, paths: string[], restore: Restore) {
  sidebarUndoNotice(doc,'已在侧栏隐藏「'+readableName(title)+'」',()=>restore(paths));
}

export function sidebarUndoNotice(doc:Document,text:string,restore:()=>Promise<boolean>) {
  const win = doc.win as Window & {createFragment: typeof createFragment};
  const message = win.createFragment();
  const body = message.createDiv({cls:'bui-hidden-notice'});
  body.createSpan({text});
  const undo = body.createEl('button',{text:'撤销',attr:{type:'button'}});
  const notice = new Notice(message, 7500);
  undo.onclick = event => {
    event.stopPropagation();
    if (undo.disabled) return;
    undo.disabled = true;
    void restore().then(ok => {
      if (ok) notice.hide();
      else undo.disabled = false;
    });
  };
}

/** Show only explicitly hidden paths, including old paths that no longer
 * resolve. A restore never mutates vault content or unrelated preferences. */
export class HiddenItemsModal extends Modal {
  private releaseSheet?: () => void;
  private closed = false;
  constructor(app: App, private readonly source: () => {paths: string[]; nodes: PageNode[]},
    private readonly restore: Restore) { super(app); }

  onClose() {
    this.releaseSheet?.();
    this.closed = true;
  }
  onOpen() {
    this.releaseSheet = fitMobileSheet(this.contentEl);
    this.setTitle('已隐藏的项目');
    this.modalEl.classList.add('bui-hidden-modal');
    const host = this.contentEl;
    host.createEl('p',{cls:'setting-item-description',text:'只影响页面侧栏和置顶。文件仍在库里，恢复后会回到原来的目录。'});
    const field = host.createEl('input',{type:'search',attr:{placeholder:'查找名称或上级目录','aria-label':'搜索已隐藏的项目'}});
    const results = host.createDiv({cls:'bui-hidden-list'});
    const status = host.createDiv({cls:'bui-hidden-status',attr:{role:'status','aria-live':'polite'}});
    let busy = false;
    const getEntries = () => {
      const {paths,nodes} = this.source();
      return entriesFor(paths,nodes);
    };
    let entries = getEntries();
    let limit = 40;
    const display = () => {
      const query = field.value.trim().normalize('NFKC').toLowerCase();
      results.replaceChildren();
      field.hidden = entries.length < 6 && !query;
      const filtered = query ? entries.filter(e => (e.title+' '+e.where).normalize('NFKC').toLowerCase().includes(query)) : entries;
      if (!entries.length || !filtered.length) {
        status.textContent = entries.length ? '没有匹配的项目' : '没有隐藏的项目';
        return;
      }
      status.textContent = '';
      const more = results.createEl('button',{text:'显示更多', cls:'bui-hidden-more',attr:{type:'button'}});
      const add = (start: number) => {
        for (const [offset,entry] of filtered.slice(start,limit).entries()) {
          const row = results.createDiv({cls:'bui-hidden-item'});
          setIcon(row.createSpan({attr:{'aria-hidden':'true'}}),entry.icon);
          const info = row.createDiv({cls:'bui-hidden-name'});
          info.createDiv({text:entry.title}); info.createEl('small',{text:entry.where});
          const button = row.createEl('button',{text:'恢复',attr:{type:'button','aria-label':'恢复 ' + entry.title, 'aria-description':entry.where}});
          button.onclick = () => {
            if (busy || this.closed) return;
            busy = button.disabled = true;
            const top = results.scrollTop;
            const outer = host.scrollTop;
            void this.restore(entry.paths).then(ok => {
              busy = button.disabled = false;
              if (this.closed || !ok) return;
              entries = getEntries();
              const typing = field.ownerDocument.activeElement === field;
              display();
              if (!typing) {
                results.scrollTop = top;
                host.scrollTop = outer;
                const buttons = results.querySelectorAll<HTMLButtonElement>('.bui-hidden-item button');
                const next = buttons[Math.min(start + offset, buttons.length - 1)];
                if (next) next.focus({preventScroll:true});
                else if (!field.hidden) field.focus({preventScroll:true});
              }
              const blocked = entries.some(other => other.paths.some(parent =>
                entry.paths.some(path => path.startsWith(parent + '/'))));
              status.textContent = '已恢复「' + entry.title + '」' + (blocked ? '，还需恢复上级目录才能显示' : '');
            });
          };
        }
        more.hidden = limit >= filtered.length;
        results.append(more);
      };
      more.onclick = () => {limit += 40; add(limit - 40);};
      add(0);
    };
    field.oninput = () => {limit = 40; display(); results.scrollTop = 0;};
    display();
  }
}
