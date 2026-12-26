import type {RuleSources} from './notion-rule-model';

// Local midnight can be 23 or 25 hours away on a time-zone transition.
// Ignore function names inside quoted text and block comments.
function cadence(source:RuleSources[string]) {
  let days=false;
  for (const field of Object.values(source.properties)) {
    const expression=field.formula?.expression;
    if (typeof expression!=='string') continue;
    const code=expression.replace(/"(?:\\.|[^"\\])*"|\/\*[\s\S]*?\*\//gu,' ');
    if (/\bnow\s*\(/.test(code)) return 'minute';
    days ||= /\btoday\s*\(/.test(code);
  }
  return days ? 'day' : undefined;
}

export function ruleTimes(sources:RuleSources,clock:Date,selection?:Set<string>) {
  const stamps=new Map<string,string>();
  let next=Infinity;
  for (const id of selection ?? Object.keys(sources)) {
    if (!Object.hasOwn(sources,id)) continue;
    const unit=cadence(sources[id]);
    if (unit==='minute') {
      const minute=Math.floor(clock.getTime()/60000);
      stamps.set(id,'m'+minute+':'+clock.getTimezoneOffset());
      next=Math.min(next,(minute+1)*60000);
    } else if (unit==='day') {
      stamps.set(id,'d'+clock.toDateString());
      next=Math.min(next,new Date(clock.getFullYear(),clock.getMonth(),clock.getDate()+1).getTime());
    }
  }
  return {stamps,next:Number.isFinite(next)?next:undefined};
}

export function relatedRuleSources(sources:RuleSources,ids:Iterable<string>) {
  const seen=new Set(ids);
  for (const id of seen) {
    if (!Object.hasOwn(sources,id)) continue;
    for (const spec of Object.values(sources[id].properties)) {
      if (spec.relation) seen.add(spec.relation.data_source_id);
    }
  }
  return seen;
}

// All sources displayed together share the first upcoming boundary. A
// sleeping webview can miss the timer, or wake up in a different time zone.
// Only refresh a visible document and let the next render re-arm the clock.
export class RuleTimer {
  private deadline?:number;
  private cancel?:()=>void;
  constructor(private now=()=>new Date()) {}
  include(win:Window | null,sources:RuleSources,ids:Set<string>,refresh:()=>void) {
    if (!win) return;
    const clock=this.now();
    const {next}=ruleTimes(sources,clock,ids);
    if (next===undefined || (this.deadline!==undefined && this.deadline<=next)) return;
    this.reset();
    this.deadline=next;
    const doc=win.document;
    const wake=()=>{
      if (doc.visibilityState==='hidden' || this.cancel!==cancel) return;
      const now=this.now();
      if (now.getTime()<next && now>=clock && now.getTimezoneOffset()===clock.getTimezoneOffset()) {
        win.clearTimeout(timer);
        timer=win.setTimeout(wake,next-now.getTime());
        return;
      }
      this.reset();
      refresh();
    };
    let timer=win.setTimeout(wake,Math.max(0,next-this.now().getTime()));
    const cancel=()=>{
      win.clearTimeout(timer);
      doc.removeEventListener('visibilitychange',wake);
    };
    this.cancel=cancel;
    doc.addEventListener('visibilitychange',wake);
  }
  reset() {
    this.cancel?.();
    this.deadline=this.cancel=undefined;
  }
}
