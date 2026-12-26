import {setIcon} from 'obsidian';
import {sourceId} from './page-tree';
import {cleanLink,type CardRow,type lineSeries} from './notion-view-model';

export type PlotChoice={signature?:string;selected?:string;hidden:Set<string>;expanded?:boolean};
type Series=ReturnType<typeof lineSeries>['lines'][number];
type Layer={
  line:Series;name:string;color:string;item:HTMLButtonElement;layer:SVGGElement;dot:SVGCircleElement;
};
export function plotName(raw:string) {
  const name=cleanLink(raw);
  return sourceId.test(name)?'未命名记录':name;
}

// Collapse whole items, never the last few characters of a legend entry.
// A later width change goes through the view's existing ResizeObserver.
export function fitLegend(legend:HTMLElement,items:HTMLButtonElement[],state:PlotChoice) {
  const parent=legend.parentElement!;
  if (items.length<2 || !parent.clientWidth || parent.clientWidth>580) return;
  parent.addClass('is-narrow');
  if (legend.scrollWidth<=legend.clientWidth) return;
  const toggle=parent.createEl('button',{cls:'nf-plot-expand',attr:{type:'button'}});
  const icon=toggle.createSpan({attr:{'aria-hidden':'true'}});
  const edge=legend.getBoundingClientRect();
  const cut=items.findIndex(item=>{
    const rect=item.getBoundingClientRect();
    return rect.left<edge.left-.5 || rect.right>edge.right+.5;
  });
  const take=cut<0?items.length:Math.max(1,cut);
  if (take===items.length) {toggle.remove();return;}
  const paint=()=>{
    const all=!!state.expanded;
    parent.toggleClass('is-expanded',all);
    toggle.setAttribute('aria-label',all?'收起图例':'展开图例 · 另有 '+(items.length-take)+' 个系列');
    toggle.setAttribute('aria-expanded',String(all));
    setIcon(icon,all?'chevron-up':'chevron-down');
    for (let i=take;i<items.length;i++) items[i].hidden=!all;
    legend.scrollTop=0;
  };
  toggle.onclick=()=>{state.expanded=!state.expanded;paint();};
  paint();
}

