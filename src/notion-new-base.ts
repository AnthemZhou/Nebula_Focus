import type {App, TFile} from 'obsidian';
import {stringify} from 'yaml';
import {configId} from './config-id';
import {safePath} from './record-rules';
import {findRules, readRuleDocument, RULES_FILE, sourceFolder} from './notion-rule-workspace';

// A new database owns an empty folder. No existing note is enrolled or
// assigned an imported ID. The row marker and folder must match together.
export function localDatabase(path:string,id:string) {
  safePath(path);
  if (path.split('/').some(part=>/^_|[[\]*?"<>]/.test(part)) || !id.trim() || path.endsWith('.base'))
    throw Error('请使用普通数据库名称，不含方括号、文件扩展名或隐藏目录');
  const name=path.split('/').pop()!;
  const title='formula.Nebula标题_名称';
  const fields={
    名称:{type:'text'},状态:{type:'select',options:['未开始','进行中','已完成'],
      optionColors:{未开始:'gray',进行中:'blue',已完成:'green'}},日期:{type:'date'},
  };
  const profile={titleProperty:'名称',titleColumn:title,tags:{状态:'single'},wrap:true,attachments:[]};
  const meta={titleProperty:'名称',nebulaTable:profile,nebulaRecords:{folder:path,defaults:{nf_source_collection:id},fields},
    dateProperties:['日期'],order:[title,'note.状态','note.日期']};
  const cards=(kind:string,title:string,extra:Record<string,unknown>={})=>({
    ...meta,name:title,type:'nebula-'+kind,nebulaLayout:{kind,database:path+'.base',sourceView:id+'-'+kind,...extra},
  });
  const base={
    filters:{and:['file.ext == "md"','file.folder == '+JSON.stringify(path),'note["nf_source_collection"] == '+JSON.stringify(id)]},
    formulas:{Nebula标题_名称:'file.asLink(if(note["名称"], note["名称"], file.name))'},
    properties:{[title]:{displayName:'名称'}},
    views:[
      {...meta,type:'table',name:'表格',columnSize:{[title]:260,'note.状态':140,'note.日期':176}},
      {...cards('board','看板',{group:'状态',groupSort:'manual',hideEmpty:false,cover:'none'}),groupBy:{property:'note.状态',direction:'ASC'}},
      cards('gallery','画廊',{cover:'page_content_first',size:'medium',fit:'cover'}),
      cards('list','列表'),cards('feed','动态',{defaultDate:'日期'}),
      cards('calendar','日历',{defaultDate:'日期',zoom:'month'}),
      cards('timeline','时间线',{defaultDate:'日期',zoom:'month'}),
    ],
  };
  const source={name,folder:path,properties:{名称:{type:'title'},状态:{type:'select'},日期:{type:'date'}}};
  return {text:stringify(base,{aliasDuplicateObjects:false,lineWidth:0}),source};
}

export async function createLocalBase(app:App,path:string) {
  const vault=app.vault,id=configId(),filePath=path+'.base';
  const {text,source}=localDatabase(path,id);
  const rules=findRules(app,filePath);
  const owner=rules?.path.slice(0,-RULES_FILE.length) ?? '';
  source.folder=path.slice(owner.length);
  if (!source.folder || !path.startsWith(owner)) throw Error('规则文件位置无效');
  const merge=(raw:string)=>{
    const doc=readRuleDocument(raw);
    if (Object.hasOwn(doc.sources,id) || Object.keys(doc.sources).some(k=>sourceFolder(rules!,doc.sources,k)===path))
      throw Error('已有数据库使用这个文件夹');
    doc.sources[id]=source;
    return JSON.stringify(doc,null,2)+'\n';
  };
  if (rules) merge(await vault.read(rules));
  if (vault.getAbstractFileByPath(filePath)) throw Error('数据库已存在');
  const base=await vault.create(filePath,text);
  try {
    const check=()=>{
      if (findRules(app,filePath)!==rules || vault.getFileByPath(filePath)!==base)
        throw Error('目录配置已改变，未添加规则');
    };
    check();
    if (rules) await vault.process(rules,raw=>{check();return merge(raw);});
    else await vault.create(RULES_FILE,JSON.stringify({version:1,autoRefresh:true,sources:{[id]:source}},null,2)+'\n');
  } catch (error) {
    if (vault.getFileByPath(filePath)===base && await vault.read(base)===text) await app.fileManager.trashFile(base);
    else throw Error('规则保存失败，数据库文件也已更改，已保留现场');
    throw error;
  }
  return base;
}

export type NewBase = (path:string)=>Promise<TFile>;
