# 页面侧栏 / Page sidebar

侧栏顶部可切换仓库、查看最近更新或搜索页面。桌面端的帮助和设置仍在最左竖条底端。桌面「新建页面」在顶部「提醒事项」上方；手机改为底部左侧圆形设置、右侧紫色新建胶囊，启动时保持侧栏收起。颜色与导航规则见[工作区外观](workspace-layout.md)。

Use the sidebar header to switch vaults, show recent updates or search. On desktop, Help and Settings remain at the bottom of the left rail. Desktop keeps New page above Reminders at the top. Mobile places a circular Settings control to the left of a purple New page capsule in the footer, and keeps the drawer collapsed at startup. See [workspace appearance](workspace-layout.md) for colors and navigation.

## 中文

页面侧栏是 Nebula Focus 的内置功能。在「设置 → Nebula Focus → 更多设置 → 页面侧栏」可打开侧栏、调整排序方式和附件显示；桌面另提供默认关闭的「启动时打开页面侧栏」。手机不显示此启动选项，启动时保持抽屉收起，需要时仍可打开页面树。也可在命令面板运行「Nebula Focus: 打开页面侧栏」，或点击左侧功能区的侧栏图标。侧栏作为独立的「页面」标签显示，原生文件列表仍可使用。

### 常用操作（1.12.0）

| 你想做什么 | 怎么操作 |
| --- | --- |
| 接着昨天的工作 | 点放大镜旁的时钟，再选「按日期」。展开昨天或近七天。这里按文件的实际修改时间分组，置顶不会让同一篇笔记重复出现。要保留层级，选「按目录」 |
| 把注意力放在一个项目 | 右键文件夹，手机点行尾「…」，选「只看此目录」。用「返回上级目录」或「返回全部目录」退出。这里的选择不会移动文件 |
| 找一篇同名笔记 | 输入路径片段和标题或别名。点结果旁的定位按钮或按 Alt + Enter 展开所在目录。点结果或按 Enter 打开笔记。对支持此操作的结果按 ⌘ / Ctrl + Enter 请求在新标签中打开 |
| 查正文里的某句话 | 输入关键词，必要时点「查找正文」。查看命中行和上下文，再点结果。长列表可随时停止。只需在当前项目内找时，从目录菜单选「在此处搜索」 |
| 把页面排到第七位 | 在手动排序下打开行菜单，选「指定位置…」。长列表里输入 `#7`，点目标位置。三个以上同级项可用，置顶区有独立顺序。调整后可点提示中的撤销 |
| 一打开就看指定的看板 | 在 `.base` 的菜单选择「选择数据库视图」。点视图名直接打开，点星标记住本机侧栏默认视图，再点可取消。不会修改其他人的视图顺序 |
| 不切页面就添加记录 | 在数据库行选「新建条目」，核对目的地后填写。若当前页就是数据库，也可运行命令「在当前数据库新建条目」。记录行可选择「打开所属数据库」回到上层 |

手机点「…」会从下方弹出操作菜单。小屏幕上，部分工具会收到菜单里。更改显示顺序、隐藏入口和设置星标都不会重命名原笔记。要修改数据库配置，另选「添加数据库视图」，详见[本地视图](local-notion-views.md)。

### 浏览与整理

- 点 **数据库** 浏览侧栏中可见的数据库。点旁边的定位图标可回到当前打开的页面，点 **全部收起** 折叠展开的分支。右边的 **…** 可切换排序、新建项目或打开原生文件列表。
- 各分组标题可单独展开和收起。目录很长时，只为视口附近的记录创建按钮。方向键、Home、End 仍可遍历整个目录。
- 手机的长标题自动换行。点行末 **…** 可置顶、返回上级或在选定目录中查找，无需长按。

