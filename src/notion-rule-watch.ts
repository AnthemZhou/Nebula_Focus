import type {App, TFile} from 'obsidian';
import type {RuleSources} from './notion-rule-model';
import {RULES_FILE, sourceFolder} from './notion-rule-workspace';
import {relatedRuleSources, RuleTimer} from './notion-rule-clock';

// A reverse relation can gain a new member that was never in the current
// query. Track the related collections, not just the currently visible notes.
export class RuleWatch {
  private off:(()=>void)[]=[];
  private refresh?:number;
  private timer=new RuleTimer();
  private files=new Set<string>();
  private folders=new Set<string>();
  constructor(private app:App, private win:Window, private invalidate:()=>void) {}
  start(owners:TFile[]) {
    this.reset();
    this.files=new Set(owners.map(f=>f.path));
    this.folders.clear();
    if (!owners.length) {this.close();return;}
    if (this.off.length) return;
    const {metadataCache:cache,vault}=this.app;
    const changed=(path:string)=>{
      if (this.files.has(path) || ((path.endsWith('.md') || path.endsWith('/'+RULES_FILE)) &&
        [...this.folders].some(folder=>path.startsWith(folder)))) this.schedule();
    };
    if (cache.on) {
      const meta=cache.on('changed',file=>changed(file.path));
      this.off.push(()=>cache.offref(meta));
    }
    if (vault.on) {
      const events=[
        vault.on('modify',f=>{if (f.name===RULES_FILE) changed(f.path);}),
        vault.on('create',f=>{if (f.name===RULES_FILE) changed(f.path);}),
        vault.on('delete',f=>changed(f.path)),
        vault.on('rename',(f,before)=>{changed(before);changed(f.path);}),
      ];
      this.off.push(()=>{for (const event of events) vault.offref(event);});
    }
  }
  include(owner:TFile,sources:RuleSources,ids:Set<string>) {
    const root=owner.path.slice(0,-RULES_FILE.length);
    const related=relatedRuleSources(sources,ids);
    for (const id of related) {
      if (!Object.hasOwn(sources,id)) continue;
      const folder=sourceFolder(owner,sources,id);
      this.folders.add(folder && sources[id].folder!==undefined ? folder+'/' : root);
      if (Object.values(sources[id].properties).some(spec=>spec.nf_receipt)) this.folders.add(root);
    }
    this.timer.include(this.win,sources,related,()=>this.schedule());
  }
  private schedule() {
    if (this.refresh!==undefined) return;
    this.refresh=this.win.setTimeout(()=>{
      this.refresh=undefined;
      this.invalidate();
    },120);
  }
  private reset() {
    this.timer.reset();
    this.win.clearTimeout(this.refresh);
    this.refresh=undefined;
  }
  close() {
    this.reset();
    for (const fn of this.off) fn();
    this.off=[];
  }
}
