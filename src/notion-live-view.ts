import {BasesView,type EventRef,type Events,type Plugin,type QueryController} from 'obsidian';
import type {LayoutKind} from './notion-import-layout';

// Obsidian can keep a BasesView (including embedded views) alive when its
// plugin is disabled and re-enabled. Let the query host survive, but never
// let an old renderer keep its buttons, observers or write service alive.
const resumeEvent='nebula-focus:resume-layouts-v1';
type Renderer={onload():void;onunload():void;onDataUpdated():void};
type Render=(view:BasesView,host:HTMLElement,kind:LayoutKind)=>Renderer;
type Family={render?:Render;active:Set<LiveView>};

class LiveView extends BasesView {
  type:string;
  private renderer?:Renderer;
  private waiting?:EventRef;
  private loaded=false;
  constructor(controller:QueryController,private host:HTMLElement,private kind:LayoutKind,private family:Family) {
    super(controller);
    this.type='nebula-'+kind;
    host.setText('正在加载视图…');
  }
  onload() {
    this.loaded=true;
    this.mount(this.family);
  }
  private mount(family:Family) {
    if (!this.loaded || this.renderer || !family.render) return;
    this.unlisten();
    this.family=family;
    family.active.add(this);
    this.renderer=family.render(this,this.host,this.kind);
    this.renderer.onload();
  }
  onDataUpdated() {this.renderer?.onDataUpdated();}
  private unlisten() {
    if (this.waiting) this.app.workspace.offref(this.waiting);
    this.waiting=undefined;
  }
  private detach() {
    const renderer=this.renderer;
    this.renderer=undefined;
    this.family.active.delete(this);
    renderer?.onunload();
  }
  suspend() {
    this.detach();
    if (!this.loaded) return;
    this.host.setText('重新启用插件后可查看此视图。');
    const workspace:Events=this.app.workspace;
    this.waiting=workspace.on(resumeEvent,(next)=>{
      if (!next || typeof next!=='object' || !('render' in next) || typeof next.render!=='function' ||
          !('active' in next) || !(next.active instanceof Set)) return;
      this.mount(next as Family);
      if (this.data && this.config) this.onDataUpdated();
    });
  }
  onunload() {
    this.loaded=false;
    this.unlisten();
    this.detach();
  }
}

export function liveViews(plugin:Plugin,render:Render) {
  const family:Family={render,active:new Set()};
  plugin.register(()=>{
    family.render=undefined;
    for (const view of [...family.active]) view.suspend();
  });
  plugin.app.workspace.trigger(resumeEvent,family);
  return (controller:QueryController,host:HTMLElement,kind:LayoutKind)=>new LiveView(controller,host,kind,family);
}