- `Project.md` 与 `Project/` 显示为一个 Project 入口。也识别文件夹内的同名笔记，例如 `Project/Project.md`。如果两种笔记同时存在，保留另一篇笔记的入口。
- 页面树和置顶列表使用文档图标表示笔记，使用表格图标表示 `.base` 数据库和带记录索引的导入数据库首页。普通文件夹显示文件夹图标。行首箭头用来展开子项。
- 侧栏按「置顶」「项目」「数据库」「页面」分组。根目录中的文件夹及文件夹笔记归入「项目」，独立的根页面归入「页面」；项目内部仍沿用原来的父子关系，不复制或改动文件。
- 点击侧栏页面、置顶项或页面搜索结果，默认在主内容区打开；即使焦点位于右侧标签，也不替换右侧记录。桌面主区顶部只显示当前页面标题，不再排列多个标签；主区已有同一页面时复用，否则使用未固定的当前主标签。已有固定或恢复的原生标签保留在底层，不强制关闭；切回原生外观后恢复显示。桌面侧栏中键及原有「在新标签页打开」也遵循单一主页面规则，另提供明确的「在右侧新标签页打开」。点击箭头展开子页面，没有正文的文件夹点击名称时展开。手机普通点击复用当前或已有页面，固定标签仍保留，也可明确选择新标签打开。
- 桌面与手机顶部右侧都使用放大镜打开独立搜索，包含「直接搜索」「标签」「书签」「文件列表」四种模式，不替换页面侧栏。查找包含收起的子页面，原页面树的展开与排序保持不变。桌面分类固定在面板底部，顶部无框输入，点击外部或按 Esc 关闭。iPhone 使用全屏搜索页：分类在顶部，结果区可滚动，底部胶囊输入框贴近软键盘，旁边为关闭按钮；查询非空时可用输入框内的清除按钮。关闭保留查询且不跳转页面。
- 悬停行时点击图钉即可置顶或取消置顶；完整操作保留在右键菜单中。项目与页面共用独立的「置顶」区域，位于「项目」上方，有置顶内容时出现。原有收藏无需重新设置。置顶列表可独立排序：桌面拖动、Alt + ↑ / ↓，或在右键菜单中选择「上移 / 下移」；取消置顶只移除快捷入口。普通点击置顶行在主区打开，拖动结束不同时打开页面。
- 在根目录点「新建页面」得到空白笔记。桌面入口在上方，手机入口在底部。若只看某个目录，按钮会改成「新建子页面」。在可写数据库中，它会改成「新建条目」。动手前先看按钮上的动词。
- 提醒事项入口可以改名：右键入口选择「重命名」，或点击提醒事项页面标题原位编辑；也可在插件设置中的「提醒事项 → 页面名称」输入后保存。名称只改变该功能页及入口的显示，不创建或重命名 Markdown 文件。
- 默认使用手动排序。根级项目与独立页面分别在各自分组内排序，项目内部的文件夹和笔记仍共用同级顺序。桌面可直接拖动，也可使用 Alt + ↑ / ↓ 或行菜单的「上移 / 下移」。顺序、置顶、展开状态会在重载后保留。
- 点击放大镜左侧的时钟切换「活动视图」。开启时按最近更新时间排序，列表右侧显示时间或日期。侧栏较窄时会为标题让出空间。再点一次恢复之前的排序。
- 右键点击侧栏顶部或空白处可选择「按名称排序」或「按最近更新排序」。最近更新按修改时间从新到旧排列，同级文件夹与项目取自身页面和可见子项中的最新时间。置顶区保留单独的顺序。菜单也可以显示附件或打开原生文件列表。切回手动排序会恢复之前保存的顺序。

同一页面在置顶区和页面树中只高亮成功打开的那个入口，不同时选中两处。内容切换到提醒事项或空白页等非文件视图时，不沿用上一个笔记的高亮；仅将焦点移入侧栏不会清除当前文件的选中状态。

