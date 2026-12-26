import {fitLegend,inspectLine,plotName,type PlotChoice} from './notion-line-inspect';
import {displayFormat,numberText} from './notion-number';
import type {NotionLayout} from './notion-import-layout';
import {lineSeries, type CardRow} from './notion-view-model';

function svgNode<K extends keyof SVGElementTagNameMap>(host:Element,tag:K,attrs:Record<string,string|number>) {
  const child = host.createSvg(tag);
  for (const [key,value] of Object.entries(attrs)) child.setAttribute(key,String(value));
  return child;
}
const tones = ['blue','orange','green','purple','pink','cyan','yellow','red'];
function seriesColor(tone:string | undefined, index:number) {
  if (tone==='brown') return '#ab7959';
  if (tone==='gray') return 'var(--text-muted)';
  const key=tone && tones.includes(tone) ? tone : tones[index%tones.length];
  return 'var(--color-'+key+')';
}
const label = new Intl.NumberFormat(undefined,{maximumFractionDigits:8});
const compact=new Intl.NumberFormat('zh-CN',{notation:'compact',maximumFractionDigits:1});
const units=(s:string)=>Array.from(s).reduce((n,c)=>n+(c.codePointAt(0)!>255?2:1),0);
function tick(text:string,space:number) {
  if (units(text)<=space) return text;
  let prefix='';
  for (const char of text) {
    if (units(prefix+char)>space-2) break;
    prefix+=char;
  }
  return prefix+'…';
}

