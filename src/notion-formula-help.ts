import type {RuleProperty} from './notion-rule-model';

// Complete, editable examples, built only when the picker opens. Prefer the
// current schema over invented property names for the reference examples.
type Example=[name:string,description:string,...args:string[]];
export type FormulaHelp={group:string;name:string;description:string;args:string[];example:string};
export function formulaHelp(fields:Record<string,RuleProperty>,exclude:string):FormulaHelp[] {
  const keys=Object.keys(fields).filter(k=>k!==exclude);
  const prop=(key:string)=>'prop('+JSON.stringify(key)+')';
  const entry=keys.find(k=>fields[k].type==='title')??keys[0]??'名称';
  const person=keys.find(k=>['created_by','last_edited_by','people'].includes(fields[k].type));
  const author=person && fields[person].type!=='people'?prop(person):prop(person??'成员')+'.first()';
  const list='[2, 5, 8]',text='"早安，世界"',sample='"A12 B34"',match='"[0-9]+"',date='today()',days='"days"';
  const sections:Record<string,Example[]>={
    常用:[
      ['prop','读取当前记录的字段',JSON.stringify(entry)],
      ['if','判断条件，返回两种结果之一','true','"已完成"','"待办"'],
      ['empty','检查是否为空，0 和 false 也算空','""'],
      ['round','四舍五入，指定小数位','3.14159','2'],
      ['sum','求和，忽略空值',list],
      ['formatDate','日期转文字，指定格式',date,'"YYYY-MM-DD"'],
      ['style','文字颜色、背景、粗体与下划线','"完成"','"green"','"green_background"'],
      ['link','生成可点击的网址、电话或邮箱链接','"查看文档"','"https://www.notion.com/help/formula-syntax"'],
    ],
    逻辑:[
      ['ifs','依次判断多个条件','false','"暂停"','true','"进行中"','"结束"'],
      ['and','条件同时成立','true','1 < 2'],['or','任一条件成立','false','1 < 2'],
      ['not','对条件取反','false'],['equal','两个值相等','1','1'],['unequal','两个值不相等','1','2'],
      ['let','定义一个局部变量','x','2','x * x'],['lets','定义多个局部变量','x','2','y','3','x + y'],
    ],
    文本:[
      ['format','转为文字','123'],['length','字符数或列表项数',text],
      ['contains','文本包含指定内容',text,'"世界"'],['substring','截取文本，索引从 0 起，不含结束位置',text,'0','2'],
      ['trim','去除两端空格','"  早安  "'],['upper','转为大写','"hello"'],['lower','转为小写','"HELLO"'],
      ['repeat','重复文字','"★"','3'],['split','按分隔符拆分为列表',text,'"，"'],
      ['join','把列表连接成文字','["春", "夏"]','"、"'],
      ['test','检查是否匹配正则表达式',sample,match],['match','提取所有正则匹配项',sample,match],
      ['replace','替换第一个正则匹配项',sample,match,'"*"'],['replaceAll','替换全部正则匹配项',sample,match,'"*"'],
      ['unstyle','去掉样式和颜色','style("文字", "red")'],
    ],
    数字:[
      ['toNumber','将数字文本、日期或布尔值转换为数值','"42"'],
      ['formatNumber','格式化数字、百分比或货币','0.125','"percent"','1'],
      ['mean','计算平均值',list],['median','计算中位数',list],['min','取最小值',list],['max','取最大值',list],
      ['abs','绝对值','-8'],['ceil','向上取整','1.2'],['floor','向下取整','1.8'],['sign','判断正负号','-3'],
      ['add','两数相加','3','2'],['subtract','两数相减','3','2'],['multiply','两数相乘','3','2'],
      ['divide','两数相除','3','2'],['mod','除法的余数','7','3'],['pow','求幂','2','3'],
      ['sqrt','平方根','9'],['cbrt','立方根','27'],['pi','圆周率'],['e','自然常数'],
      ['exp','自然指数','2'],['ln','自然对数','e()'],['log2','以 2 为底的对数','8'],['log10','常用对数','100'],
    ],
    日期:[
      ['today','本地今天的日期'],['now','本地当前时间'],
      ['dateAdd','日期向后增加天数或其他单位',date,'7',days],['dateSubtract','日期向前减去天数或其他单位',date,'7',days],
      ['dateBetween','计算两个日期之间的间隔','dateAdd(today(), 7, "days")',date,days],
      ['dateRange','合并开始和结束日期为区间',date,'dateAdd(today(), 7, "days")'],
      ['dateStart','区间开始日期','dateRange(today(), dateAdd(today(), 7, "days"))'],
      ['dateEnd','区间结束日期','dateRange(today(), dateAdd(today(), 7, "days"))'],
      ['parseDate','解析 ISO 日期','"2026-01-01"'],['timestamp','日期转毫秒时间戳','now()'],
      ['fromTimestamp','毫秒时间戳转日期','1704067200000'],
      ['year','年份',date],['month','月份',date],['date','一个月中的第几日',date],
      ['day','星期几，周一为 1',date],['week','一年中的第几周',date],['hour','小时','now()'],['minute','分钟','now()'],
    ],
    列表:[
      ['map','对每项进行计算，可用 current 和 index',list,'current * 2'],
      ['filter','只保留符合条件的项',list,'current > 3'],['find','查找首个符合条件的项',list,'current > 3'],
      ['findIndex','首个符合条件的索引，找不到返回 -1',list,'current > 3'],
      ['some','任一项满足条件',list,'current > 3'],['every','全部项满足条件',list,'current > 3'],
      ['includes','列表是否包含指定值',list,'5'],['first','第一项',list],['last','最后一项',list],
      ['at','按索引取值，从 0 开始',list,'1'],['slice','截取列表，不含结束位置',list,'0','2'],
      ['sort','按值或表达式升序排列','[5, 2, 8]','current'],['reverse','反转顺序',list],
      ['unique','去除重复项','[1, 1, 2]'],['flat','展开一层嵌套列表','[[1, 2], [3]]'],
      ['concat','合并多个列表','[1, 2]','[3, 4]'],
    ],
    成员与页面:[
      ['id','当前页面或关联页面的标识，本地新记录使用路径'],
      ['name','成员姓名，需要人员字段',author],
      ['email','成员邮箱，仅使用已保存在本地的地址',author],
    ],
  };
  return Object.entries(sections).flatMap(([group,rows])=>rows.map(([name,description,...args])=>
    ({group,name,description,args,example:name+'('+args.join(', ')+')'})));
}

export function findHelp(items:FormulaHelp[],input:string,group='') {
  const tokens=input.normalize('NFKC').trim().toLowerCase().replace(/\(\)?$/,'').split(/\s+/);
  const score=(name:string)=>name===tokens[0]?0:name.startsWith(tokens[0])?1:2;
  return items.filter(f=>(!group || f.group===group) && tokens.every(t=>
    [f.name,f.description,f.group].some(s=>s.toLowerCase().includes(t))))
    .sort((a,b)=>score(a.name.toLowerCase())-score(b.name.toLowerCase()));
}

export function callTemplate(fn:FormulaHelp,selected:string) {
  const wrap=!!selected && fn.args.length && !['prop','let','lets'].includes(fn.name);
  const args=fn.args.slice();
  if (wrap) args[0]=selected;
  const text=fn.name+'('+args.join(', ')+')';
  // Select the next editable argument so inserting a property or typing
  // replaces a sample, without upsetting the original expression.
  if (!args.length || wrap && args.length===1) return {text,start:0,end:text.length};
  const start=fn.name.length+1+(wrap?selected.length+2:0);
  return {text,start,end:start+args[wrap?1:0].length};
}