侧栏打开与内容内部跳转分工不同：正文内部链接、提醒来源及数据库页面图标仍默认在右侧打开；Command（macOS）或 Ctrl（Windows/Linux）＋点击改为主内容区。表格标题文字仍用于原位编辑。详见[工作区导航规则](workspace-layout.md#页面图标与右侧标签)。

键盘 ↑ / ↓ 移动焦点，→ 展开，← 收起或返回父级，Enter 打开，Shift + F10 打开行菜单。手机保留普通触摸滚动，长按条目可打开操作菜单，行内保留置顶按钮。成功打开页面或刚创建的页面后，左侧抽屉自动收起；展开目录或打开失败不会收起，桌面侧栏保持打开。这轮手机抽屉与触摸布局变更的真机验证以 [iPhone 测试记录](mobile-testing.md)为准。

### 统一查找面板

当前分类有胶囊底色。直接搜索用所在目录区分同名结果，嵌套标签和书签分组保留层级。

直接搜索的标题和正文结果、标签下的页面按每批 60 条显示。滚动到底部附近会继续加载，也可以用键盘选择「显示更多」。输入关键词会搜索所有可用页面，包括尚未滚动到的结果。

桌面面板最大为 820 × 560px，会随窗口收窄；输入与结果默认 14px，使用当前主题颜色。结果区域单独滚动，底部分类保持可见。手机使用至少 17px 字号，尊重用户设置的更大字号，并避让软键盘与安全区域。

- 「直接搜索」先列出最近打开的笔记和数据库。输入标题或别名可查找页面，也可用「目录名 关键词」缩小范围。结果展示所在目录，便于分辨重名页面。
- 正文查找跳过开头的 YAML。候选笔记多于 120 篇时，点「查找正文」开始。可查看进度、中途停止和重新查找。
- 「标签」读取笔记正文与属性中的本地标签，从标签查找相关页面。
- 「书签」只读 Obsidian 保存的书签配置，保留分组关系，不创建另一套书签或改写原配置。
- 「文件列表」在面板内展开目录并浏览文件，不打开另一套原生侧栏。

独立搜索包含仅从侧栏隐藏的笔记，继续排除系统目录、回收站及生成视图目录。搜索与筛选在本地执行；它不是原生高级搜索引擎的完整替代，书签中的复杂已保存查询不承诺原生查询语法兼容。点击结果才打开对应内容，切换模式本身不会跳转工作页面。

### 字体与长标题

桌面端，行首图标区分页面、文件夹和数据库。长标题在右侧渐隐，悬停约 300 毫秒后横向滚动，移开鼠标后复位。手机自动换行。触屏与「减少动态效果」模式下不会自动滚动。只在悬停行内操作时显示包含完整标题的提示。

切换到原生外观时，仓库切换返回原生底部位置，页面侧栏原位替换为真正的原生文件列表。手机底部设置复用原生按钮及其事件，切回原生或关闭自定义侧栏视图时移回原位置。重新启用优化外观后，恢复原有搜索、滚动位置、置顶和展开状态。

### 桌面外部归档

桌面行菜单提供「归档到外部…」。侧栏底部不再单列归档按钮；从顶部／空白处右键菜单的「外部归档…」或命令面板「Nebula Focus: 管理外部归档」打开管理界面，浏览及恢复已归档内容。手机不显示归档入口。归档会复制并校验文件，再将源文件移入库内回收站，与只改变显示的「隐藏页面路径」不同。范围、保存位置与恢复方式见[外部归档](external-archives.md)。

### 保存与范围

合并显示、置顶、搜索和排序不修改笔记正文、文件名或目录结构。侧栏设置使用 `data.json` 中的 `pageSidebar`，与标签设置共用写入队列；置顶继续使用既有 `favorites` 数组保存顺序，没有创建另一份收藏数据。

在「设置 → Nebula Focus → 更多设置 → 页面侧栏 → 隐藏页面路径」中，每行填写一个库内相对路径，例如 `Guide.md` 或 `Archive`，再点击「保存」。文件路径隐藏该文件；文件夹路径隐藏该文件夹及其子项。隐藏项不出现在侧栏页面树和置顶项中；桌面与手机独立页面搜索仍可查找，不会因此重新显示侧栏条目。删除对应行并保存即可恢复侧栏显示，已有收藏和排序设置会保留。

路径按完整名称匹配，不使用通配符；`Archive` 不会隐藏 `Archive notes`，也不会自动隐藏同名的 `Archive.md`。需要隐藏同名笔记与文件夹时分别填写。侧栏会自动隐藏用于存放生成视图的 `Nebula Views` 目录。隐藏仅影响页面侧栏，不移动、删除或修改文件；原生文件列表、页面嵌入和既有链接仍可访问它们。自定义列表存于 `pageSidebar.hiddenPaths`，文件重命名时会同步更新相应路径。

点击「新建页面」立即创建空白的 `未命名.md` 并在主页面打开，不弹出命名窗口；已有同名文件时自动使用 `未命名 1.md` 等名称，保留原有文件。名称直接在页面顶部的原生标题处修改，正文不会写入重复标题或界面标记。桌面尝试聚焦可见的原生标题；手机打开后自动收起侧栏，不强制唤起键盘。行内 ＋／「新建子页面」采用相同流程，在尚无同名文件夹的笔记下创建子页时，先创建该文件夹，原笔记保持原位置。

拖动只调整同级显示顺序，不改变父子关系。需要跨文件夹移动、重命名或删除时，使用原生文件列表。侧栏操作不属于数据库撤销历史。

## English

The page sidebar is built into Nebula Focus. Settings → Nebula Focus → 更多设置 (More settings) → Page sidebar provides opening, sort mode and attachment controls. Desktop also offers opt-in automatic sidebar opening, disabled by default. Mobile omits that switch and keeps the drawer collapsed at startup; the page tree remains available on request. You can also run `Nebula Focus: 打开页面侧栏` (Open page sidebar) from the command palette, or use the sidebar ribbon icon. The Pages tab is independent of the native file explorer.

### Common tasks in 1.12.0

| Goal | Steps |
| --- | --- |
| Resume yesterday's work | Toggle the clock next to Search, then select **按日期**. Groups use the file's own modification time and omit duplicate pins. Choose **按目录** for the folder hierarchy. |
| Focus on one project | Right-click a folder or tap **…** on mobile. Choose **只看此目录**. Return to its parent or the entire tree without moving any files. |
| Distinguish matching titles | Search by name, alias and path. Use the locate control or Alt + Enter to reveal a result in the tree. Enter opens it. On supported results ⌘ / Ctrl + Enter requests a new tab. |
| Find a passage | Enter a phrase and start body search if prompted. Review the line number and excerpt, then open a result. You can stop a long scan or start a scoped search from the folder menu. |
| Place a page at number seven | In manual order, choose **指定位置…** in a list of at least three siblings. In long lists enter `#7` and choose the target position. Pins have their own order. Use the notice to undo the move. |
| Open a specific board by default | Choose **选择数据库视图** on a `.base` file. Open a view by name or tap its star to remember it locally. Tap again to clear the preference. Other users keep their own view order. |
| Add a record from the sidebar | Choose **新建条目** on a database row and check the destination. If the database is open, run **在当前数据库新建条目**. On an immediate child record, **打开所属数据库** returns to the database. |

On mobile, **…** opens an action sheet. Narrow screens move some tools into this menu. Changing sidebar order, visibility or a view preference leaves note names intact. To edit the database configuration, choose **添加数据库视图**. See [local views](local-notion-views.md#english-quick-start).

### Browsing and organization

- Select Databases to browse visible databases, use the target icon to locate the active note, or collapse expanded folders. The **…** menu contains sorting, creation and native file explorer actions.
- Each section can be collapsed independently. Long directories create controls for nearby rows on demand. Arrow keys, Home and End still traverse the complete outline.
- Long titles wrap on phones. The **…** button on a row offers pinning, parent navigation and search within that branch.

- `Project.md` and `Project/` share one Project entry. Internal folder notes such as `Project/Project.md` are also recognized. If both notes exist, the second note remains accessible.
- In the tree and pinned list, a document icon marks a note and a table icon marks a `.base` database or an imported database home with a record index. Folders have a folder icon. Use the arrow next to an entry to expand its children.
- The sidebar groups entries under **置顶** (Pinned), **项目** (Projects), **数据库** (Databases) and **页面** (Pages). Root folders and folder notes appear under Projects; standalone root pages appear under Pages. Children retain their existing hierarchy, without copying or modifying files.
- Sidebar pages, pins and page-search results open in the main content region, without replacing right-hand records even when a right-hand tab has focus. Desktop shows only the current page title at the top of the main region instead of a row of tabs. An existing main-region page is reused; otherwise the current unpinned main tab is used. Existing pinned and restored native tabs remain underneath rather than being forcibly closed, and return to view in native appearance. Desktop middle-click and the existing Open in new tab action also follow the single-main-page rule; an explicit Open in new right-hand tab action remains available. Arrows expand children; folder-only entries expand on title clicks. Mobile normal clicks reuse the current or an existing page while preserving pinned tabs; an explicit new-tab action is also available.
- Desktop and mobile use a top-right magnifier for Direct Search, Tags, Bookmarks and Files modes, without replacing the page sidebar. Search includes collapsed descendants without changing tree expansion or ordering. Desktop keeps a borderless top input and bottom categories; outside click or Escape closes it. iPhone uses a full-screen search page with top categories, scrolling results and a bottom capsule input beside a close button, above the software keyboard. A clear button appears inside a nonempty input. Closing preserves the query without navigating away.
- Use the row pin action to pin or unpin a page or project; full actions remain in its context menu. Pinned entries share a dedicated section above Projects, shown when it has entries. Existing favorites need no setup. Reorder pins independently with desktop dragging, Alt + ↑ / ↓, or Move up / Move down in the context menu. Unpinning only removes the shortcut. Clicking a pinned row opens its page in the main region; finishing a drag does not also open it.
- Choose New page at the root to create a blank note. The control sits near the top on desktop and in the footer on phones. When focused on a folder, it creates a child page. In a writable database it offers New entry. Check the label before tapping.
- Reminders can be renamed: right-click its entry and choose Rename, edit the heading directly on the Reminders page, or save a Page name in the Reminders settings group. This changes the feature page and sidebar label without creating or renaming a Markdown file.
- Manual sorting is the default. Root projects and standalone pages reorder within their own groups; folders and notes inside a project still share one sibling order. On desktop, drag rows, use Alt + ↑ / ↓, or use the row menu to move items. Ordering, pins and expanded state survive reloads.
- Use the clock beside Search to toggle Activity view. It sorts by last update and displays times or dates when space permits. Click again to return to the previous sort order.
- Right-click the sidebar header or blank space to sort by name or most recently updated. Recent updates appear first within each section and level. Projects and folders use the newest timestamp among their own page and visible descendants. Pins keep their own order. The same menu can show attachments or open the native file explorer. Switching back to manual sorting restores the saved order.

A page shown in both Pinned and the tree highlights only the entry used to open it successfully. Switching content to Reminders or another non-file view clears stale note selection; simply focusing the sidebar preserves selection of the current file.

Sidebar navigation and links inside content have different roles: actual internal note links, reminder sources and database page icons still open on the right by default. Command-click on macOS or Ctrl-click on Windows/Linux opens them in the main content region. Table title text remains an inline editing target. See [workspace navigation](workspace-layout.md#page-icons-and-right-hand-tabs).

Use ↑ / ↓ for focus, → to expand, ← to collapse or focus the parent, Enter to open, and Shift + F10 for the row menu. Mobile retains normal touch scrolling; long-press a row for its context menu, with a visible pin action on the row. Successful navigation to an existing or newly created page closes the left drawer. Expanding a folder or a failed navigation leaves it open; desktop sidebars stay open. Consult the [iPhone test record](mobile-testing.md) for physical-device validation of these drawer and touch-layout changes.

### Unified search panel

A rounded highlight marks the selected category. Directory trails distinguish results with the same title. Tags and bookmarks retain their hierarchy.

Direct Search shows title and body matches in separate groups. Each group and the pages under a tag load in batches of 60. Scroll near the bottom or choose Show more with the keyboard to load the next batch. Typing a query searches all eligible pages, including results you have yet to scroll to.

The desktop panel is up to 820 × 560px and shrinks with the window. Input and results default to 14px and follow the current theme. Results scroll independently while the bottom modes stay visible. Mobile uses at least 17px, respects larger user text settings, and fits around the software keyboard and safe areas.

- Direct Search shows recent notes and databases. Match a title or alias, or narrow results with a parent name and keyword. Breadcrumbs distinguish notes with the same name.
- Body search skips YAML frontmatter. When more than 120 candidate notes remain, start the search explicitly. You can track its progress, stop it or retry.
- Tags reads local tags from note content and properties to find related pages.
- Bookmarks reads Obsidian's saved bookmark configuration and retains groups without creating a separate bookmark collection or changing the configuration.
- Files expands folders and browses files inside the panel instead of opening another native sidebar.

The separate search includes notes hidden only from the sidebar while excluding system, trash and generated-view directories. Searching and filtering run locally. This is not a complete replacement for the native advanced search engine: complex saved queries in bookmarks are not guaranteed to support native query syntax. Only choosing a result opens its content; switching modes does not navigate the workspace.

### Typography and long titles

Document, folder and table icons identify entries. On desktop, long titles fade at the right edge and scroll after about 300 ms of hover. Moving the pointer away restores the original position. Phones wrap titles. Touch input and reduced motion disable automatic title scrolling. Row actions show a tooltip with the full title on hover.

Native appearance returns the vault picker to its original bottom position and replaces the Pages sidebar with a real native file explorer in the same location. The mobile footer reuses the actual native Settings control and its handler; closing the custom sidebar view or switching to native appearance restores that element to its original location. Re-enabling enhanced appearance restores search, scroll position, pins and expanded state.

### Desktop external archives

Desktop row menus provide **归档到外部…** (Archive externally). There is no separate Archive footer button. Open the manager from **外部归档…** in the header/blank-space context menu or the **Nebula Focus: 管理外部归档** (Manage external archives) command to browse and restore archived content. Archive entries are absent on mobile. Archiving copies and verifies files before moving sources to the vault's local trash; unlike Hidden page paths, it changes which files remain in the active vault. See [external archives](external-archives.md) for scope, storage and restoration.

### Storage and scope

Merging, pins, search and ordering never change existing note contents, filenames or folder structure. Preferences are stored under `pageSidebar` in plugin `data.json`, using the same serialized write queue as tag preferences. Pins keep their order in the existing `favorites` array rather than creating a second set of favorite data.

Settings → Nebula Focus → 更多设置 (More settings) → Page sidebar → 隐藏页面路径 (Hidden page paths) controls which entries appear. Enter one vault-relative path per line, such as `Guide.md` or `Archive`, then choose Save. A file path hides that file; a folder path hides its subtree. Hidden items are absent from the sidebar tree and pins. The separate desktop/mobile page finder can still find these notes without restoring their sidebar entries. Remove a line and save to show it in the sidebar again; existing favorite and ordering preferences are retained.

Paths match complete names, without wildcards: `Archive` does not hide `Archive notes` or the separate `Archive.md` note. List both paths when hiding a same-name note and folder. The sidebar automatically hides the generated `Nebula Views` directory. Hiding affects only the page sidebar; it never moves, deletes or modifies files. The native file explorer, page embeds and existing links retain access. Custom paths are stored in `pageSidebar.hiddenPaths` and follow file/folder renames.

New page immediately creates an empty `未命名.md` and opens it in the main region, without a naming dialog. Existing names are preserved by choosing `未命名 1.md` and subsequent available names. Rename through the native title at the top of the page; no duplicate heading or UI markup is written into the body. Desktop attempts to focus a visible native title; mobile closes the drawer without forcing the keyboard open. Child-page actions use the same flow, creating a matching folder if needed while keeping the parent note in place.

Dragging only reorders siblings. Use the native file explorer for moving between folders, renaming or deleting. Sidebar actions are outside the database undo history.