// Retain the selected label rather than its position. A linked note may
// insert an earlier date while this plot is being inspected.
export function inspectLine(host:HTMLElement,frame:HTMLElement,svg:SVGSVGElement,
  cursor:SVGLineElement,labels:string[],elements:Layer[],
  axes:{x:(i:number)=>number;y:(n:number)=>number;width:number;left:number;w:number},
  format:(n:number)=>string,state:PlotChoice,open:(rows:CardRow[])=>void) {
  const {x,y,width,left,w}=axes;
  const controls=host.createDiv({cls:'nf-plot-controls'});
  const arrow=(label:string,icon:string)=>{
    const button=controls.createEl('button',{cls:'clickable-icon',attr:{type:'button','aria-label':label}});
    setIcon(button,icon);
    return button;
  };
  const prev=arrow('上一个数据点','chevron-left');
  const position=controls.createEl('strong',{attr:{'aria-live':'polite'}});
  const next=arrow('下一个数据点','chevron-right');
  const details=host.createDiv({cls:'nf-plot-values',attr:{role:'group','aria-label':'数据点明细'}});
  const reset=details.createEl('button',{cls:'nf-plot-reset',text:'显示全部系列'});
  const rows=elements.map(entry=>{
    const button=details.createEl('button',{cls:'nf-series nf-plot-entry',attr:{type:'button'}});
    button.style.setProperty('--nf-series',entry.color);
    button.createSpan({cls:'nf-plot-name',text:entry.name+' '});
    const value=button.createEl('strong');
    const count=button.createSpan({cls:'nf-plot-count'});
    const go=button.createSpan({attr:{'aria-hidden':'true'}});
    setIcon(go,'chevron-right');
    return {...entry,button,value,count};
  });
  let index=-1;
  frame.tabIndex=0;
  frame.setAttribute('role','slider');
  frame.setAttribute('aria-label','选择数据点');
  frame.setAttribute('aria-valuemin','1');
  frame.setAttribute('aria-valuemax',String(labels.length));
  const select=(i:number,remember=true,force=false)=>{
    const point=Math.max(0,Math.min(labels.length-1,i));
    if (!force && index===point) return;
    index=point;
    const date=labels[index],name=plotName(date);
    if (remember) state.selected=date;
    position.setText(name);
    prev.disabled=index===0;
    next.disabled=index===labels.length-1;
    cursor.setAttribute('x1',String(x(index)));
    cursor.setAttribute('x2',String(x(index)));
    const description=[name];
    let show=0;
    for (const {dot,line,item,name,button,count,value,layer} of rows) {
      const n=line.points.get(date),sources=line.records.get(date);
      const hidden=state.hidden.has(line.name);
      layer.toggleClass('is-hidden',hidden);
      item.setAttribute('aria-pressed',String(!hidden));
      dot.toggleClass('is-hidden',n===undefined);
      if (hidden || n===undefined || !sources?.length) {button.remove();continue;}
      if (details.children[show+1]!==button) details.insertBefore(button,details.children[show+1] ?? null);
      dot.setAttribute('cx',String(x(index)));
      dot.setAttribute('cy',String(y(n)));
      const number=format(n);
      count.setText(sources.length+' 条');
      value.setText(number);
      button.setAttribute('aria-label',name+' '+number+' · 查看 '+sources.length+' 条来源');
      button.onclick=()=>open(sources);
      description.push(name+' '+number);
      show++;
    }
    reset.hidden=show>0;
    frame.setAttribute('aria-valuenow',String(index+1));
    frame.setAttribute('aria-valuetext',description.join(' · '));
  };
  for (const {line,item} of elements) item.onclick=()=>{
    if (!state.hidden.delete(line.name)) state.hidden.add(line.name);
    select(index,false,true);
  };
  reset.onclick=()=>{state.hidden.clear();select(index,false,true);frame.focus({preventScroll:true});};
  prev.onclick=()=>select(index-1);
  next.onclick=()=>select(index+1);
  const inspect=(event:PointerEvent)=>{
    const box=svg.getBoundingClientRect();
    if (box.width) select(Math.round(((event.clientX-box.left)/box.width*width-left)/w*(labels.length-1)));
  };
  // Let the page keep vertical swipes. A tap or a horizontal scrub selects
  // a date without changing the current point on an ordinary scroll.
  let touch:{id:number;x:number;y:number;horizontal:boolean}|undefined;
  frame.onpointerdown=event=>{
    if (event.pointerType!=='touch') {inspect(event);return;}
    touch={id:event.pointerId,x:event.clientX,y:event.clientY,horizontal:false};
  };
  frame.onpointermove=event=>{
    if (event.pointerType!=='touch') {inspect(event);return;}
    if (!touch || touch.id!==event.pointerId) return;
    if (!touch.horizontal) {
      const dx=Math.abs(event.clientX-touch.x),dy=Math.abs(event.clientY-touch.y);
      if (Math.max(dx,dy)<6) return;
      if (dy>=dx) {touch=undefined;return;}
      touch.horizontal=true;
    }
    inspect(event);
  };
  frame.onpointercancel=()=>{touch=undefined;};
  frame.onpointerup=event=>{
    if (event.pointerId===touch?.id) inspect(event);
    touch=undefined;
  };
  frame.onkeydown=event=>{
    const move=({ArrowLeft:index-1,ArrowRight:index+1,Home:0,End:labels.length-1} as Record<string,number>)[event.key];
    if (typeof move==='number') {event.preventDefault();event.stopPropagation();select(move);}
  };
  const chosen=state.selected?labels.indexOf(state.selected):-1;
  select(chosen===-1?labels.length-1:chosen,false);
}
