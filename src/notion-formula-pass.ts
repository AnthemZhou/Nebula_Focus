import type {RuleValue} from './notion-text-style';
import type {Expr} from './notion-formula';

// Only cache the shape of the expression between rows, never its value.
const dependency=new WeakMap<Expr,number>();
const scopes=new Set(['map','filter','sort','find','findIndex','some','every']);
const iterator=1,binding=2;
function depends(node:Expr):number {
  if (node.kind==='literal') return 0;
  if (node.kind==='variable') return node.name==='current' || node.name==='index'?iterator:binding;
  const prior=dependency.get(node);
  if (prior!==undefined) return prior;
  let flags=node.name==='currentProp'?iterator:0;
  node.args.forEach((arg,i)=>{
    // An inner list expression replaces both current and index. Any free
    // let/lets name remains conservatively dependent on the outer iteration.
    const inner=i===1 && scopes.has(node.name);
    flags|=depends(arg)&(inner?binding:iterator|binding);
  });
  dependency.set(node,flags);
  return flags;
}

export function checkTree(root:Expr) {
  const stack:[Expr,number][]=[[root,1]];
  while (stack.length) {
    const [node,depth]=stack.pop()!;
    if (depth>192) throw Error('公式嵌套过深，请拆分计算');
    if (node.kind==='call') for (const arg of node.args) stack.push([arg,depth+1]);
  }
}

// Imported formulas can multiply the same list or text many times in just a
// few tokens. Charge intermediate work too, even if the final result is tiny.
const maxSize=4*1024*1024;
export class FormulaPass {
  private cache?:Map<Expr,RuleValue>;
  private sizes?:WeakMap<object,number>;
  private steps=500000;
  private room=64*1024*1024;
  start(node:Expr,inside:boolean):Map<Expr,RuleValue>|undefined {
    if (--this.steps<0) throw Error('计算步骤过多，请简化嵌套公式');
    if (inside && node.kind==='call' && !depends(node)) return this.cache??=new Map<Expr,RuleValue>();
  }
  private weight(value:RuleValue):number {
    if (value===null || typeof value!=='object') return typeof value==='string'?16+value.length:16;
    const prior=this.sizes?.get(value);
    if (prior!==undefined) return prior;
    let size=16;
    if (Array.isArray(value)) {
      for (const item of value) {
        size+=this.weight(item);
        if (size>maxSize) break;
      }
    } else for (const run of value.runs) size+=64+run.text.length+(run.url?.length??0);
    (this.sizes??=new WeakMap()).set(value,size);
    return size;
  }
  charge(value:RuleValue) {
    const units=this.weight(value);
    if (units>maxSize || (this.room-=units)<0) throw Error('公式中间结果过大，请缩小范围');
  }
  join(count:number,separator:string) {
    if ((count-1)*separator.length>maxSize) throw Error('连接后的文本过长');
  }
}
