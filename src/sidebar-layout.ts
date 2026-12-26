type Regions = {
  root: HTMLElement;
  tools: HTMLElement;
  shortcuts: HTMLElement;
  path: HTMLElement;
  groups: HTMLElement;
  list: HTMLElement;
  footer?: HTMLElement;
};

/** React to the usable leaf height, not the device's orientation. A secondary
 * desktop split can be just as short as a landscape drawer. Move the real
 * controls, keeping their pointer handlers, keyboard focus and toggle state. */
export function fitSidebar({root,tools,shortcuts,path,groups,list,footer}: Regions) {
  const Observer = root.ownerDocument.defaultView?.ResizeObserver;
  const toolsEnd = tools.querySelector<HTMLElement>('.bui-pages-header-actions');
  const more = path.querySelector<HTMLButtonElement>('.bui-pages-options');
  if (!Observer || !more || !toolsEnd) return;
  let last = 'full', stopped = false;
  const observer = new Observer(entries => {
    const height = entries[0]?.contentRect?.height;
    if (stopped || !height) return;
    const movePath = height < (footer ? 260 : 165);
    const moveGroups = height < (footer ? 340 : 250);
    const compact = footer ? height < 430 : moveGroups;
    const mode = movePath ? 'minimal' : moveGroups ? 'scroll' : compact ? 'shelf' : 'full';
    if (last === mode) return;
    last = mode;
    const active = root.ownerDocument.activeElement as HTMLElement | null;
    const focus = active && (active===more || [shortcuts,path,groups].some(region => region.contains(active)));
    const marker = list.querySelector<HTMLElement>('.bui-pages-tree');
    const offset = marker && list.scrollTop>6 ? marker.getBoundingClientRect().top - list.getBoundingClientRect().top : undefined;
    root.classList.toggle('is-short-sidebar',compact);
    root.classList.toggle('is-tiny-sidebar',movePath);
    // A short drawer can keep its settings, shortcuts and create button on
    // one line. On the smallest panes bring the overflow menu into the header.
    if (movePath) toolsEnd.append(more);
    else if (!path.contains(more)) path.append(more);
    if (footer && compact) footer.insertBefore(shortcuts,footer.lastElementChild);
    else if (!compact) tools.after(shortcuts);
    if (moveGroups) {
      const head = footer ? [groups] : [shortcuts,groups];
      list.before(path);
      list.prepend(...head);
    } else {
      list.before(path,groups);
    }
    if (marker && offset!==undefined)
      list.scrollTop += marker.getBoundingClientRect().top - list.getBoundingClientRect().top - offset;
    if (active && focus && active.isConnected) {
      const next = movePath && (groups.contains(active) || path.contains(active)) ? more : active;
      if (next && next!==root.ownerDocument.activeElement) next.focus({preventScroll:true});
    }
  });
  observer.observe(root);
  return () => {
    stopped = true;
    observer.disconnect();
    root.classList.remove('is-short-sidebar');
    root.classList.remove('is-tiny-sidebar');
  };
}
