import {registerTemplates} from './notion-templates';
import {BasesView, Notice, setIcon, type BasesAllOptions, type Plugin, type QueryController} from 'obsidian';
import type {RecordService} from './record-api';
import type {LayoutKind} from './notion-import-layout';
import {CardMedia,cardIcon} from './notion-card-media';
import {AddCard,BoardMoves} from './notion-card-actions';
import {BoardSetup} from './notion-board-setup';
import {property,tag} from './notion-card-property';
import {CardPeek} from './notion-peek';
import {renderLine} from './notion-line';
import {findRules,loadRuleWorkspace} from './notion-rule-workspace';
import {numberText} from './notion-number';
import {isStyled,renderRuleValue} from './notion-text-style';
import {asText,cardValue,cleanLink,feedDate,groupCards,naked,moveProperty,viewSettings,
  type CardGroup,type CardSettings,type CardRow} from './notion-view-model';

const registrations:Record<LayoutKind,[string,string]> = {
  gallery:['画廊','gallery-horizontal-end'],board:['看板','columns-3'],list:['列表','list'],
  feed:['动态','newspaper'],line:['折线图','chart-line'],
};
function options(kind:LayoutKind):BasesAllOptions[] {
  const select = (key:string,displayName:string,options:Record<string,string>):BasesAllOptions =>
    ({key,type:'dropdown',displayName,options,default:'source'});
  const prop = (key:string,displayName:string):BasesAllOptions => ({key,type:'property',displayName,placeholder:'使用原视图设置'});
  if (kind === 'line') return [
    prop('nfXAxis','横轴'),prop('nfYAxis','纵轴'),prop('nfSeries','系列'),
    select('nfAggregation','计算方式',{source:'按原设置',sum:'求和',average:'平均值',max:'最大值',min:'最小值',count:'数量',median:'中位数'}),
  ];
  const details=select('nfPropertyLabels','属性名称',{source:'按视图设置',show:'显示',hide:'隐藏'});
  const open=select('nfCardOpen','打开方式',{source:'默认',peek:'居中预览',page:'当前页',tab:'新标签页'});
  if (kind === 'feed') return [prop('nfDate','时间字段'),details,open];
  const result:BasesAllOptions[] = [
    prop('nfGroup','分组依据'),
    select('nfGroupSort','分组顺序',{source:'按原设置',manual:'选项顺序',ascending:'升序',descending:'降序'}),
    select('nfEmptyColumns','空分组',{source:'按原设置',show:'显示',hide:'隐藏'}),
    details,open,
  ];
  if (kind !== 'list') result.push(
    select('nfCardDetails','属性排布',{source:'按原设置',list:'逐行显示',compact:'紧凑排列'}),
    select('nfPreview','卡片预览',{source:'按原设置',page_cover:'页面封面',page_content_first:'页面内容',property:'附件字段',none:'无'}),
    prop('nfCoverProperty','封面字段'),
    select('nfCardSize','卡片大小',{source:'按原设置',small:'小',medium:'中',large:'大'}),
    select('nfImageFit','图片适应方式',{source:'按原设置',cover:'填充',contain:'完整显示'}));
  return result;
}

