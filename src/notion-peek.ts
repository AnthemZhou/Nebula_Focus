import {CardEdit,canEditCardValue,type CardActions} from './notion-card-edit';
import {Modal, Notice, setIcon, type App, type EventRef, type TFile} from 'obsidian';
import {VisibilityStore} from './property-visibility';
import {noteHeader} from './note-source';
import {cardIcon, image, imagePath} from './notion-card-media';
import {property} from './notion-card-property';
import {renderBody} from './notion-page';
import {FormulaEditor,RollupEditor} from './notion-formula-editor';
import {computed} from './notion-rule-model';
import {findRules,loadRuleWorkspace} from './notion-rule-workspace';
import {numberText} from './notion-number';
import {renderRuleValue} from './notion-text-style';
import {asText,naked, type CardRow,type CardSettings} from './notion-view-model';

function keepExpanded(host:HTMLElement,path:string) {
  return host.dataset.file===path && !!host.querySelector('details.nf-peek-extra[open]');
}
function action(host:HTMLElement,label:string,icon:string,run:()=>void) {
  const button=host.createEl('button',{cls:'clickable-icon',attr:{'aria-label':label,title:label}});
  setIcon(button,icon);
  button.onclick=run;
  return button;
}

// Keep navigation stable even when a formula changes the active filter or sort.
// Every visit re-reads the selected note, not the card's earlier field values.
export class CardPeek extends Modal {
  private generation=0;
  private subscription?:EventRef;
  private previous?:HTMLButtonElement;
  private next?:HTMLButtonElement;
  private position?:HTMLElement;
  private viewer?:HTMLElement;
  constructor(app:App,private rows:CardRow[],private index:number,private settings:CardSettings,private done:()=>void,private actions?:CardActions) {
    super(app);
    this.scope.register([], 'ArrowLeft',()=>{this.step(-1);return false;});
    this.scope.register([], 'ArrowRight',()=>{this.step(1);return false;});
  }
  onOpen() {
    this.modalEl.addClass('nf-card-peek');
    this.setTitle('记录预览');
    const bar=this.titleEl.createDiv({cls:'nf-peek-nav'});
    this.previous=action(bar,'上一条','chevron-left',()=>this.step(-1));
    this.position=bar.createSpan({attr:{'aria-live':'polite'}});
    this.next=action(bar,'下一条','chevron-right',()=>this.step(1));
    action(bar,'在新标签页中打开','external-link',()=>this.openFile(this.file,true));
    action(bar,'在当前页打开','maximize-2',()=>this.openFile(this.file,false));
    this.viewer=this.contentEl.createDiv({cls:'nf-peek-viewer'});
    this.subscription=this.app.metadataCache.on('changed',file=>{
      if (file===this.file) this.refresh(true);
    });
    this.refresh(false);
  }
  onClose() {
    this.generation++;
    if (this.subscription) this.app.metadataCache.offref(this.subscription);
    this.subscription=undefined;
    this.viewer=undefined;
    this.contentEl.empty();
    this.done();
  }
  private get file() {return this.rows[this.index].entry.file;}
  private step(by:number) {
    const destination=this.index+by;
    if (!this.viewer || destination<0 || destination>=this.rows.length) return;
    this.index=destination;
    this.refresh(false);
  }
  private openFile(file:TFile,tab:boolean) {
    if (this.app.vault.getFileByPath(file.path)!==file) {new Notice('找不到这条记录');return;}
    this.close();
    void this.app.workspace.getLeaf(tab?'tab':false).openFile(file);
  }
  private refresh(keep:boolean) {
    const id=++this.generation;
    const host=this.viewer!;
    const top=keep?this.contentEl.scrollTop:0;
    this.previous!.disabled=this.index===0;
    this.next!.disabled=this.index===this.rows.length-1;
    this.position!.setText(String(this.index+1)+' / '+String(this.rows.length));
    if (!keep) host.setText('正在读取记录…');
    void this.show(id,host).then(()=>{
      if (id===this.generation) this.contentEl.scrollTop=top;
    }).catch(()=>{
      if (id===this.generation) host.setText('无法预览这条记录，请打开原笔记查看。');
    });
  }
  private async show(id:number,host:HTMLElement) {
    const file=this.file, path=file.path, settings=this.settings;
    const rules=findRules(this.app,path);
    const [text,visibility,workspace]=await Promise.all([
      this.app.vault.cachedRead(file),new VisibilityStore(this.app).scope(file),
      rules ? loadRuleWorkspace(this.app,rules).catch(()=>null) : null,
    ]);
    if (this.generation!==id) return;
    if (file.path!==path || this.app.vault.getFileByPath(path)!==file) {host.setText('记录已移动或删除');return;}
    const {properties:values,contentStart}=noteHeader(text);
    const title=asText(values[settings.titleProperty]) ?? asText(values.title) ?? file.basename;
    const row={...this.rows[this.index],title,values};
    const open=(ref:string,tab=false)=>{
      const target=ref.split('#')[0];
      const dest=this.app.vault.getFileByPath(target) ?? this.app.metadataCache.getFirstLinkpathDest(target,path);
      if (dest) this.openFile(dest,tab);
      else new Notice('未找到本地链接');
    };
    const expanded=keepExpanded(host,path);
    host.dataset.file=path;
    host.empty();
    const cover=imagePath(this.app,row,values.nf_cover);
    if (cover) {
      const media=host.createDiv({cls:'nf-peek-banner'});
      image(media,cover,()=>media.remove());
    }
    const page=host.createDiv({cls:'nf-peek-page'});
    const heading=page.createEl('h2');
    cardIcon(heading,this.app,row,false);
    heading.createSpan({text:title});
    const source=workspace?.rows.get(path);
    const schema=source && workspace?.sources[source.source].properties;
    const primary=page.createDiv({cls:'nf-peek-props'});
    const extra=page.createEl('details',{cls:'nf-peek-extra'});
    extra.open=expanded;
    const summary=extra.createEl('summary');
    const secondary=extra.createDiv({cls:'nf-peek-props'});
    const shown=new Set(settings.columns.map(naked));
    const modes=new Map(Object.entries(visibility.values).map(([k,mode])=>[k.toLowerCase(),mode]));
    const keys=new Set([...shown,...Object.keys(values),...Object.keys(schema ?? {})]);
    const ranges=values.nf_date_ranges;
    for (const key of keys) {
      const mode=modes.get(key.toLowerCase());
      if (mode==='hidden' || key.startsWith('nf_') || key==='aliases' || key===settings.titleProperty ||
          (key==='title' && title===values.title) || key.startsWith('file.') || key.startsWith('formula.')) continue;
      const raw=values[key],spec=schema?.[key];
      const editable=!!(source && spec && computed(spec.type) && rules);
      const definition=settings.fields[key],database=settings.layout.database,actions=this.actions;
      const change=!!(database && actions && settings.folder && path.startsWith(settings.folder+'/') &&
        settings.collection && settings.collection===values.nf_source_collection && canEditCardValue(key,definition,values,workspace,path));
      if (!editable && !change && mode!=='shown' && (raw==null || raw==='' || Array.isArray(raw) && !raw.length)) continue;
      const direct=mode==='shown' || (mode!=='folded' && shown.has(key));
      const line=(direct?primary:secondary).createDiv({cls:'nf-peek-row'});
      const labelHost=line.createSpan({cls:'nf-peek-key',text:key});
      if (change && database && actions) {
        action(labelHost,'编辑属性 · '+key,'pencil',()=>new CardEdit(this.app,actions,database,path,text,key,definition,raw,workspace).open());
      }
      const field=line.createDiv({cls:'nf-card-field'});
      if (editable && workspace && source && rules && spec) {
        const [result]=workspace.model.fields(source,[key]);
        const formula=spec.type==='formula';
        const label=(formula?'编辑公式 · ':'编辑汇总 · ')+key;
        const edit=field.createEl('button',{cls:'nf-peek-calc',attr:{'aria-label':label,title:label}});
        if ('error' in result) edit.setText('未取得 · '+result.error);
        else renderRuleValue(edit,result.value,'（空）');
        edit.onclick=()=>{
          const Editor=formula?FormulaEditor:RollupEditor;
          new Editor(this.app,rules,file.path,key).open();
        };
      } else {
        const range=ranges && typeof ranges==='object' && Object.hasOwn(ranges,key)?
          (ranges as Record<string,{start?:unknown;end?:unknown}>)[key]:undefined;
        property(field,raw,settings.fields[key],open,range?.start===raw?asText(range?.end):undefined);
        if (typeof raw==='number' && spec?.numberFormat) {
          const label=numberText(raw,spec.numberFormat);
          if (label) field.querySelector<HTMLElement>('.nf-card-value')?.setText(label);
        }
        if (!field.childElementCount) {
          if (mode==='shown' || change) field.setText('空');
          else line.remove();
        }
      }
    }
    if (!primary.childElementCount) primary.remove();
    if (!secondary.childElementCount) extra.remove();
    else summary.setText('其他 '+String(secondary.childElementCount)+' 个属性');
    const body=text.slice(contentStart).trim();
    if (!body) return;
    // Stay in a read-only preview. Embeds and code blocks from the note
    // can't execute queries. Only locally resolved raster images can load.
    const content=page.createDiv({cls:'nf-peek-body'});
    const markdown=body.slice(0,160000);
    renderBody(this.app,content,markdown,path,0,{open:ref=>open(ref),image:(el,ref,alt)=>{
      const src=imagePath(this.app,row,ref);
      if (!src) return false;
      const photo=el.createEl('img',{attr:{alt,loading:'lazy',decoding:'async'}});
      photo.onerror=()=>photo.replaceWith(alt || '图片加载失败');
      photo.src=src;
      return true;
    }});
    if (body.length>markdown.length) content.createEl('button',{text:'打开笔记阅读全文'}).onclick=()=>this.openFile(file,false);
  }
}