export function renderLine(host:HTMLElement, rows:CardRow[], layout:NotionLayout, colors:Record<string,string>|undefined,
  state:PlotChoice,open:(rows:CardRow[])=>void) {
  const signature=JSON.stringify([layout.database,layout.x,layout.y,layout.series,layout.period,layout.aggregate]);
  if (state.signature!==signature) {
    state.signature=signature;
    state.hidden.clear();
    state.selected=undefined;
    state.expanded=false;
  }
  const {labels,lines,min,max,excluded} = lineSeries(rows,layout);
  if (!labels.length) {host.createDiv({cls:'nf-layout-empty',text:'当前筛选下没有可绘制的数值'});return;}
  if (max <= min) throw Error('纵轴上限要高于下限');
  const key = host.createDiv({cls:'nf-plot-key'});
  const legend = key.createDiv({cls:'nf-plot-legend',attr:{role:'group','aria-label':'图例'}});
  const frame = host.createDiv({cls:'nf-plot-frame'});
  const format=layout.aggregate==='count'?undefined:displayFormat(rows.find(row=>row.schema)?.schema?.[layout.y!]);
  const present=(n:number)=>format?numberText(n,format) ?? label.format(n):label.format(n);
  const axis=(n:number)=>{
    const raw=present(n);
    if (units(raw)<=8 && (n===0 || !/^[-￥¥€$£]?0(?:\.0+)?%?$/.test(raw))) return raw;
    const scaled=format==='percent'?n*100:n, suffix=format==='percent'?'%':'';
    const short=compact.format(scaled)+suffix;
    return Math.abs(scaled)>=1 && units(short)<=8 ? short : scaled.toExponential(1)+suffix;
  };
  const width = Math.min(1500,Math.max(240,host.clientWidth || host.parentElement?.clientWidth || 760));
  const height=Math.max(216,Math.min(294,Math.round(width*.65)));
  const count=layout.aggregate==='count';
  const svg = svgNode(frame,'svg',{viewBox:'0 0 '+width+' '+height,role:'img','aria-label':layout.caption || (count?'记录数':layout.y) || '折线图'});
  const levels=count && Number.isInteger(min) && Number.isInteger(max)?Math.min(4,max-min):4;
  const scale=Array.from({length:levels+1},(_,i)=>{
    const value=min+(max-min)*i/levels;
    return count && Number.isInteger(min) && Number.isInteger(max)?Math.round(value):value;
  });
  const left=Math.max(32,...scale.map(n=>units(axis(n))*7.4+12));
  const top = 17, w = width-left-14, h = height-top-36;
  const x = (i:number) => left+(labels.length === 1 ? w/2 : i/(labels.length-1)*w);
  const y = (n:number) => top+h-(n-min)/(max-min)*h;
  for (const value of scale) {
    const py = y(value);
    svgNode(svg,'line',{x1:left,x2:left+w,y1:py,y2:py,class:'nf-plot-grid'});
    svgNode(svg,'text',{x:left-9,y:py+4,'text-anchor':'end'}).textContent = axis(value);
  }
  const days=labels.every(day=>/^\d{4}-\d\d-\d\d$/.test(day) && day.startsWith(labels[0].slice(0,4)));
  const ticks = Math.max(1,Math.min(labels.length-1,Math.floor(w/(days?78:116))));
  const tickSpace=Math.max(5,Math.floor(w/(ticks>1?ticks*1.7:2.1)/7.5));
  for (let i=0; i<=ticks; i++) {
    if (labels.length === 1 && i) break;
    const index = Math.round(i*(labels.length-1)/ticks);
    const text=days?labels[index].slice(5).replace('-','/'):plotName(labels[index]);
    svgNode(svg,'text',{x:x(index),y:height-10,'text-anchor':labels.length===1?'middle':i===0?'start':i===ticks?'end':'middle'}).textContent = tick(text,tickSpace);
  }
  const plot = svgNode(svg,'svg',{x:left-4,y:top-4,width:w+8,height:h+8,viewBox:[left-4,top-4,w+8,h+8].join(' ')});
  const cursor = svgNode(plot,'line',{y1:top,y2:top+h,class:'nf-plot-cursor'});
  const offsets=new Map(labels.map((key,i)=>[key,x(i)]));
  const captions:{x:number;y:number;size:number}[]=[];
  const elements = lines.map((line,j) => {
    const name=plotName(line.name);
    const item = legend.createEl('button',{cls:'nf-series',text:name,attr:{'aria-pressed':'true'}});
    const color = seriesColor(colors?.[line.name],j);
    item.style.setProperty('--nf-series',color);
    const layer = svgNode(plot,'g',{stroke:color,fill:color});
    const values = Array.from(line.points,([key,n])=>({px:offsets.get(key)!,py:y(n),n})).sort((a,b)=>a.px-b.px);
    const coords = values.map(p => p.px.toFixed(2)+','+p.py.toFixed(2)).join(' ');
    if (layout.fill && values.length) svgNode(layer,'polygon',{points:values[0].px+','+(top+h)+' '+coords+' '+values[values.length-1].px+','+(top+h),stroke:'none',opacity:0.12});
    svgNode(layer,'polyline',{points:coords,'stroke-width':2.25,'stroke-linejoin':'round','stroke-linecap':'round',fill:'none'});
    if (values.length <= 30) for (const p of values) {
      svgNode(layer,'circle',{cx:p.px,cy:p.py,r:2.6});
      if (layout.labels && p.py>=top && p.py<=top+h) {
        const text=axis(p.n),size=units(text)*4+3;
        const cx=Math.max(left+size,Math.min(left+w-size,p.px));
        const cy=p.py-top<18?p.py+17:p.py-9;
        if (captions.some(other=>Math.abs(other.x-cx)<other.size+size && Math.abs(other.y-cy)<16)) continue;
        captions.push({x:cx,y:cy,size});
        svgNode(layer,'text',{x:cx,y:cy,'text-anchor':'middle',stroke:'none'}).textContent = text;
      }
    }
    const dot = svgNode(layer,'circle',{r:4,stroke:'var(--background-primary)','stroke-width':1.8});
    return {item,layer,dot,line,color,name};
  });
  fitLegend(legend,elements.map(entry=>entry.item),state);
  inspectLine(host,frame,svg,cursor,labels,elements,{x,y,width,left,w},present,state,open);
  if (layout.caption || excluded) host.createDiv({cls:'nf-plot-caption',text:[layout.caption,
    excluded ? String(excluded)+' 条记录缺少日期或数值' : ''].filter(Boolean).join(' · ')});
}
