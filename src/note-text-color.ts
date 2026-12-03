import {Modal, Notice, type Editor, type Plugin} from 'obsidian';
import {notionColors} from './notion-text-style';

const colors = Object.keys(notionColors).join('|');
const opening = new RegExp('<span color="(' + colors + ')(_bg)?">$');
const closing = '</span>';

/** Keep selected text editable in ordinary Markdown and in a Notion export.
 * Expand our adjacent wrappers so applying a new colour replaces the old one. */
function selection(editor: Editor) {
  const content = editor.getValue();
  let from = editor.posToOffset(editor.getCursor('from')), to = editor.posToOffset(editor.getCursor('to'));
  const text = content.slice(from,to);
  let foreground = '', background = '';
  while (content.startsWith(closing,to)) {
    const match = opening.exec(content.slice(Math.max(0,from-40),from));
    if (!match) break;
    if (match[2]) background ||= match[1]; else foreground ||= match[1];
    from -= match[0].length; to += closing.length;
  }
  return {from,to,text,source:content.slice(from,to),foreground,background};
}
function wrap(text: string, foreground: string, background: string) {
  if (!text) return text;
  const span = (color: string, value: string) => '<span color="' + color + '">' + value + closing;
  const ink = foreground ? span(foreground,text) : text;
  return background ? span(background + '_bg',ink) : ink;
}

class TextColorModal extends Modal {
  constructor(plugin: Plugin, private editor: Editor) {super(plugin.app);}
  onOpen() {
    const range = selection(this.editor);
    this.setTitle('文字颜色与背景');
    const select = (label: string, initial: string) => {
      const field = this.contentEl.createEl('label', {cls:'bui-text-color-choice',text:label});
      const picker = field.createEl('select');
      picker.createEl('option',{value:'',text:'默认'});
      for (const [value, text] of Object.entries(notionColors)) picker.createEl('option',{value,text});
      picker.value = initial;
      return picker;
    };
    const ink = select('文字颜色',range.foreground), fill = select('背景色',range.background);
    const actions = this.contentEl.createDiv({cls:'modal-button-container'});
    actions.createEl('button',{text:'取消'}).onclick = () => this.close();
    actions.createEl('button',{text:'应用',cls:'mod-cta'}).onclick = () => {
      if (this.editor.getValue().slice(range.from,range.to) !== range.source) {
        new Notice('选区内容已变化，请重新选择文字。'); return;
      }
      // Separate inline spans preserve blank lines and the existing block boundaries.
      const lines = range.text.split('\n');
      const result = lines.map((line,i) => {
        const atStart = i > 0 || this.editor.offsetToPos(range.from).ch === 0;
        const prefix = atStart ? /^\s*(?:(?:#{1,6}|>|[-*+]|\d+[.)])\s+)*/.exec(line)?.[0] ?? '' : '';
        return prefix + wrap(line.slice(prefix.length), ink.value, fill.value);
      }).join('\n');
      this.editor.replaceRange(result,this.editor.offsetToPos(range.from),this.editor.offsetToPos(range.to));
      if (lines.length === 1 && result === wrap(range.text, ink.value, fill.value)) {
        const end = range.from + result.length - closing.length * (Number(!!ink.value) + Number(!!fill.value));
        this.editor.setSelection(this.editor.offsetToPos(end-range.text.length),this.editor.offsetToPos(end));
      }
      this.close();
    };
  }
  onClose() {this.contentEl.empty();}
}

export function registerTextColor(plugin: Plugin) {
  const title = '文字颜色与背景';
  plugin.addCommand({id:'format-selected-text-color', name:title, editorCheckCallback(checking,editor) {
    if (!editor.somethingSelected()) return false;
    if (!checking) new TextColorModal(plugin,editor).open();
    return true;
  }});
  plugin.registerEvent(plugin.app.workspace.on('editor-menu',(menu,editor) => {
    if (editor.somethingSelected()) menu.addItem(item => item.setTitle(title).setIcon('palette').onClick(() => new TextColorModal(plugin,editor).open()));
  }));
}