class LocalView extends BasesView {
  type:string;
  private media?:CardMedia;
  private moves?:BoardMoves;
  private collapsed = new Set<string>();
  private lastSettings?:CardSettings;
  private painting = false;
  private undoNotice?: Notice;
  private expanded = new Set<string>();
  private ordered:CardRow[]=[];
  private peek?:CardPeek;
  private decorations = new Map<string,{value:HTMLElement;row:CardRow;key:string}[]>();
  constructor(controller:QueryController,private host:HTMLElement,private kind:LayoutKind,private records:()=>RecordService) {
    super(controller);
    this.type = 'nebula-'+kind;
    host.setText('正在加载视图…');
  }
  onload() {
    this.host.addClass('nf-layout-host');
    if (this.kind !== 'line') return;
    const Observer = this.host.ownerDocument.defaultView?.ResizeObserver;
    if (!Observer) return;
    let width = this.host.clientWidth;
    const observer = new Observer(() => {
      if (Math.abs(this.host.clientWidth-width)<2 || !this.data) return;
      width = this.host.clientWidth;
      this.onDataUpdated();
    });
    observer.observe(this.host);
    this.register(()=>observer.disconnect());
  }
  onunload() {
    this.undoNotice?.hide();
    this.peek?.close();
    this.decorations.clear();
    this.moves?.close();this.media?.close();
    this.host.removeClass('nf-layout-host');
  }
  private offerUndo = (to:string,undo:()=>Promise<void>)=>{
    if (!this.host.classList.contains('nf-layout-host')) return;
    this.undoNotice?.hide();
    const fragment=new this.host.ownerDocument.defaultView!.DocumentFragment();
    const content=this.host.createDiv({cls:'nf-board-moved'});
    fragment.append(content);
    content.createSpan({text:'已移至「'+(to || '未分组')+'」'});
    const button=content.createEl('button',{text:'撤销'});
    const notice=this.undoNotice=new Notice(fragment,8500);
    button.onclick=()=>{
      if (button.disabled) return;
      button.disabled=true;
      void undo().catch((error:unknown)=>{new Notice(error instanceof Error?error.message:'未能撤销移动');})
        .finally(()=>notice.hide());
    };
  };
  onDataUpdated() {
    if (this.painting) return;
    this.painting = true;
    try {this.draw();}
    catch (error) {
      this.host.empty();
      this.host.createDiv({cls:'nf-layout-error',text:error instanceof Error ? error.message : '暂时无法显示视图'});
    } finally {this.painting=false;}
  }
  private draw() {
    const {host,kind} = this;
    this.ordered=[];
    this.decorations.clear();
    const settings = viewSettings(this.config,kind,this.data.properties);
    const {layout,group,titleProperty} = settings;
    if (this.lastSettings?.group !== group) this.collapsed.clear();
    this.lastSettings=settings;
    const rows:CardRow[] = this.data.data.map(entry => {
      const values:Record<string,unknown> = this.app.metadataCache.getFileCache(entry.file)?.frontmatter ?? {};
      const title = asText(values[titleProperty]) ?? asText(values.title) ?? entry.file.basename;
      return {entry,values,title};
    });
    const previous = host.querySelector<HTMLElement>('.nf-layout');
    const x = previous?.scrollLeft ?? 0, y = previous?.scrollTop ?? 0;
    this.media?.close();this.moves?.close();
    this.media = new CardMedia(this.app,settings,host);
    const root = host.createDiv({cls:'nf-layout nf-layout-'+kind,attr:{'aria-label':this.config.name || registrations[kind][0]}});
    root.dataset.size = layout.size ?? 'medium';
    root.dataset.fit = layout.fit ?? 'cover';
    root.toggleClass('is-compact',!!layout.compact);
    if (kind === 'line') renderLine(root,rows,layout,layout.series ? settings.fields[layout.series]?.optionColors : undefined);
    else if (kind === 'feed') {
      const dates = new Map<string,CardRow[]>();
      for (const row of rows) {
        const date = feedDate(row,layout.defaultDate), members = dates.get(date) ?? [];
        members.push(row); dates.set(date,members);
      }
      this.moves = new BoardMoves(this.app,this.records,settings,[]);
      for (const date of [...dates.keys()].sort().reverse()) {
        const day = root.createDiv({cls:'nf-feed-day'});
        day.createEl('time',{text:date.replace(/-/g,'/'),attr:{datetime:date}});
        for (const row of dates.get(date)!) this.card(day,row,'',settings);
      }
      this.addButton(root,settings);
    } else {
      const groups = groupCards(rows,settings);
      this.moves = new BoardMoves(this.app,this.records,settings,groups,this.offerUndo);
      if (!group && kind === 'board') this.groupChoice(root,settings);
      const container = kind === 'board' ? root.createDiv({cls:'nf-board-track'}) : root;
      for (const g of groups) {
        if (group && !g.rows.length && (layout.hideEmpty || kind !== 'board' && this.config.get('nfEmptyColumns')!=='show')) continue;
        this.group(container,g,settings);
      }
      if (kind !== 'board' || !groups.some(g=>g.rows.length || !layout.hideEmpty)) this.addButton(root,settings);
    }
    if (!rows.length && kind !== 'line' && !root.querySelector('.nf-board-column')) {
      const empty = root.createDiv({cls:'nf-layout-empty',text:'没有符合当前条件的记录'});
      root.prepend(empty);
    }
    host.replaceChildren(root);
    root.scrollLeft=x;root.scrollTop=y;
    for (const [path,items] of this.decorations) {
      const rules = this.app.vault.getFileByPath(path);
      if (!rules) continue;
      void loadRuleWorkspace(this.app,rules).then(({rows,sources,model})=>{
        if (this.decorations.get(path)!==items) return;
        for (const {row,key,value} of items) {
          const source=rows.get(row.entry.file.path);
          if (!source) continue;
          const spec=sources[source.source].properties[key];
          const raw=row.values[key];
          if (spec?.numberFormat && typeof raw==='number') {
            const label=numberText(raw,spec.numberFormat);
            if (label!==undefined) value.setText(label);
          } else if (spec?.type==='formula') {
            const [result]=model.fields(source,[key]);
            if ('value' in result && isStyled(result.value)) renderRuleValue(value,result.value);
            if ('error' in result) value.setAttribute('title','上次结果 · '+result.error);
          }
        }
      }).catch(()=>{ /* Raw values remain usable without optional formatting. */ });
    }
  }
  private groupChoice(root:HTMLElement,settings:CardSettings) {
    const info = root.createDiv({cls:'nf-board-setup'});
    info.createSpan({text:settings.layout.originalGroupMissing?'原分组字段已不存在，当前显示全部卡片。':'选择用来分组的字段。'});
    const choices = info.createEl('select',{attr:{'aria-label':'按字段分组'}});
    choices.createEl('option',{value:'',text:'选择分组'});
    for (const [key,field] of Object.entries(settings.fields)) {
      if (['select','multi-select','status','text','checkbox'].includes(field.type ?? '')) choices.createEl('option',{value:'note.'+key,text:key});
    }
    if (!choices.length || choices.length===1) choices.createEl('option',{value:'file.name',text:'文件名'});
    choices.onchange = () => {if (choices.value) this.config.set('nfGroup',choices.value);};
    if (settings.layout.database && settings.collection && settings.folder)
      info.createEl('button',{text:'新建分组属性'}).onclick=()=>new BoardSetup(this.app,this.records(),settings,this.config.name).open();
  }
  private addButton(host:HTMLElement,settings:CardSettings,column?:string) {
    if (!settings.layout.database || !settings.collection || !settings.folder || this.config.get('nebulaAllowCreate')===false) return;
    const button = host.createEl('button',{cls:'nf-card-add',attr:{'aria-label':'新建条目'+(column?' · '+column:'')}});
    setIcon(button.createSpan(),'plus');
    button.createSpan({text:'新建条目'});
    button.onclick = () => new AddCard(this.app,this.records(),settings,this.config.name,column).open();
  }
  private group(host:HTMLElement,{name,rows}:CardGroup,settings:CardSettings) {
    const board = this.kind==='board', key = settings.group;
    const column = host.createDiv({cls:board?'nf-board-column':'nf-layout-section'});
    if (key || board) {
      const header = column.createEl('button',{cls:'nf-card-group',attr:{'aria-expanded':String(!this.collapsed.has(name))}});
      const icon = header.createSpan({cls:'nf-collapse-icon'});
      setIcon(icon,'chevron-down');
      if (name) tag(header,cleanLink(name),key?settings.fields[key]:undefined);
      else header.createSpan({text:key?'未分组':'全部记录'});
      header.createSpan({cls:'nf-group-count',text:String(rows.length)});
      column.toggleClass('is-folded',this.collapsed.has(name));
      header.onclick = () => {
        const folded = !this.collapsed.has(name);
        if (folded) this.collapsed.add(name); else this.collapsed.delete(name);
        column.toggleClass('is-folded',folded);
        header.setAttribute('aria-expanded',String(!folded));
      };
    }
    if (board) this.moves?.dropZone(column,name);
    const cards = column.createDiv({cls:'nf-card-collection'});
    for (const row of rows) this.card(cards,row,name,settings);
    if (board && (!key || moveProperty(settings))) this.addButton(column,settings,name);
  }
  private card(host:HTMLElement,row:CardRow,group:string,settings:CardSettings) {
    const ordered=this.ordered, index=ordered.push(row)-1;
    const card = host.createDiv({cls:'nf-view-card',attr:{'aria-label':row.title}});
    const {kind} = this, feed = kind === 'feed';
    if (kind === 'board') this.moves?.draggable(card,row,group);
    if (!feed && kind !== 'list') this.media?.cover(card,row,false);
    const body = card.createDiv({cls:'nf-card-body'});
    const main = body.createDiv({cls:'nf-card-heading'});
    cardIcon(main,this.app,row,kind==='list'||feed);
    const link = main.createEl('button',{cls:'nf-card-title',text:row.title});
    const peek = () => {
      this.peek?.close();
      const modal = this.peek = new CardPeek(this.app,ordered,index,settings,() => {
        if (this.peek===modal) this.peek=undefined;
      },{service:this.records,view:this.config.name});
      modal.open();
    };
    const open = (event:MouseEvent) => {
      event.stopPropagation();
      const mode=this.config.get('nfCardOpen'), tab=event.ctrlKey || event.metaKey || mode==='tab';
      if (!tab && (mode==='peek' || (mode!=='page' && settings.layout.database))) {peek();return;}
      void this.app.workspace.getLeaf(tab?'tab':false).openFile(row.entry.file);
    };
    link.onclick=open;
    card.onclick = event => {
      if (card.ownerDocument.getSelection()?.isCollapsed === false) return;
      open(event);
    };
    const props = body.createDiv({cls:'nf-card-properties'});
    const rules = findRules(this.app,row.entry.file.path);
    for (const prop of settings.columns) {
      const key = naked(prop);
      if (key === settings.titleProperty || key === 'file.name' || key === 'file.path' || prop === settings.titleColumn ||
        key.startsWith('formula.Nebula标题_') || key.startsWith('nf_')) continue;
      const value = cardValue(row,prop);
      if (value == null || value === '' || Array.isArray(value) && !value.length) continue;
      const display = this.config.getDisplayName(prop);
      const field = props.createDiv({cls:'nf-card-field',attr:{'aria-label':display,title:display}});
      const ranges = row.values.nf_date_ranges;
      const range = ranges && typeof ranges==='object' && Object.hasOwn(ranges,key) ?
        (ranges as Record<string,{start?:unknown;end?:unknown}>)[key] : undefined;
      property(field,value,settings.fields[key],(ref,tab)=>{
        const file = this.app.vault.getFileByPath(ref) ?? this.app.metadataCache.getFirstLinkpathDest(ref,row.entry.file.path);
        if (file) void this.app.workspace.getLeaf(tab?'tab':false).openFile(file);
      },range?.start===value?asText(range?.end):undefined);
      if (!field.childElementCount) field.remove();
      else if (settings.labels) field.prepend(field.createSpan({cls:'nf-card-label',text:display}));
      const displayValue=field.querySelector<HTMLElement>('.nf-card-value');
      if (rules && displayValue && (typeof value==='number' || typeof value==='string')) {
        const items=this.decorations.get(rules.path) ?? [];
        items.push({row,key,value:displayValue});
        this.decorations.set(rules.path,items);
      }
    }
    if (!props.childElementCount) props.remove();
    if (feed && props.childElementCount>4) {
      const rest=Array.from(props.children).slice(3);
      const details=body.createEl('details',{cls:'nf-feed-extra'});
      details.createEl('summary',{text:'其他 '+rest.length+' 个属性'});
      details.createDiv({cls:'nf-card-properties'}).append(...rest);
      const id=row.entry.file.path;
      details.open=this.expanded.has(id);
      details.ontoggle=()=>{if (details.open) this.expanded.add(id); else this.expanded.delete(id);};
      details.onclick=event=>event.stopPropagation();
    }
    if (feed) this.media?.cover(card,row,true);
    const more = card.createEl('button',{cls:'nf-card-more clickable-icon',attr:{'aria-label':row.title+' · 更多操作'}});
    setIcon(more,'ellipsis');
    const menu = (event:MouseEvent) => {event.preventDefault();event.stopPropagation();this.moves?.menu(event,row,group,peek);};
    more.onclick=menu;
    card.oncontextmenu=menu;
  }
}

export function registerNotionViews(plugin:Plugin,records:()=>RecordService) {
  registerTemplates(plugin,records,(settings,view,preferred)=>new AddCard(plugin.app,records(),settings,view,undefined,preferred).open());
  for (const kind of Object.keys(registrations) as LayoutKind[]) {
    const [name,icon]=registrations[kind];
    plugin.registerBasesView('nebula-'+kind,{
      name,icon,options:()=>options(kind),
      factory:(controller,el)=>new LocalView(controller,el,kind,records),
    });
  }
}
