import {isImeKey} from './ime-key';
import {fitMobileSheet} from './mobile-sheet';
import {type App, Modal, Notice, type TFile, TFolder, setIcon} from 'obsidian';
import type {NewBase} from './notion-new-base';
import {validPageName} from './page-tree';

export type SidebarCreation = 'database' | 'folder';

type CreateOptions = {
  kind: SidebarCreation;
  parentTitle?: string;
  directory: string;
  calculated: boolean;
  createCalculatedBase?: NewBase;
  available: () => boolean;
  ensureParent: () => Promise<string>;
  created: (path: string, database: TFile | undefined, reveal: boolean) => Promise<void>;
};

function nameFor(input: string, kind: SidebarCreation) {
  const name = validPageName(kind === 'database' ? input.trim().replace(/\.base$/i, '') : input);
  // A trailing dot is ambiguous on Windows and a reserved name cannot sync.
  if (!name || /[. ]$/.test(name) || /^(?:aux|con|prn|nul|(?:com|lpt)[1-9])(?:\.|$)/i.test(name)) return null;
  return name;
}

function plainDatabase(path: string, name: string) {
  return JSON.stringify({
    filters: {and: ['file.ext == "md"', 'file.folder == ' + JSON.stringify(path)]},
    views: [{type: 'table', name, order: ['file.name'], nebulaRecords: {folder: path}}],
  }, null, 2) + '\n';
}

/** The modal owns draft state only. Check collisions before materializing the
 * parent folder of a standalone page, and again after any asynchronous work. */
export class SidebarCreateModal extends Modal {
  private releaseSheet?: () => void;
  private closed = false;
  private busy = false;

  constructor(app: App, private readonly options: CreateOptions) { super(app); }

  onClose() {
    this.releaseSheet?.();
    this.closed = true;
  }

  onOpen() {
    this.releaseSheet = fitMobileSheet(this.contentEl);
    const {kind, parentTitle, directory, calculated, createCalculatedBase} = this.options;
    const label = kind === 'database' ? '数据库' : '文件夹';
    this.setTitle('新建' + label);
    this.modalEl.classList.add('bui-sidebar-create-modal');
    const host = this.contentEl;
    const destination = host.createDiv({cls:'bui-create-destination'});
    setIcon(destination.createSpan({attr:{'aria-hidden':'true'}}), parentTitle ? 'folder' : 'vault');
    destination.createSpan({text:'位置 · ' + (parentTitle || '库的根目录')});
    const input = host.createEl('input', {type:'text', cls:'bui-create-name', attr:{
      'aria-label':label + '名称', placeholder:label + '名称', autocomplete:'off', enterkeyhint:'done',
    }});
    const status = host.createDiv({cls:'bui-create-status',attr:{role:'status','aria-live':'polite'}});
    let local: HTMLInputElement | undefined;
    if (kind === 'database' && createCalculatedBase) {
      const option = host.createEl('label', {cls:'bui-create-mode'});
      local = option.createEl('input', {type:'checkbox'});
      local.checked = calculated;
      option.createSpan({text:'启用公式、汇总和卡片视图'});
      const hint = host.createEl('p', {cls:'setting-item-description'});
      const shortHint = host.createEl('p', {cls:'bui-create-short-hint'});
      const describe = () => {
        hint.textContent = local?.checked
          ? '含表格、看板、画廊、列表、动态、日历和时间线。新规则默认将结果写回笔记，已有规则沿用原设置。'
          : '创建普通表格和同名文件夹，新记录会保存在这个文件夹中。';
        shortHint.textContent = local?.checked ? '新规则默认把结果写回笔记' : '普通表格，记录存入同名文件夹';
      };
      describe();
      local.addEventListener('change', describe);
    }
    const actions = host.createDiv({cls:'modal-button-container'});
    const cancel = actions.createEl('button', {text:'取消', attr:{type:'button'}});
    const save = actions.createEl('button', {text:'创建', cls:'mod-cta', attr:{type:'button'}});
    cancel.onclick = () => {if (!this.busy) this.close();};
    const setBusy = (value: boolean) => {
      this.busy = value;
      input.readOnly = value;
      if (local) local.disabled = value;
      save.disabled = cancel.disabled = value;
      save.textContent = value ? '创建中…' : '创建';
    };
    const issue = (message: string) => {
      status.textContent = message;
      input.setAttribute('aria-invalid','true');
      input.focus();
    };
    const submit = async () => {
      if (this.busy || this.closed || !this.options.available()) return;
      const name = nameFor(input.value, kind);
      if (!name) { issue(input.value.trim() ? '请避开路径符号和保留名称' : '请输入' + label + '名称'); return; }
      const path = directory ? directory + '/' + name : name;
      const {vault} = this.app;
      const check = () => {
        if (vault.getAbstractFileByPath(path) ||
            (kind === 'database' && (vault.getAbstractFileByPath(path + '.base') || vault.getAbstractFileByPath(path + '.md'))))
          throw Error('这里已有同名项目，请换一个名称');
      };
      let database: TFile | undefined;
      setBusy(true);
      try {
        check();
        if (await this.options.ensureParent() !== directory) throw Error('上级目录已变更，请重新打开');
        if (this.closed || !this.options.available()) return;
        check();
        const folder = await vault.createFolder(path);
        if (kind === 'database') {
          try {
            database = local?.checked && createCalculatedBase
              ? await createCalculatedBase(path)
              : await vault.create(path + '.base', plainDatabase(path, name));
          } catch (error) {
            // Roll back only an empty folder created by this exact operation.
            if (folder instanceof TFolder && !folder.children.length && vault.getAbstractFileByPath(path) === folder &&
                !vault.getAbstractFileByPath(path + '.base')) await this.app.fileManager.trashFile(folder);
            throw error;
          }
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : '创建失败，请重试';
        if (this.closed) new Notice(message);
        else { setBusy(false); issue(message); }
        return;
      }
      // Once created, an open error must not offer to create a second copy.
      const reveal = !this.closed && this.options.available();
      if (!this.closed) this.close();
      try { await this.options.created(path, database, reveal); }
      catch { new Notice(label + '已创建，请在侧栏中打开'); }
    };
    input.oninput = () => {status.textContent = ''; input.removeAttribute('aria-invalid');};
    let composing = false;
    input.addEventListener('compositionstart', () => {composing = true;});
    input.addEventListener('compositionend', () => {
      // A WebKit confirmation keydown can arrive after compositionend.
      input.ownerDocument.defaultView?.setTimeout(() => {composing = false;}, 0);
    });
    input.onkeydown = event => {
      if (event.key === 'Enter' && !isImeKey(event) && !composing) {
        event.preventDefault(); void submit();
      }
    };
    save.onclick = () => {void submit();};
    input.focus();
  }
}
