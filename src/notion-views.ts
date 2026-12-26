import {registerTemplates} from './notion-templates';
import {registeredLayouts as registrations} from './notion-view-plan';
import {Notice, setIcon, type BasesView, type BasesAllOptions, type Plugin} from 'obsidian';
import {liveViews} from './notion-live-view';
import type {RecordService} from './record-api';
import type {LayoutKind} from './notion-import-layout';
import {CardMedia,cardIcon} from './notion-card-media';
import {AddCard,BoardMoves} from './notion-card-actions';
import {groupLabel} from './notion-group-picker';
import {BoardSetup} from './notion-board-setup';
import {property,tag} from './notion-card-property';
import {applyCardPalette,registerCardContext,watchPalette} from './notion-card-palette';
import {CardPeek} from './notion-peek';
import {renderLine} from './notion-line';
import {ScheduleView} from './notion-schedule';
import type {PlotChoice} from './notion-line-inspect';
import {prepareView} from './notion-view-data';
import {RuleWatch} from './notion-rule-watch';
import {displayFormat,numberText} from './notion-number';
import {isStyled,renderRuleValue} from './notion-text-style';
import {asText,cardValue,cleanLink,feedDate,groupCards,naked,moveProperty,viewSettings,
  type CardGroup,type CardSettings,type CardRow} from './notion-view-model';

