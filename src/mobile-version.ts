import {Notice, type Plugin} from 'obsidian';
import {id, version} from '../manifest.json';

// Obsidian keeps the startup manifest in memory. A file provider can deliver
// an update later, even after a cold start. Don't interrupt a draft or a job.
export function watchMobileVersion(plugin: Plugin, doc: Document) {
  const win = doc.defaultView;
  if (!win) return;
  const {adapter, configDir} = plugin.app.vault;
  const dir = plugin.manifest.dir ?? `${configDir}/plugins/${id}`;
  let timer: number | undefined;
  let generation = 0;
  let announced: string | undefined;

  async function check(ticket: number) {
    try {
      const file: unknown = JSON.parse(await adapter.read(`${dir}/manifest.json`));
      if (ticket !== generation || doc.hidden || !file || typeof file !== 'object' ||
        !('id' in file) || file.id !== id || !('version' in file) || typeof file.version !== 'string' ||
        !/^\d+\.\d+\.\d+$/.test(file.version)) return;
      if (file.version === version) {announced = undefined; return;}
      if (file.version === announced) return;
      announced = file.version;
      new Notice(`Nebula Focus 正在运行 ${version}，本机插件清单为 ${file.version}。请等同步完成并保存好草稿，再重新加载插件。`, 9000);
    } catch {
      // Offline, evicted or partially written. Try again on the next resume.
    }
  }
  const schedule = () => {
    const ticket = ++generation;
    win.clearTimeout(timer);
    if (!doc.hidden) timer = win.setTimeout(() => {void check(ticket);}, 5000);
  };
  plugin.registerDomEvent(doc, 'visibilitychange', schedule);
  plugin.register(() => {generation++; win.clearTimeout(timer);});
  schedule();
}
