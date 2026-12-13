import {parseYaml, stringifyYaml, normalizePath, Notice, parseLinktext, type Plugin, type TFile, type Vault} from 'obsidian';
import {convertFinanceBase} from './finance-native';

export type MigrationResult = {converted: string[]; failed: string[]};

/** Upgrade only the retired finance layout. Notes and user-created native views
 * are untouched. A recoverable original is saved before the atomic Base edit. */
export async function migrateFinanceBases(vault: Vault, pluginId: string, active = () => true, files: Iterable<TFile> = vault.getFiles()): Promise<MigrationResult> {
  const result: MigrationResult = {converted: [], failed: []};
  const folder = normalizePath(`${vault.configDir}/plugins/${pluginId}/backups/native-tables`);
  const ensureFolder = async (path: string) => {
    let current = '';
    for (const part of path.split('/')) {
      current = current ? `${current}/${part}` : part;
      if (!await vault.adapter.exists(current)) await vault.adapter.mkdir(current);
    }
  };
  for (const file of files) {
    if (!active()) break;
    if (file.extension !== 'base') continue;
    try {
      const original = await vault.read(file);
      // Do not parse or reserialize unrelated Bases, including malformed ones.
      if (!active() || !original.includes('nebula-finance')) continue;
      const converted = convertFinanceBase(parseYaml(original));
      if (!converted) {result.failed.push(file.path); continue;}
      if (!converted.changed) continue;
      await ensureFolder(folder);
      let index = 0;
      let backup: string;
      do {backup = `${folder}/${Date.now()}-${index++}.json`;} while (await vault.adapter.exists(backup));
      await vault.adapter.write(backup, JSON.stringify({path: file.path, content: original}, null, 2));
      let changed = false;
      await vault.process(file, current => {
        if (!active() || current !== original) return current;
        changed = true;
        return stringifyYaml(converted.data);
      });
      if (changed) result.converted.push(file.path);
      else result.failed.push(file.path); // Concurrent edit: leave the newer data alone.
    } catch {
      result.failed.push(file.path);
    }
  }
  return result;
}

/** Inspect a Base when it is used. Reading every Base at startup can make the
 * vault adapter wait for unrelated cloud downloads before loading plugin CSS. */
export function registerFinanceMigration(plugin: Plugin) {
  const {vault, workspace, metadataCache} = plugin.app;
  const checked = new WeakMap<TFile, number>();
  let active = true;
  let queue = Promise.resolve();
  plugin.register(() => {active = false;});

  function enqueue(files: () => Iterable<TFile>, report = false) {
    queue = queue.then(async () => {
      if (!active) return;
      const result = await migrateFinanceBases(vault, plugin.manifest.id, () => active, files());
      if (!active) return;
      for (const path of result.failed) {
        const file = vault.getFileByPath(path);
        if (file) checked.delete(file);
      }
      if (result.failed.length) new Notice('部分数据库文件未能检查或转换，可使用「转换旧版表格视图」重试。');
      else if (report) new Notice(`已转换 ${result.converted.length} 个旧版表格视图文件`);
    }).catch((error: unknown) => {if (active) console.error('旧版表格视图迁移未完成', error);});
    return queue;
  }
  function inspect(file: TFile | null) {
    if (!active || file?.extension !== 'base' || checked.get(file) === file.stat.mtime) return;
    checked.set(file, file.stat.mtime);
    void enqueue(() => vault.getFileByPath(file.path) === file ? [file] : []);
  }

  function inspectEmbed(link: string, sourcePath: string) {
    const {path} = parseLinktext(link);
    if (path) inspect(metadataCache.getFirstLinkpathDest(path, sourcePath));
  }
  function opened(file: TFile | null) {
    if (file?.extension !== 'md') {inspect(file); return;}
    for (const embed of metadataCache.getFileCache(file)?.embeds ?? []) inspectEmbed(embed.link, file.path);
  }

  plugin.registerEvent(workspace.on('file-open', opened));
  workspace.onLayoutReady(() => {
    if (!active) return;
    opened(workspace.getActiveFile());
    for (const leaf of workspace.getLeavesOfType('bases')) {
      const path = leaf.getViewState().state?.file;
      if (!leaf.isDeferred && typeof path === 'string') inspect(vault.getFileByPath(path));
    }
  });
  plugin.registerMarkdownPostProcessor((el, ctx) => {
    for (const embed of el.querySelectorAll<HTMLElement>('.internal-embed[src]')) {
      inspectEmbed(embed.getAttribute('src') ?? '', ctx.sourcePath);
    }
  });
  plugin.addCommand({id:'migrate-legacy-finance-views', name:'转换旧版表格视图', callback:() => enqueue(() => vault.getFiles(), true)});
}
