import {Notice,type Plugin} from 'obsidian';
import {id,version} from '../manifest.json';

// The JS bundle has its own immutable version. A synced manifest can arrive
// before the script or CSS, or while an older instance is still in memory.
export const runningVersion=version;
const valid=(value:unknown):value is string=>typeof value==='string' && value.length<=48 &&
  /^\d+\.\d+\.\d+(?:[-+][a-zA-Z0-9.-]+)?$/.test(value);

function activeStyles(doc:Document) {
  const probe=doc.body.createSpan({cls:'bui-build-probe',attr:{'aria-hidden':'true'}});
  probe.hidden=true;
  try {
    const css=doc.defaultView?.getComputedStyle(probe).getPropertyValue('--nebula-focus-css-version').trim();
    // WebKit can serialize the adjacent numeric tokens in 1.12.0 as 1.12/**/.0.
    // Accept only the empty CSS separator at the patch boundary.
    const detected=css?.replace(/^(\d+\.\d+)\/\*\*\/(?=\.\d)/, '$1');
    return valid(detected)?detected:undefined;
  } finally {probe.remove();}
}

// Never read notes, data.json, the font or the full program for this check.
// A placeholder in cloud storage may stay unavailable. Don't block settings.
export async function installedVersion(plugin:Plugin,win:Window) {
  if (plugin.manifest.id!==id) return;
  const {vault}=plugin.app;
  const directory=plugin.manifest.dir ?? vault.configDir+'/plugins/'+id;
  if (!directory || directory.split('/').some(s=>!s || s==='..' || s==='.' || /[\\:\0]/.test(s))) return;
  let timer:number|undefined;
  try {
    const text=await Promise.race([
      vault.adapter.read(directory+'/manifest.json'),
      new Promise<undefined>(resolve=>{timer=win.setTimeout(()=>resolve(undefined),3000);}),
    ]);
    if (typeof text!=='string' || text.length>65536) return;
    const data=JSON.parse(text) as {id?:unknown;version?:unknown};
    return data?.id===id && valid(data.version)?data.version:undefined;
  } catch {return;}
  finally {win.clearTimeout(timer);}
}

export function versionReport(css?:string,installed?:string,loaded?:string) {
  const mismatch=[css,installed,loaded].some(v=>v && v!==runningVersion);
  const lines=['运行程序　'+runningVersion,'当前样式　'+(css ?? '未识别'),'本机清单　'+(installed ?? '暂未读取')];
  if (loaded && loaded!==installed && loaded!==runningVersion) lines.push('启动清单　'+loaded);
  if (mismatch) lines.push('版本不一致。请等待插件文件同步完成，保存工作后重新加载插件。');
  else if (!css || !installed) lines.push('暂时无法核对全部文件。请确认已下载到此设备，再试一次。');
  else lines.push('本机版本一致。');
  return lines.join('\n');
}

export async function checkBuild(plugin:Plugin,doc:Document) {
  const css=activeStyles(doc),win=doc.defaultView;
  const installed=win?await installedVersion(plugin,win):undefined;
  return versionReport(css,installed,valid(plugin.manifest.version)?plugin.manifest.version:undefined);
}

export function registerBuildCheck(plugin:Plugin) {
  plugin.addCommand({id:'check-local-version',name:'检查本机插件版本',callback:async()=>{
    new Notice(await checkBuild(plugin,plugin.app.workspace.containerEl.ownerDocument),11000);
  }});
}
