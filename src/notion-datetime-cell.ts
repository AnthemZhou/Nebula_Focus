import {Notice} from 'obsidian';
import type {IdeaEntry, IdeaView} from './idea-native';
import {IDEA_TAG_READ_ONLY} from './idea-tag-support';
import {recordDate} from './record-date';

export function calendarParts(raw: unknown) {
  if (raw == null || raw === '') return {day:'', time:''};
  if (typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw) && recordDate(raw + 'T00:00Z')) return {day:raw, time:''};
  const stamp = recordDate(raw);
  if (stamp) {const [day, time] = stamp.text.split(' '); return {day, time};}
}

export function calendarValue(day: string, time: string): string | null {
  if (!day) return null;
  if (!time) {
    if (!calendarParts(day)) throw Error('日期无效');
    return day;
  }
  // The controls display device-local time. Store its offset for this date so
  // another reader can reconstruct the instant, including across DST changes.
  const date = new Date(day + 'T' + time);
  const parts = calendarParts(date);
  const withSeconds = (clock: string) => clock.length === 5 ? clock + ':00' : clock;
  if (!parts || parts.day !== day || withSeconds(parts.time) !== withSeconds(time))
    throw Error('当前时区没有这个日期或时间');
  const minutes = -date.getTimezoneOffset(), pad = (n: number) => String(n).padStart(2, '0');
  const zone = (minutes < 0 ? '-' : '+') + pad(Math.floor(Math.abs(minutes) / 60)) + ':' + pad(Math.abs(minutes) % 60);
  return day + 'T' + time + zone;
}

type Controls = {path: string; key: string; root: HTMLElement; day: HTMLInputElement; time: HTMLInputElement; saving: boolean};
export class NotionDateTimeCells {
  private cells = new Map<HTMLElement,Controls>();
  refresh(inner: HTMLElement, path: string, key: string, raw: unknown, view?: IdeaView, entry?: IdeaEntry) {
    const value = calendarParts(raw);
    let state = this.cells.get(inner);
    if (state && (!value || state.path !== path || state.key !== key || state.root.parentElement !== inner)) {
      this.remove(inner); state = undefined;
    }
    if (!value) return;
    const editable = () => !!view && !!entry && typeof view.updateProperty === 'function' && view._loaded !== false &&
      !view.readOnly && !view.isReadOnly && !view.queryController?.readOnly && !view.queryController?.isReadOnly &&
      !inner.closest(IDEA_TAG_READ_ONLY) && !inner.querySelector('.metadata-input-longtext[contenteditable="false"]');
    if (!state) {
      const root = inner.createDiv({cls:'bui-datetime-controls'});
      const day = root.createEl('input',{type:'date',attr:{'aria-label':key + ' · 日期',max:'9999-12-31'}});
      const time = root.createEl('input',{type:'time',attr:{'aria-label':key + ' · 时间（可选）'}});
      state = {path,key,root,day,time,saving:false};
      if (view && entry) {
        const bound = state;
        this.cells.set(inner, bound);
        const stop = (event: Event) => event.stopPropagation();
        root.onpointerdown = stop; root.onmousedown = stop; root.onclick = stop;
        const save = async () => {
          if (!editable() || this.cells.get(inner) !== bound || bound.saving || !root.isConnected ||
              !view.rows?.some(row => row.entry?.file === entry.file && row.cells?.some(c => c.prop === 'note.' + key && c.el?.contains(root)))) return;
          bound.saving = true; day.disabled = time.disabled = true;
          try {await view.updateProperty!(entry.file,key,calendarValue(day.value,time.value));}
          catch (error) {
            const current = calendarParts(entry.getRawProperty?.(key));
            if (current) {day.value = current.day; time.value = current.time;}
            new Notice(error instanceof Error ? error.message : '操作时间未能保存');
          } finally {bound.saving = false; day.disabled = !editable(); time.disabled = day.disabled || !day.value;}
        };
        day.onchange = time.onchange = () => {void save();};
      }
    }
    if (!state.saving) {
      if (state.day.value !== value.day) state.day.value = value.day;
      state.time.step = value.time.length > 5 ? '1' : '60';
      if (state.time.value !== value.time) state.time.value = value.time;
      state.day.disabled = !editable(); state.time.disabled = !editable() || !value.day;
    }
  }
  remove(inner: HTMLElement) {this.cells.get(inner)?.root.remove(); this.cells.delete(inner);}
  prune() {for (const [inner,state] of this.cells) if (!inner.isConnected || state.root.parentElement !== inner) this.remove(inner);}
  clear() {for (const inner of this.cells.keys()) this.remove(inner);}
}