function options(kind:LayoutKind):BasesAllOptions[] {
  const select = (key:string,displayName:string,options:Record<string,string>):BasesAllOptions =>
    ({key,type:'dropdown',displayName,options,default:'source'});
  const prop = (key:string,displayName:string):BasesAllOptions => ({key,type:'property',displayName,placeholder:'使用原视图设置'});
  if (kind === 'line') return [
    prop('nfXAxis','横轴'),prop('nfYAxis','纵轴'),prop('nfSeries','系列'),
    select('nfXOrder','横轴顺序',{source:'按原设置',ascending:'升序',descending:'降序'}),
    select('nfPeriod','日期分组',{source:'按原设置',day:'按天',week:'按周（周一开始）',month:'按月',quarter:'按季度',year:'按年'}),
    select('nfAggregation','计算方式',{source:'按原设置',sum:'求和',average:'平均值',max:'最大值',min:'最小值',count:'数量',median:'中位数'}),
  ];
  const details=select('nfPropertyLabels','属性名称',{source:'按视图设置',show:'显示',hide:'隐藏'});
  const open=select('nfCardOpen','打开方式',{source:'默认',peek:'居中预览',page:'当前页',tab:'新标签页'});
  if (kind==='calendar' || kind==='timeline') {
    const calendar=kind==='calendar';
    const values={source:'按原设置',week:'周',month:'月'};
    return [
      prop('nfDate',calendar?'日期字段':'开始日期'),
      ...calendar?[]:[prop('nfEndDate','结束日期（可选）'),prop('nfGroup','分组依据')],
      select('nfRange','显示范围',calendar?values:{...values,hours:'小时',day:'天',bi_week:'两周',quarter:'季度',year:'年','5_years':'五年'}),
      select('nfWeekStart','每周开始于',{source:'按原设置',monday:'星期一',sunday:'星期日'}),
      calendar?select('nfWeekends','周末',{source:'按原设置',show:'显示',hide:'隐藏'}):
        select('nfShowTable','固定标题列',{source:'按原设置',show:'显示',hide:'隐藏'}),
      open,
    ];
  }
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

class LayoutRenderer {
  private media?:CardMedia;
  private moves?:BoardMoves;
  private collapsed = new Set<string>();
  private columns = new Map<string,HTMLElement>();
  private lastSettings?:CardSettings;
  private painting = false;
  private undoNotice?: Notice;
  private expanded = new Set<string>();
  private ordered:CardRow[]=[];
  private peek?:CardPeek;
  private plot:PlotChoice={hidden:new Set()};
  private schedule?:ScheduleView;
  private generation=0;
  private watch?:RuleWatch;
  private warning?:number;
  private observer?:ResizeObserver;
  private closed=false;
  constructor(private view:BasesView,private host:HTMLElement,private kind:LayoutKind,private records:()=>RecordService) {}
  private get app() {return this.view.app;}
  private get config() {return this.view.config;}
  private get data() {return this.view.data;}
  onload() {
    this.host.addClass('nf-layout-host');
    this.releasePalette=watchPalette(this.app,key=>{
      if (this.paletteKeys.size && (!key || this.paletteKeys.has(key))) this.onDataUpdated();
    });
    if (this.kind !== 'line') return;
    const Observer = this.host.ownerDocument.defaultView?.ResizeObserver;
    if (!Observer) return;
    let width = this.host.clientWidth;
    this.observer = new Observer(() => {
      if (Math.abs(this.host.clientWidth-width)<2 || !this.data) return;
      width = this.host.clientWidth;
      this.onDataUpdated();
    });
    this.observer.observe(this.host);
  }
  private releasePalette?:()=>void;
  private paletteKeys=new Set<string>();
  onunload() {
    this.closed=true;
    this.observer?.disconnect();
    this.releasePalette?.();
    this.undoNotice?.hide();
    this.peek?.close();
    this.columns.clear();
    this.generation++;
    this.watch?.close();
    this.schedule?.close();
    this.host.ownerDocument.defaultView?.clearTimeout(this.warning);
    this.host.removeAttribute('aria-busy');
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
    if (this.closed || this.painting) return;
    const id=++this.generation;
    const current=()=>id===this.generation;
    const win=this.host.ownerDocument.defaultView!;
    win.clearTimeout(this.warning);
    const finish=()=>{
      win.clearTimeout(this.warning);
      this.host.removeAttribute('aria-busy');
    };
    const fail=(error:unknown)=>{
      if (!current()) return;
      finish();
      this.schedule?.close();
      this.host.empty();
      this.host.createDiv({cls:'nf-layout-error',text:error instanceof Error ? error.message : '暂时无法显示视图'});
    };
    try {
      const settings=viewSettings(this.config,this.kind,this.data.properties);
      this.paletteKeys=applyCardPalette(this.app,settings,this.view);
      const {cards,rules,resolve}=prepareView(this.app,this.data.data,settings);
      const watch=this.watch ??= new RuleWatch(this.app,win,()=>this.onDataUpdated());
      watch.start(rules);
      const paint=(missing?:Set<CardRow>)=>{
        if (!current()) return;
        finish();
        this.painting=true;
        try {this.draw(settings,cards,missing);}
        finally {this.painting=false;}
      };
      if (!rules.length) {paint();return;}
      this.host.setAttribute('aria-busy','true');
      // A rules document can still be downloading from the cloud. Keep
      // navigation available, explicitly marking saved (unverified) values.
      if (!this.host.querySelector('.nf-layout') && this.kind!=='line') {
        this.warning=win.setTimeout(()=>{
          if (!current()) return;
          try {this.draw(settings,cards,new Set(cards));} catch (error) {fail(error);}
        },650);
      }
      void resolve(current,watch).then(paint).catch(fail);
    } catch (error) {fail(error);}
  }
  private draw(settings:CardSettings,rows:CardRow[],missing?:Set<CardRow>) {
    const {host,kind}=this;
    this.ordered=[];
    const {layout,group}=settings;
    if (this.lastSettings?.group !== group) {this.collapsed.clear();this.columns.clear();}
    this.lastSettings=settings;
    const previous = host.querySelector<HTMLElement>('.nf-layout');
    const x = previous?.scrollLeft ?? 0, y = previous?.scrollTop ?? 0;
    const offsets=new Map<string,number>();
    let anchor:{name:string;offset:number}|undefined;
    for (const [name,column] of this.columns) {
      if (column.scrollTop) offsets.set(name,column.scrollTop);
      if (!x) continue;
      const offset=x-column.offsetLeft;
      if (!anchor || Math.abs(offset)<Math.abs(anchor.offset)) anchor={name,offset};
    }
    this.columns=new Map();
    this.media?.close();this.moves?.close();
    this.media = new CardMedia(this.app,settings,host);
    const root = host.createDiv({cls:'nf-layout nf-layout-'+kind,attr:{'aria-label':this.config.name || registrations[kind][0]}});
    root.dataset.size = layout.size ?? 'medium';
    root.dataset.fit = layout.fit ?? 'cover';
    root.toggleClass('is-compact',!!layout.compact);
    const warns:string[]=[];
    if (missing?.size) warns.push(kind==='line'?missing.size+' 条记录的计算规则暂不可用，未计入图表':missing.size+' 条记录仅显示已保存的值，计算规则暂不可用');
    const invalid=rows.filter(row=>row.results && [...row.results.values()].some(r=>'error' in r));
    if (invalid.length) {
      const errors=[...invalid[0].results!.values()].find(r=>'error' in r);
      if (errors && 'error' in errors) warns.push(invalid.length+' 条记录有字段无法计算 · '+errors.name+' · '+errors.error);
    }
    const scheduled=kind==='calendar' || kind==='timeline';
    if (scheduled) {
      this.schedule ??= new ScheduleView(this.app,this.records,this.offerUndo,(members,index,config)=>this.showCards(members,index,config));
      this.schedule.draw(root,this.config,settings,rows,missing);
    } else if (kind === 'line') {
      const excluded=new Set([...missing ?? [],...invalid]);
      renderLine(root,rows.filter(r=>!excluded.has(r)),layout,layout.series ? settings.fields[layout.series]?.optionColors : undefined,
        this.plot,members=>{
          const columns=new Set(settings.columns);
          for (const key of [layout.x,layout.y,layout.series]) if (key && !/^(?:file\.|formula\.)/.test(key)) columns.add(`note.${key}`);
          this.showCards(members,0,{...settings,columns:[...columns]});
        });
    } else if (kind === 'feed') {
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
      const visible=groups.filter(g=>!group || g.rows.length || !layout.hideEmpty && (kind==='board' || this.config.get('nfEmptyColumns')==='show'));
      const columns=this.columns;
      const jump=(name:string)=>{
        const column=columns.get(name);
        if (!column || !root.isConnected) return;
        // Only move this query. scrollIntoView would also pan the note behind it.
        root.scrollLeft=column.offsetLeft;
        root.scrollTop=0;
        column.querySelector<HTMLButtonElement>('.nf-card-group')?.focus({preventScroll:true});
      };
      for (const g of visible) {
        const element=this.group(container,g,settings,
          kind==='board' && visible.length>1 ? ()=>this.moves?.jump(visible,g.name,jump) : undefined);
        if (kind==='board') columns.set(g.name,element);
      }
      if (kind !== 'board' || !groups.some(g=>g.rows.length || !layout.hideEmpty)) this.addButton(root,settings);
    }
    if (!rows.length && !scheduled && kind !== 'line' && !root.querySelector('.nf-board-column')) {
      const empty = root.createDiv({cls:'nf-layout-empty',text:'没有符合当前条件的记录'});
      root.prepend(empty);
    }
    host.replaceChildren(root);
    if (warns.length) {
      const warning=host.createDiv({cls:'nf-view-caution',attr:{role:'status'},text:warns.join('。')});
      host.prepend(warning);
    }
    for (const [name,top] of offsets) {
      const column=this.columns.get(name);
      if (column) column.scrollTop=top;
    }
    const leading=anchor && this.columns.get(anchor.name);
    root.scrollLeft=leading && anchor ? leading.offsetLeft+anchor.offset : x;
    root.scrollTop=y;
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
  private addButton(host:HTMLElement,settings:CardSettings,column?:string,quick=false) {
    if (!settings.layout.database || !settings.collection || !settings.folder || this.config.get('nebulaAllowCreate')===false) return;
    const label=quick ? '在「'+(settings.group?groupLabel(column ?? ''):'全部记录')+'」中新建条目' : '新建条目'+(column?' · '+column:'');
    const button = host.createEl('button',{cls:quick?'nf-board-action':'nf-card-add',attr:{'aria-label':label,title:label}});
    setIcon(button.createSpan(),'plus');
    if (!quick) button.createSpan({text:'新建条目'});
    button.onclick = () => new AddCard(this.app,this.records(),settings,this.config.name,column).open();
  }
  private group(host:HTMLElement,{name,rows}:CardGroup,settings:CardSettings,jump?:()=>void) {
    const board = this.kind==='board', key = settings.group;
    const column = host.createDiv({cls:board?'nf-board-column':'nf-layout-section'});
    const editable=board && (!key || moveProperty(settings));
    if (key || board) {
      const bar=board ? column.createDiv({cls:'nf-board-head'}) : column;
      const header = bar.createEl('button',{cls:'nf-card-group',attr:{'aria-expanded':String(!this.collapsed.has(name))}});
      if (name) header.title=groupLabel(name);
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
      if (jump) {
        const switcher=bar.createEl('button',{cls:'nf-board-action',attr:{'aria-label':'切换分组 · '+groupLabel(name),title:'切换分组'}});
        setIcon(switcher,'columns-3');
        switcher.onclick=jump;
      }
      if (editable) this.addButton(bar,settings,name,true);
    }
    if (board) this.moves?.dropZone(column,name);
    const cards = column.createDiv({cls:'nf-card-collection'});
    for (const row of rows) this.card(cards,row,name,settings);
    if (editable) this.addButton(column,settings,name);
    return column;
  }
  private showCards(ordered:CardRow[],index:number,settings:CardSettings) {
    this.peek?.close();
    const modal = this.peek = new CardPeek(this.app,ordered,index,settings,() => {
      if (this.peek===modal) this.peek=undefined;
    },{service:this.records,view:this.config.name});
    modal.open();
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
    const peek = () => this.showCards(ordered,index,settings);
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
    for (const prop of settings.columns) {
      const key = naked(prop);
      if (key === settings.titleProperty || key === 'file.name' || key === 'file.path' || prop === settings.titleColumn ||
        key.startsWith('formula.Nebula标题_') || key.startsWith('nf_')) continue;
      const result=row.results?.get(key);
      if (result && 'error' in result) {
        const note=props.createSpan({cls:'nf-field-unavailable',text:this.config.getDisplayName(prop)+' · 未取得',attr:{title:result.error}});
        note.setAttribute('aria-description',result.error);
        continue;
      }
      const value = cardValue(row,prop);
      if (value == null || value === '' || Array.isArray(value) && !value.length) continue;
      if (kind==='board' && !settings.labels && key===settings.group &&
         (value===group || Array.isArray(value) && value.length===1 && value[0]===group)) continue;
      const display = this.config.getDisplayName(prop);
      const field = props.createDiv({cls:'nf-card-field',attr:{'aria-label':display,title:display}});
      const ranges = row.values.nf_date_ranges;
      const range = ranges && typeof ranges==='object' && Object.hasOwn(ranges,key) ?
        (ranges as Record<string,{start?:unknown;end?:unknown}>)[key] : undefined;
      const rich=result && 'value' in result && (isStyled(result.value) || Array.isArray(result.value));
      if (rich) renderRuleValue(field.createSpan({cls:'nf-card-value'}),result.value);
      else property(field,value,settings.fields[key],(ref,tab)=>{
        const file = this.app.vault.getFileByPath(ref) ?? this.app.metadataCache.getFirstLinkpathDest(ref,row.entry.file.path);
        if (file) void this.app.workspace.getLeaf(tab?'tab':false).openFile(file);
      },range?.start===value?asText(range?.end):undefined);
      if (!field.childElementCount) field.remove();
      else if (settings.labels) field.prepend(field.createSpan({cls:'nf-card-label',text:display}));
      const displayValue=field.querySelector<HTMLElement>('.nf-card-value');
      if (!settings.labels && displayValue?.dataset.kind && settings.layout.compact && field.childElementCount===1) {
        const symbol=field.createSpan({cls:'nf-card-format',attr:{'aria-hidden':'true'}});
        setIcon(symbol,displayValue.dataset.kind==='date'?'calendar':'hash');
        field.prepend(symbol);
        field.addClass('nf-card-scalar');
      }
      const format=displayFormat(row.schema?.[key]);
      if (displayValue && format && typeof value==='number') {
        const formatted=numberText(value,format);
        if (formatted!==undefined) displayValue.setText(formatted);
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

export function registerNotionViews(plugin:Plugin,records:()=>RecordService,readTagOptions?:(key:string)=>unknown) {
  registerTemplates(plugin,records,(settings,view,preferred)=>new AddCard(plugin.app,records(),settings,view,undefined,preferred).open());
  const refresh=registerCardContext(plugin,records,readTagOptions);
  const make=liveViews(plugin,(view,host,kind)=>new LayoutRenderer(view,host,kind,records));
  for (const kind of Object.keys(registrations) as LayoutKind[]) {
    const [name,icon]=registrations[kind];
    plugin.registerBasesView('nebula-'+kind,{
      name,icon,options:()=>options(kind),
      factory:(controller,el)=>make(controller,el,kind),
    });
  }
  return refresh;
}
