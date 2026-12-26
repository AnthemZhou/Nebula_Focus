import {Modal, Notice, type App, type Plugin} from 'obsidian';
import {strToU8,zipSync} from 'fflate';
import {mergeLocalRules,patchBaseLayout,readNotionBackup,type RestorePlan} from './notion-import-layout';
import {RULES_FILE} from './notion-rule-workspace';
import type {RecordService} from './record-api';

const archive = '.notion-backup/Notion-source.zip';
type Edit = {path:string; before?:string; after:string};
type Upgrade = {plan:RestorePlan; edits:Edit[]; layouts:number; filters:number};

export async function prepareLocalUpgrade(app:App):Promise<Upgrade> {
  const {vault} = app;
  if (!await vault.adapter.exists(archive)) throw Error('没有找到本地 Notion 备份包 '+archive);
  const size = (await vault.adapter.stat(archive))?.size;
  if (!size || size > 128*1024*1024) throw Error('请使用本库导出的元数据备份包');
  const plan = readNotionBackup(new Uint8Array(await vault.adapter.readBinary(archive)));
  const edits:Edit[] = [];
  let layouts = 0, filters = 0;
  for (const [path,items] of plan.files) {
    const file = vault.getFileByPath(path);
    if (!file) {plan.warnings.push(path+' 已移动，未改动');continue;}
    const before = await vault.read(file);
    try {
      const {text,changed,filters:fixed} = patchBaseLayout(before,items);
      if (changed || fixed) {edits.push({path,before,after:text});layouts+=changed;filters+=fixed;}
    } catch (error) {plan.warnings.push(path+' · '+(error instanceof Error ? error.message : '未能更新布局'));}
  }
  const rules = vault.getFileByPath(RULES_FILE);
  const before = rules ? await vault.read(rules) : undefined;
  const after = mergeLocalRules(before,plan);
  if (before !== after) edits.push({path:RULES_FILE,before,after});
  return {plan,edits,layouts,filters};
}

export async function applyLocalUpgrade(app:App,upgrade:Upgrade) {
  const {vault} = app;
  if (!upgrade.edits.length) return;
  const originals:Record<string,Uint8Array> = Object.create(null) as Record<string,Uint8Array>;
  for (const {path,before} of upgrade.edits) {
    const file = vault.getFileByPath(path);
    if (before === undefined ? !!file : !file || await vault.read(file) !== before)
      throw Error('预览后文件已变化，请重新检查 · '+path);
    if (before !== undefined) originals[path] = strToU8(before);
  }
  originals['restore.json'] = strToU8(JSON.stringify({version:1,created:upgrade.edits.filter(e=>e.before===undefined).map(e=>e.path)}));
  const backup = '.notion-backup/Before-local-views-'+new Date().toISOString().replace(/[:.]/g,'-')+'.zip';
  if (await vault.adapter.exists(backup)) throw Error('备份文件已存在，请重试');
  const buffer = new Uint8Array(zipSync(originals,{level:3})).buffer;
  await vault.adapter.writeBinary(backup,buffer);
  const saved = new Uint8Array(await vault.adapter.readBinary(backup));
  if (saved.length !== buffer.byteLength || !new Uint8Array(buffer).every((byte,i) => saved[i]===byte))
    throw Error('无法验证备份，未更改数据库');
  const committed:Edit[] = [];
  try {
    for (const edit of upgrade.edits) {
      const {path,before,after} = edit;
      if (before === undefined) await vault.create(path,after);
      else {
        const file = vault.getFileByPath(path);
        if (!file) throw Error('文件已移动 · '+path);
        await vault.process(file,current => {
          if (file.path !== path || current !== before) throw Error('文件已变化 · '+path);
          return after;
        });
      }
      committed.push(edit);
    }
  } catch (error) {
    // Roll back only bytes this operation wrote, never concurrent changes.
    let failed = 0;
    for (const {path,before,after} of committed.reverse()) {
      const file = vault.getFileByPath(path);
      if (!file || before === undefined) {failed++;continue;}
      try {
        await vault.process(file,current => {
          if (file.path !== path || current !== after) throw Error('文件已变化');
          return before;
        });
      } catch {failed++;}
    }
    const reason = error instanceof Error ? error.message : '升级失败';
    throw Error(reason+(failed ? '。部分文件已变化，请核对备份 '+backup : '。本次改动已回退。'));
  }
  return backup;
}

class RestoreDialog extends Modal {
  constructor(app:App,private records:()=>RecordService) {super(app);}
  async onOpen() {
    this.setTitle('恢复本地计算与视图');
    const el = this.contentEl;
    el.setText('正在检查本地备份…');
    try {
      const upgrade = await prepareLocalUpgrade(this.app);
      const {edits,plan,layouts} = upgrade;
      el.empty();
      el.createEl('p',{text:'已识别 '+plan.formulas+' 个公式、'+plan.rollups+' 个汇总，待恢复 '+layouts+' 个视图，修复 '+upgrade.filters+' 处快速筛选。'});
      if (edits.length) el.createEl('p',{text:'将先备份 '+edits.length+' 份配置文件。保留本地修改的规则、排序和筛选。启用自动计算后，计算结果变化时会更新所属笔记的对应属性。'});
      else el.createEl('p',{text:'当前库没有需要更新的配置。'});
      if (plan.warnings.length) {
        const details = el.createEl('details');
        details.createEl('summary',{text:String(plan.warnings.length)+' 项需留意'});
        for (const text of plan.warnings) details.createEl('p',{text});
      }
      const actions = el.createDiv({cls:'modal-button-container'});
      actions.createEl('button',{text:edits.length?'取消':'关闭'}).onclick=()=>this.close();
      if (!edits.length) return;
      const go = actions.createEl('button',{text:'备份并恢复',cls:'mod-cta'});
      go.onclick = async () => {
        go.disabled = true;
        try {
          await this.records().queueWrite(()=>applyLocalUpgrade(this.app,upgrade));
          new Notice('本地计算与视图已恢复');
          this.close();
        } catch (error) {el.createEl('p',{cls:'nf-layout-error',text:error instanceof Error ? error.message : '恢复失败'});}
      };
    } catch (error) {el.setText(error instanceof Error ? error.message : '无法读取备份');}
  }
  onClose() {this.contentEl.empty();}
}

export function registerNotionRestore(plugin:Plugin,records:()=>RecordService) {
  plugin.addCommand({id:'restore-notion-local-views',name:'从本地 Notion 备份恢复公式与视图',callback:()=>new RestoreDialog(plugin.app,records).open()});
}
