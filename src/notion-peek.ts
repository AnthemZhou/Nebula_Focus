import {CardEdit,canEditCardValue,type CardActions} from './notion-card-edit';
import {editableInterval} from './record-date';
import {Modal, Notice, setIcon, type App, type EventRef, type TFile} from 'obsidian';
import {VisibilityStore} from './property-visibility';
import {noteHeader} from './note-source';
import {cardIcon, image, imagePath} from './notion-card-media';
import {property} from './notion-card-property';
import {renderBody} from './notion-page';
import {FormulaEditor,RollupEditor} from './notion-formula-editor';
import {computed} from './notion-rule-model';
import {findRules,loadRuleWorkspace} from './notion-rule-workspace';
import {formattedResult,numberText} from './notion-number';
import {RuleWatch} from './notion-rule-watch';
import {memberLabel,relationDisplay} from './notion-related';
import {relatedContext} from './notion-card-palette';
import {jumpToCard} from './notion-preview-picker';
import {hasRuleLink,renderRuleValue} from './notion-text-style';
import {asText,naked,type CardField,type CardRow,type CardSettings} from './notion-view-model';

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
  private watch?:RuleWatch;
  private previous?:HTMLButtonElement;
  private next?:HTMLButtonElement;
  private position?:HTMLElement;
  private viewer?:HTMLElement;
  constructor(app:App,private rows:{entry:Pick<CardRow['entry'],'file'>}[],private index:number,private settings:CardSettings,private done:()=>void,private actions?:CardActions) {
    super(app);
    this.scope.register([], 'ArrowLeft',()=>{this.step(-1);return false;});
    this.scope.register([], 'ArrowRight',()=>{this.step(1);return false;});
  }
  onOpen() {
    this.modalEl.addClass('nf-card-peek');
    this.setTitle('记录预览');
    this.modalEl.setAttribute('aria-label','记录预览');
    this.titleEl.empty();
    this.titleEl.createSpan({cls:'nf-peek-caption',text:'记录预览'});
    const bar=this.titleEl.createDiv({cls:'nf-peek-nav'});
    this.previous=action(bar,'上一条','chevron-left',()=>this.step(-1));
    if (this.rows.length>1) {
      const jump=bar.createEl('button',{cls:'nf-peek-jump',attr:{type:'button','aria-label':'跳转到记录','aria-haspopup':'dialog'}});
      jump.toggleAttribute('data-many',this.rows.length>=100);
      this.position=jump.createSpan({cls:'nf-peek-position',attr:{'aria-live':'polite','aria-atomic':'true'}});
      setIcon(jump.createSpan({attr:{'aria-hidden':'true'}}),'chevron-down');
      jump.onclick=()=>jumpToCard(this.app,this.settings.titleProperty,this.rows.map(r=>r.entry.file),this.index,i=>this.step(i-this.index));
    } else this.position=bar.createSpan({cls:'nf-peek-position'});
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
    this.watch?.close();
    this.viewer=undefined;
    this.contentEl.empty();
    this.done();
  }
  private get file() {return this.rows[this.index].entry.file;}
  private step(by:number) {
    const destination=this.index+by;
    if (!this.viewer || !by || destination<0 || destination>=this.rows.length) return;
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
    this.position!.closest('button')?.setAttribute('aria-description',this.position!.textContent ?? '');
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
    const watch=this.watch ??= new RuleWatch(this.app,host.ownerDocument.defaultView!,()=>this.refresh(true));
    watch.start(rules?[rules]:[]);
    const [text,visibility,workspace]=await Promise.all([
      this.app.vault.cachedRead(file),new VisibilityStore(this.app).scope(file),
      rules ? loadRuleWorkspace(this.app,rules).catch(()=>null) : null,
    ]);
    if (this.generation!==id) return;
    if (file.path!==path || this.app.vault.getFileByPath(path)!==file) {host.setText('记录已移动或删除');return;}
    const {properties:values,contentStart}=noteHeader(text);
    const collection=asText(values.nf_source_collection);
    const title=collection ? memberLabel({key:path,source:collection,properties:values},settings.titleProperty) :
      asText(values[settings.titleProperty]) ?? asText(values.title) ?? file.basename;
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
    if (rules && source && workspace)
      watch.include(rules,workspace.sources,new Set([source.source]));
    const schema=source && workspace?.sources[source.source].properties;
    const primary=page.createDiv({cls:'nf-peek-props'});
    const tags=new Map<string,HTMLElement>();
    const related=new Map<string,(field:CardField,database:string,actions:CardActions)=>void>();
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
      let visible=raw,linkProblem='';
      if (source && spec?.relation && workspace) {
        try {visible=relationDisplay(workspace.model,source,key);}
        catch (e) {
          visible=null;
          linkProblem=e instanceof Error?e.message:'关联待核对';
        }
      }
      const editable=!!(source && spec && computed(spec.type) && rules);
      const definition=settings.fields[key],database=settings.layout.database,actions=this.actions;
      const change=!!(database && actions && settings.folder && path.startsWith(settings.folder+'/') &&
        settings.collection && settings.collection===values.nf_source_collection && canEditCardValue(key,definition,values,workspace,path));
      if (!editable && !change && !linkProblem && mode!=='shown' && (visible==null || visible==='' || Array.isArray(visible) && !visible.length)) continue;
      // A linked source has no view columns of its own. Show a few real
      // values after the rollup input, respecting the note's visibility rules.
      const suggested=settings.relatedPreview && primary.childElementCount<4 && !spec?.relation &&
        !editable && settings.fields[key] && settings.fields[key].type!=='relation';
      const direct=mode==='shown' || (mode!=='folded' && (shown.has(key) || suggested));
      const line=(direct?primary:secondary).createDiv({cls:'nf-peek-row'});
      const labelHost=line.createSpan({cls:'nf-peek-key'});
      labelHost.setText(key);
      const field=line.createDiv({cls:'nf-card-field'});
      if (editable && workspace && source && rules && spec) {
        const [result]=workspace.model.fields(source,[key]);
        const formula=spec.type==='formula';
        const label=(formula?'编辑公式 · ':'编辑汇总 · ')+key;
        const value='error' in result?'未取得 · '+result.error:formattedResult(result.value,spec);
        const linked=hasRuleLink(value);
        const edit=field.createEl('button',{cls:'nf-peek-calc',attr:{'aria-label':label,title:label}});
        const output=(linked?field:edit).createSpan({cls:'nf-peek-result'});
        if (linked) field.prepend(output);
        renderRuleValue(output,value,'（空）');
        edit.setAttribute('aria-description',output.textContent ?? '');
        setIcon(edit.createSpan({cls:'nf-peek-calc-mark',attr:{'aria-hidden':'true'}}),formula?'sigma':'search');
        edit.onclick=()=>{
          const Editor=formula?FormulaEditor:RollupEditor;
          new Editor(this.app,rules,file.path,key).open();
        };
      } else {
        const range=ranges && typeof ranges==='object' && Object.hasOwn(ranges,key)?
          (ranges as Record<string,{start?:unknown;end?:unknown}>)[key]:undefined;
        if (linkProblem) field.createSpan({cls:'nf-field-unavailable',text:linkProblem});
        else property(field,visible,settings.fields[key],open,range?.start===raw?asText(range?.end):undefined);
        if (settings.relatedPreview && field.querySelector('.nf-card-tag')) tags.set(key,field);
        if (typeof raw==='number' && spec?.numberFormat) {
          const label=numberText(raw,spec.numberFormat);
          if (label) field.querySelector<HTMLElement>('.nf-card-value')?.setText(label);
        }
        if (!field.childElementCount) {
          if (mode==='shown' || change) field.setText('空');
          else line.remove();
        }
        const enable=(spec:CardField,db:string,access:CardActions)=>{
          if (!line.parentElement || !canEditCardValue(key,spec,values,workspace,path)) return;
          const interval=spec.type==='date' || spec.type==='datetime'?editableInterval(raw,ranges,key):undefined;
          if (interval===false) return;
          labelHost.empty();
          const edit=labelHost.createEl('button',{cls:'nf-peek-edit',attr:{'aria-label':'编辑属性 · '+key,type:'button'}});
          edit.createSpan({text:key});
          setIcon(edit.createSpan({attr:{'aria-hidden':'true'}}),'pencil');
          const openEditor=()=>{
            if (this.generation!==id || file.path!==path || this.app.vault.getFileByPath(path)!==file) return;
            new CardEdit(this.app,access,db,path,text,key,spec,interval ?? raw,workspace).open();
          };
          edit.onclick=openEditor;
          // Only the label is a tab stop. Tapping the displayed value is the
          // same action, except when following a link or selecting text.
          field.addClass('is-editable-value');
          field.onclick=event=>{
            const target=event.target as Element|null;
            if (target?.closest('button,a,input,[role="button"]') || field.ownerDocument.getSelection()?.toString()) return;
            openEditor();
          };
        };
        if (change && database && actions) enable(definition,database,actions);
        else if (settings.relatedPreview && spec && !linkProblem) related.set(key,enable);
      }
    }
    if ((related.size || tags.size) && source && workspace) {
      void relatedContext(this.app,file,workspace.sources,source.source,values).then(context=>{
        if (!context || this.generation!==id || file.path!==path || source.source!==collection) return;
        const {edit,palette}=context;
        if (edit) for (const [key,enable] of related) {
          const spec=edit.fields.get(key);
          if (spec) enable(spec,edit.database,edit.actions);
        }
        for (const [name,field] of tags) {
          const tones=palette(name);
          for (const tag of field.querySelectorAll<HTMLElement>('.nf-card-tag')) {
            const value=tag.textContent ?? '';
            if (Object.hasOwn(tones,value)) tag.dataset.buiTone=tones[value];
          }
        }
      }).catch(()=>{ /* The source Base may be offline. Keep the local fallback colors. */ });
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
