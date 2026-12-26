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
const label = new Intl.NumberFormat(undefined,{maximumFractionDigits:5});

export function renderLine(host:HTMLElement, rows:CardRow[], layout:NotionLayout, colors?:Record<string,string>) {
  const {labels,lines,min,max,excluded} = lineSeries(rows,layout);
  if (!labels.length) {host.createDiv({cls:'nf-layout-empty',text:'当前筛选下没有可绘制的数值'});return;}
  if (max <= min) throw Error('纵轴上限要高于下限');
  const legend = host.createDiv({cls:'nf-plot-legend'});
  const frame = host.createDiv({cls:'nf-plot-frame'});
  const width = Math.min(1500,Math.max(380,host.clientWidth || host.parentElement?.clientWidth || 760)),height = 294;
  const svg = svgNode(frame,'svg',{viewBox:'0 0 '+width+' '+height,role:'img','aria-label':layout.caption || layout.y || '折线图'});
  const left = 62, top = 17, w = width-left-20, h = height-top-36;
  const x = (i:number) => left+(labels.length === 1 ? w/2 : i/(labels.length-1)*w);
  const y = (n:number) => top+h-(n-min)/(max-min)*h;
  for (let i=0; i<=4; i++) {
    const value = min+(max-min)*i/4, py = y(value);
    svgNode(svg,'line',{x1:left,x2:left+w,y1:py,y2:py,class:'nf-plot-grid'});
    svgNode(svg,'text',{x:left-9,y:py+4,'text-anchor':'end'}).textContent = label.format(value);
  }
  const ticks = Math.max(1,Math.min(labels.length-1,Math.floor(w/95)));
  for (let i=0; i<=ticks; i++) {
    if (labels.length === 1 && i) break;
    const index = Math.round(i*(labels.length-1)/ticks);
    svgNode(svg,'text',{x:x(index),y:height-10,'text-anchor':labels.length===1?'middle':i===0?'start':i===ticks?'end':'middle'}).textContent = labels[index];
  }
  const plot = svgNode(svg,'svg',{x:left-4,y:top-4,width:w+8,height:h+8,viewBox:[left-4,top-4,w+8,h+8].join(' ')});
  const cursor = svgNode(plot,'line',{y1:top,y2:top+h,class:'nf-plot-cursor'});
  const details = host.createDiv({cls:'nf-plot-values',attr:{role:'status'}});
  const elements = lines.map((line,j) => {
    const item = legend.createEl('button',{cls:'nf-series',text:line.name,attr:{'aria-pressed':'true'}});
    const color = seriesColor(colors?.[line.name],j);
    item.style.setProperty('--nf-series',color);
    const layer = svgNode(plot,'g',{stroke:color,fill:color});
    const values = labels.flatMap((key,i) => {
      const n = line.points.get(key);
      return n === undefined ? [] : [{px:x(i),py:y(n),n}];
    });
    const coords = values.map(p => p.px.toFixed(2)+','+p.py.toFixed(2)).join(' ');
    if (layout.fill && values.length) svgNode(layer,'polygon',{points:values[0].px+','+(top+h)+' '+coords+' '+values[values.length-1].px+','+(top+h),stroke:'none',opacity:0.12});
    svgNode(layer,'polyline',{points:coords,'stroke-width':2.25,'stroke-linejoin':'round','stroke-linecap':'round',fill:'none'});
    if (values.length <= 30) for (const p of values) {
      svgNode(layer,'circle',{cx:p.px,cy:p.py,r:2.6});
      if (layout.labels) svgNode(layer,'text',{x:p.px,y:p.py-8,'text-anchor':'middle',stroke:'none'}).textContent = label.format(p.n);
    }
    const dot = svgNode(layer,'circle',{r:4,stroke:'var(--background-primary)','stroke-width':1.8});
    return {item,layer,dot,line,color};
  });
  let index = labels.length-1;
  frame.tabIndex = 0;
  frame.setAttribute('role','slider');
  frame.setAttribute('aria-label','选择数据点');
  frame.setAttribute('aria-valuemin','1');
  frame.setAttribute('aria-valuemax',String(labels.length));
  const select = (i:number) => {
    index = Math.max(0,Math.min(labels.length-1,i));
    cursor.setAttribute('x1',String(x(index)));
    cursor.setAttribute('x2',String(x(index)));
    const date = labels[index];
    details.empty();
    details.createEl('strong',{text:date});
    for (const {dot,line,item,color} of elements) {
      const n = line.points.get(date);
      dot.toggleClass('is-hidden',n === undefined);
      if (n !== undefined) {
        dot.setAttribute('cx',String(x(index)));
        dot.setAttribute('cy',String(y(n)));
      }
      if (item.getAttribute('aria-pressed')==='true')
        details.createSpan({cls:'nf-series',text:line.name+' '+(n===undefined?'—':label.format(n))}).style.setProperty('--nf-series',color);
    }
    frame.setAttribute('aria-valuenow',String(index+1));
    frame.setAttribute('aria-valuetext',Array.from(details.children,el=>el.textContent).join(' · '));
  };
  for (const {item,layer} of elements) item.onclick = () => {
    const hidden = item.getAttribute('aria-pressed')==='true';
    layer.toggleClass('is-hidden',hidden);
    item.setAttribute('aria-pressed',String(!hidden));
    select(index);
  };
  const inspect = (event:PointerEvent) => {
    const box = svg.getBoundingClientRect();
    if (!box.width) return;
    const next = Math.round(((event.clientX-box.left)/box.width*width-left)/w*(labels.length-1));
    if (next !== index) select(next);
  };
  frame.onpointermove = frame.onpointerdown = inspect;
  frame.onkeydown = event => {
    const next = ({ArrowLeft:index-1,ArrowRight:index+1,Home:0,End:labels.length-1} as Record<string,number>)[event.key];
    if (typeof next === 'number') {event.preventDefault(); event.stopPropagation(); select(next);}
  };
  select(index);
  if (layout.caption || excluded) host.createDiv({cls:'nf-plot-caption',text:[layout.caption,
    excluded ? String(excluded)+' 条记录缺少日期或数值' : ''].filter(Boolean).join(' · ')});
}
