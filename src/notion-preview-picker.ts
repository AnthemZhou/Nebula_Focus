import {isImeKey} from './ime-key';
import {Modal,setIcon,type App,type TFile} from 'obsidian';
import {fitMobileSheet} from './mobile-sheet';
import {distinguish,memberLabel,titleKey,type RelatedItem} from './notion-related';
import type {RuleRow,RuleSources} from './notion-rule-model';
import {aliasNames} from './notion-view-model';

type Draft={row:RuleRow;rows:Map<string,RuleRow>;sources:RuleSources};
type Sample=RelatedItem & {search:string;position?:number};
const normalize=(s:string)=>s.trim().normalize('NFKC').toLocaleLowerCase();

class PreviewPicker extends Modal {
  private release?:()=>void;
  constructor(app:App,private items:Sample[],private current:string,private choose:(id:string)=>boolean,
    private jump=false) {super(app);}
  onOpen() {
    const host=this.contentEl;
    this.release=fitMobileSheet(host);
    this.modalEl.addClass('nf-group-sheet','nf-preview-sheet');
    this.setTitle(this.jump?'跳转到记录':'切换预览记录');
    const search=host.createEl('input',{type:'search',placeholder:this.jump?'搜索名称、别名或 #序号':'搜索名称或别名',attr:{'aria-label':'搜索预览记录'}});
    const status=host.createDiv({cls:'nf-group-hint',attr:{role:'status'}});
    const list=host.createDiv({cls:'nf-group-options',attr:{role:'group','aria-label':'预览记录'}});
    const render=()=>{
      list.empty();
      const query=normalize(search.value);
      const number=this.jump && /^#[1-9]\d*$/.test(query)?Number(query.slice(1)):0;
      const visible=number?this.items.filter(item=>item.position===number):query?
        this.items.filter(item=>item.search.includes(query) || String(item.position ?? '')===query):this.items;
      status.setText(!visible.length?'找不到匹配的记录':query?'找到 '+visible.length+' 条':
        this.jump?'当前列表共 '+visible.length+' 条':'仅切换预览。保存后将应用到全部 '+visible.length+' 条记录。');
      let next=0;
      const append=()=>{
        for (const item of visible.slice(next,next+40)) {
          const button=list.createEl('button',{cls:'nf-sample-row',attr:{type:'button'}});
          const title=button.createSpan({text:item.name});
          if (item.description) title.createEl('small',{text:item.description});
          if (item.position) button.createSpan({cls:'nf-sample-number',text:'#'+item.position});
          if (item.id===this.current) {
            button.setAttribute('aria-current','true');
            setIcon(button.createSpan({attr:{'aria-hidden':'true'}}),'check');
          }
          button.onclick=()=>{
            if (this.choose(item.id)) this.close();
            else {
              button.disabled=true;
              status.setText('记录已改变，请重新选择。');
              host.scrollTop=0;
            }
          };
        }
        next+=40;
        if (next<visible.length) {
          const more=list.createEl('button',{text:'显示更多',attr:{type:'button'}});
          more.onclick=()=>{more.remove();append();};
        }
      };
      append();
      host.scrollTop=0;
      search.onkeydown=event=>{
        if (isImeKey(event) || event.key!=='Enter' || !query || visible.length!==1) return;
        event.preventDefault();
        list.querySelector<HTMLButtonElement>('.nf-sample-row')?.click();
      };
    };
    search.oninput=render;
    render();
    if (!host.closest('body:is(.is-mobile,.is-phone)')) search.focus();
  }
  onClose() {this.release?.();this.contentEl.empty();}
}

export function jumpToCard(app:App,title:string,files:TFile[],index:number,choose:(at:number)=>void) {
  const items=files.map((file,i)=>{
    const properties:Record<string,unknown>=app.metadataCache.getFileCache(file)?.frontmatter ?? {};
    const name=memberLabel({key:file.path,properties,source:''},title);
    const search=normalize([name,...aliasNames(properties.aliases)].join(' '));
    return {id:String(i),name,position:i+1,search};
  });
  const paths=files.map(file=>file.path);
  const current=items[index];
  if (index>0) items.unshift(...items.splice(index,1));
  new PreviewPicker(app,items,current.id,id=>{
    const at=Number(id);
    if (files[at].path!==paths[at] || app.vault.getFileByPath(paths[at])!==files[at]) return false;
    choose(at);
    return true;
  },true).open();
}

// Preview only an in-scope row. Never turn a search string into a vault path.
// Re-read the workspace on selection so a refresh cannot resurrect stale data.
export function previewSwitcher(app:App,caption:HTMLElement,current:()=>Draft,pick:(next:RuleRow)=>void) {
  return ()=>{
    const {row,rows,sources}=current();
    const title=titleKey(sources,row.source);
    const label=row.key?'预览 · '+memberLabel(row,title):'空记录预览';
    caption.title=label;
    let others=false;
    for (const other of rows.values()) if (other.source===row.source && other.key!==row.key) {others=true;break;}
    if (!others) {caption.setText(label);return;}
    const trigger=caption.querySelector<HTMLButtonElement>('button') ?? caption.createEl('button',{
      cls:'nf-preview-switch',attr:{type:'button','aria-haspopup':'dialog','aria-label':'切换预览记录'}});
    if (caption.firstChild!==trigger) caption.replaceChildren(trigger);
    trigger.setAttribute('aria-description',label);
    trigger.empty();
    trigger.createSpan({text:label});
    setIcon(trigger.createSpan({attr:{'aria-hidden':'true'}}),'chevrons-up-down');
    trigger.onclick=()=>{
      const items:Sample[]=[];
      const files=new Map<string,TFile|null>();
      for (const candidate of rows.values()) {
        if (candidate.source!==row.source) continue;
        const name=memberLabel(candidate,title);
        items.push({id:candidate.key,name,search:normalize([name,...aliasNames(candidate.properties.aliases)].join(' '))});
        files.set(candidate.key,app.vault.getFileByPath(candidate.key));
      }
      distinguish(items);
      const active=items.findIndex(item=>item.id===row.key);
      if (active>0) items.unshift(...items.splice(active,1));
      new PreviewPicker(app,items,row.key,id=>{
        const latest=current().rows.get(id),file=files.get(id);
        if (!caption.isConnected || !latest || latest.source!==row.source || !file || file.path!==id ||
          file!==app.vault.getFileByPath(id) || app.metadataCache.getFileCache(file)?.frontmatter?.nf_source_collection!==row.source) return false;
        pick(latest);
        return true;
      }).open();
    };
  };
}
