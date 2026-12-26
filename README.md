# Nebula Focus

![Obsidian 1.14.5+](https://img.shields.io/badge/Obsidian-1.14.5%2B-7956ba?logo=obsidian&logoColor=white)
[![Version 1.12.0](https://img.shields.io/badge/version-1.12.0-1676a9)](https://github.com/AnthemZhou/Nebula_Focus/releases/tag/1.12.0)
![Category Workspace](https://img.shields.io/badge/category-Workspace-555555)
![Platform macOS and iPhone](https://img.shields.io/badge/platform-macOS%20%7C%20iPhone-555555)
[![License GPL-3.0-only](https://img.shields.io/badge/license-GPL--3.0--only-699622)](LICENSE)

**Obsidian 的通用工作区** · 用 Markdown 写笔记，用 Bases 管理数据，按需接入 AI。

**A flexible workspace for Obsidian** · Write in Markdown, organize records with Bases and connect an AI assistant when you need one.

[中文](#中文) · [English](#english) · [下载 / Downloads](https://github.com/AnthemZhou/Nebula_Focus/releases) · [反馈 / Issues](https://github.com/AnthemZhou/Nebula_Focus/issues)

## 中文

用同一组笔记搭建不同视图。项目负责人可以按阶段查看工时，创作者可以按渠道查看发布效果，读者可以把资料和读书笔记连在一起。你决定字段、筛选条件和计算规则。

- **浏览与编辑**　用[页面侧栏](docs/page-sidebar.md)、搜索和提醒找到正在跟进的工作。用表格、看板或画廊查看同一批笔记。
- **数据库与公式**　用[本地公式与汇总](docs/local-notion-views.md)计算关联记录，在画廊、看板、列表、动态和折线图中查看结果。支持[视图统计](docs/view-statistics.md)与[结构化 Notion 导入](docs/notion-backup.md)。
- **可选的 AI 记录**　手机可发送文字和截图，电脑可用外部 AI 与 [Obsidian CLI](docs/ai-recording.md)。两者都按数据库字段校验写入，并返回页面链接。

从现有库开始，或单独选用[项目跟踪](examples/vault/Projects)、[内容排期](examples/vault/Content)、[想法收集](examples/vault/Bases)和[收支管理](examples/vault/Finance)示例。[模板说明](examples/README.md)列出了各自所需的文件。安装插件不会导入示例。

> **1.12.0** 新增日历和时间线。按更新日期查找页面，在手机上从行尾菜单改期，再点开跨表汇总查看来源。[上手示例](docs/whats-new-1.12.md) · [更新说明](docs/RELEASE_NOTES.md)

**目录：** [功能](#功能) · [安装](#安装) · [使用](#使用) · [数据保存](#数据保存) · [兼容范围](#兼容范围) · [开发与反馈](#开发与反馈)

### 功能

- **清晰的页面侧栏。** 顶部左侧切换仓库，右侧放大镜搜索；同名文件夹与笔记合成一个入口，按「置顶、项目、Database、页面」组织。图标标明条目类型，子项逐层缩进。鼠标悬停时可置顶或新建子页，完整操作放在右键菜单；长标题右侧渐隐，停留约 300 毫秒后横向滚动，不再重复弹出全称。
- **同一个搜索入口。** 放大镜打开「直接搜索、标签、书签、文件列表」，包含仅在侧栏隐藏的笔记。桌面使用搜索面板；iPhone 使用全屏页面，顶部分类、底部输入框随软键盘避让。查询与数据未变时，来回切换分类复用结果和滚动位置，并保持键盘原来的打开或收起状态。
- **简单的工作区。** 桌面主区顶部只显示当前页面标题，底层已有原生标签保留，切回原生外观即可恢复显示。左侧栏点击始终进入主内容区；正文内部链接、提醒来源和表格标题／页面图标默认打开右侧标签区，按住 Command / Ctrl 点击改为主内容区。已有目标页面与右侧标签区会被复用，插件不继续增加分栏或创建上下分屏。手机使用普通标签页，打开侧栏结果后自动收起抽屉。
- **提醒事项首页。** 自动读取 Markdown 未完成任务与支持的截止日期，按逾期、今天、明天、后续日期和未设日期排列。可改页面名称、手动引用已有 `.base` 数据库；关闭启动选项后恢复上次工作页面。
- **直接新建页面。** 点击「新建页面」即创建唯一命名的空白 Markdown，在主区打开；无需命名弹窗，名称通过页面顶部的原生标题修改。子页面采用相同流程，正文不写入重复标题或 UI 标记。
- **紧凑的原生数据库。** 配置后的表格支持点击标题打开记录、彩色标签、内容行高、紧凑缩略图和关联记录。看板自动使用笔记第一张有效图片作为封面，过期日期保留颜色提示；新建、属性编辑与数据库撤销沿用源 Markdown 数据。
- **分栏中的自适应阅读。** 正文和数据库工具随分栏宽度换行，仅数据库网格保留列宽、横向滚动与边缘渐隐；滚到边缘后恢复完整边框。表格末列不再随分栏宽度拉伸。
- **一致的阅读外观。** 正文、表格和侧栏采用协调的字号与颜色，阅读和编辑模式统一文字行距基线。可选 **Codex 系统字体**或内置 **霞鹜文楷 / LXGW WenKai**，无需联网或安装系统字体；代码仍使用等宽字体。随时切回 Obsidian 原生外观。
- **桌面外部归档。** 从页面右键菜单将暂时不用的页面或项目归档到库外：先复制并校验，再将源文件移入库内回收站。管理器可以浏览与恢复；手机不显示归档入口。

打开笔记时可复用已有数据库，也可按当前笔记或同名目录创建[自动数据视图](docs/automatic-bases.md)。[记录详情](docs/record-layout.md)可展示所选字段和关联记录。视图布局与计算规则单独保存，笔记正文可直接阅读。

### 安装

需要 Obsidian 1.14.5 或更新版本；使用数据库视图时启用 **Bases / 数据库** 核心插件。

1. 从 [GitHub Releases](https://github.com/AnthemZhou/Nebula_Focus/releases) 下载 `nebula-focus-1.12.0.zip`。
2. 解压到库的 `.obsidian/plugins/nebula-focus/`，保留 `main.js`、`manifest.json`、`styles.css` 和同目录的 `LXGWWenKai-Regular.woff2`。
3. 在 Obsidian 第三方插件设置中启用 **Nebula Focus**。
4. 打开现有笔记或 Base，也可在独立测试库中体验[虚构示例](examples/README.md)。

更新时保留现有 `data.json`，用新版压缩包内的运行文件覆盖同名文件，再重载插件。使用早期 `native-reading-ui` 开发插件的库，应先停用旧插件；如需迁移候选顺序，在两个插件均停用时复制旧 `data.json`。

iPhone 使用 iCloud 库时，可在电脑更新同一库的插件目录，等待同步完成，再重新打开手机上的 Obsidian。若仍显示旧界面，彻底关闭并重开应用。GitHub Release、官方社区目录审核和客户端更新同步是不同阶段，安装附件以对应 Release 为准。

### 使用

| 操作 | 方法 |
| --- | --- |
| 打开页面侧栏 | 设置 → Nebula Focus → 更多设置 → 页面侧栏 → 打开侧栏；也可用命令面板或左侧图标 |
| 搜索与浏览 | 点击侧栏顶部右侧放大镜，切换直接搜索、标签、书签或文件列表 |
| 置顶项目或页面 | 点击行内图钉；置顶区域显示在项目上方，再点图钉取消置顶 |
| 整理页面 | 拖动调整同级顺序，或使用 Alt + ↑ / ↓；右键菜单保留新建子页、排序和归档等操作 |
| 打开主页面 | 点击左侧栏页面、置顶项或搜索结果 |
| 新建页面 | 点击侧栏「新建页面」创建空白 `未命名.md`；同名时递增编号，再在页面顶部原生标题处改名 |
| 查看相关记录 | 点击正文内部链接、提醒来源或数据表标题／页面图标，在右侧打开；Command / Ctrl 点击改为主区 |
| 编辑记录标题 | 先打开记录，再修改页面顶部的原生标题；表格标题与空白不进入原位编辑 |
| 打开或改名提醒事项 | 点击侧栏入口；点击页面标题、右键入口或在设置中改名。「添加数据库」引用已有 Base |
| 选择与管理标签 | 点击分类值选择，再点带勾选项取消；选项右侧「⋯」可改色、重命名或删除标签；列标题管理候选项、顺序与显示名称 |
| 新建条目 | 点击表格最后一行「新建条目」或看板中的「新建」 |
| 删除表格页面 | 行菜单「⋯ → 将页面移到回收站」移入库内 `.trash`，支持本次数据库会话的撤销／重做 |
| 查看图片 | 点击表格缩略图放大；看板封面使用 16:9 区域 |
| 更换字体 | 设置 → Nebula Focus → 字体 → 显示字体，选择跟随 Obsidian 或霞鹜文楷 |

标签选项菜单中的重命名与删除会更新该数据库查询中的同属性记录，包括当前视图筛选掉的记录；删除只移除该标签值。颜色保存在插件偏好中，按数据库与属性区分。记录修改沿用原生属性历史，多个记录对应多次撤销；颜色和候选项设置不属于记录撤销。

提醒事项默认在冷启动时打开，插件热重载不抢走当前页面。关闭「设置 → Nebula Focus → 提醒事项 → 启动时打开提醒事项」后，由 Obsidian 恢复上次页面。旧版模块化 Home 已退出入口，原 `home` 配置与生成的 Base 文件保留，不迁移或删除其中的记录。

设置默认显示字体和提醒事项等常用项，侧栏排序、隐藏页面、桌面工具按钮与外部归档收在「更多设置」；手机隐藏桌面专用项。桌面新建入口位于提醒事项上方，手机位于侧栏底部右侧，设置在其左；手机启动和成功打开页面后保持侧栏收起。

侧栏只显示 Markdown 页面及其目录，独立 `.base` 配置仍可从搜索面板文件列表、已有嵌入和选择器访问。右键顶部或空白处可调整侧栏选项。左侧竖条按钮可在设置中选择显示项，帮助和设置位于底部。详见[页面侧栏](docs/page-sidebar.md)与[工作区导航](docs/workspace-layout.md)。

| 快捷键 | macOS | Windows / Linux |
| --- | --- | --- |
| 切换优化与原生外观 | ⌘⌥U | Ctrl+Alt+U |
| 撤销数据库操作 | ⌘Z | Ctrl+Z |
| 重做数据库操作 | ⌘⇧Z | Ctrl+Shift+Z |

单独按住 Command / Ctrl 约 0.6 秒，可查看桌面快捷键速查；松开收起。原生外观会恢复字体、间距、颜色、左侧工具和真正的文件列表，暂停自动生成 Base；重新启用后保留置顶、排序和展开状态。

数据库历史涵盖数据库中新建条目、通过原生属性事务提交的标签／普通看板状态等修改，以及表格行菜单移入回收站的删除；编辑文字优先使用文字撤销。手机隐藏额外撤销按钮，保留历史和命令入口。同一外部 Base 的同名、同类型手机视图可共享会话历史；关闭最后一个所属页面、停用插件或重启后清空，不跨重启保存。候选项设置、列配置、页面顶部原生改名及其标题属性同步、其他入口的文件删除、侧栏新建页面及跨文件夹移动不属于该数据库历史。详见[撤销覆盖范围](docs/undo-coverage.md)。

### 数据保存

浏览和外观调整不会向 Markdown 正文或文件末尾写入 UI 代码。用户主动编辑内容时，才通过相应操作更新源文件。

| 数据或操作 | 保存位置 |
| --- | --- |
| 配色、字号、间距、封面、布局测量 | CSS 与内存中的呈现层 |
| 在页面顶部主动改名 | Obsidian 重命名文件；从已映射表格打开时，可同步该记录已有的标题属性，见下文 |
| 主动修改标签或看板状态 | 源笔记 YAML 属性 |
| 列名称、列宽、排序、筛选、分组 | 原生 `.base` 配置 |
| 候选项、置顶、侧栏顺序、字体与外观偏好 | 插件 `data.json` |
| 提醒事项名称、启动与数据库引用 | `data.json` 的 `reminders`；不复制任务或数据库记录 |
| 自动数据视图 | `Nebula Views/<原笔记路径>.base`，或复用原 Base |
| 记录详情布局 | `nebula-record-layouts.json`；数据与关联仍在 Markdown 中 |
| 历史 Home 配置 | 原 `home` 设置和 `Nebula Views/Home/` 文件保留，1.3.0 不再提供旧首页入口 |
| 外部归档 | 用户选定的库外目录；校验后源文件进入库内回收站 |

从带明确标题映射的表格打开记录后，主动修改页面顶部原生标题，会在文件改名成功后同步该记录已有的非空字符串标题属性。同步前核对原值；缺失或空字段、别名、只读来源、多种标题映射冲突或并发修改均不覆盖。不会添加新字段，也不会扫描正文标题、同步外部批量改名或文件夹移动。

推荐使用外部 `.base` 文件。Markdown 内联 `base` 代码块的配置保存由 Obsidian 原生功能更新该代码块。插件不启动网络服务，也没有遥测。AI 记录按需发送对话、截图和查询结果。重新生成只发送原问题和回答，智能搜索只发送当前文字。听写和朗读使用系统语音服务。点击「验证密钥」只向所填服务请求模型列表。密钥保存在 Obsidian 密钥存储中。远程封面请求笔记引用图片的原始地址。详见 [AI 记录与 CLI](docs/ai-recording.md)。

手动安装包将字体单独存放在 `main.js` 旁，三文件更新版将字体内嵌到 `main.js`。两种方式均在选用时离线加载字体。字体保留独立的 SIL OFL 授权，见[字体说明](docs/fonts.md)与[第三方声明](THIRD-PARTY-NOTICES.md)。

### 兼容范围

本版面向 macOS 桌面与 iPhone；Android、iPad、第三方主题和全部移动生命周期边界尚未逐项验证。桌面、真机镜像和直接触摸的证据分别记录，不能将某个流程通过视作所有界面均已通过。具体范围见[版本说明](docs/RELEASE_NOTES.md)、[测试记录](docs/TESTING.md)与[iPhone 测试](docs/mobile-testing.md)。

部分 Bases 增强依赖内部视图结构，不识别时保留原生控件。导入公式与汇总需要相应的字段定义和可解析的记录关联。仅有导出值时可自行补充计算规则。

### 开发与反馈

```sh
npm ci
npm run lint
npm run build
npm test
```

测试库安装使用 `dist/folder/` 中的 `main.js` 和 `LXGWWenKai-Regular.woff2`，连同根目录的 `manifest.json`、`styles.css` 一起复制到插件目录。霞鹜文楷在选用时从本地加载。根目录的 `main.js` 供三文件安装使用，内含同一字体。定向测试可运行 `npm test -- workspace sidebar`；完整检查仍使用 `npm test`。手机验证复用同一个 iCloud 测试库，保留笔记与设置。

发布前审阅并暂存公开源码、文档和版本信息，再运行 `npm run package`。源码包读取 Git 暂存区；不要暂存私人库、截图、备份或插件 `data.json`。发布检查与保留警告见[检查说明](docs/review-warnings.md)，测试组织见[测试审计](docs/test-suite-audit.md)。

请通过 [GitHub Issues](https://github.com/AnthemZhou/Nebula_Focus/issues) 提供 Obsidian 版本、主题与复现步骤。文档采用 Node Console 的中文在前、英文在后层次，参考[中文技术文档写作规范](https://github.com/ruanyf/document-style-guide)。

## English

One set of notes can power several views. Track estimated hours by project phase, compare posts by channel or link reading notes to their sources. Choose your own properties, filters and calculations.

- **Find and edit notes.** Use the [sidebar](docs/page-sidebar.md), search and reminders to return to work in progress. Browse the same records in a table, board or gallery.
- **Build database views.** Use [local formulas and rollups](docs/local-notion-views.md#english-quick-start) across linked notes. Browse gallery, board, list, feed and line chart views. See [view statistics](docs/view-statistics.md) and [structured Notion imports](docs/notion-backup.md).
- **Capture records with optional AI.** Send text and screenshots on mobile or use an external assistant with the [Obsidian CLI](docs/ai-recording.md) on desktop. Both validate fields against the selected database and return a link to the saved note.

Start with existing notes or choose a [project tracker](examples/vault/Projects), [publishing calendar](examples/vault/Content), [idea inbox](examples/vault/Bases) or [cash flow example](examples/vault/Finance). The [template guide](examples/README.md) lists the files to copy. Installing the plugin leaves all examples out of your vault.

> **Version 1.12.0** adds calendars and timelines. Find pages by date, reschedule from a mobile row menu and inspect the sources behind a rollup. [Try the walkthrough](docs/whats-new-1.12.md#english) · [Release notes](docs/RELEASE_NOTES.md#english)

**Contents:** [Features](#features) · [Installation](#installation) · [Usage](#usage) · [Data storage](#data-storage) · [Compatibility](#compatibility) · [Development and feedback](#development-and-feedback)

### Features

- **Focused page navigation.** The vault picker sits at the top left, beside the Search magnifier. Matching folders and notes share one entry, organized under Pinned, Projects, Database and Pages. Icons identify each entry type, and indentation shows its depth. Hover actions pin entries or create children; full actions remain in the context menu. Long titles fade at the edge and scroll after about 300ms, without a duplicate full-title tooltip.
- **One search entry.** Search offers Direct Search, Tags, Bookmarks and Files, including sidebar-hidden notes. Desktop uses a panel; iPhone uses a full-screen page with top categories and a bottom input above the software keyboard. Switching categories reuses results and scroll positions while the query and data are unchanged, preserving the keyboard's open or dismissed state.
- **A simple workspace.** Desktop shows only the current page title above the main region. Existing native tabs remain underneath and reappear in native appearance. Sidebar clicks always open the main content region. Internal content links, reminder sources and table titles/page icons open the right-hand tab group; Command / Ctrl-click opens them in the main region. Existing target pages and right-hand groups are reused rather than adding more splits or creating top/bottom panes. Mobile uses ordinary tabs and dismisses the drawer after opening a sidebar result.
- **Reminders.** Read unfinished Markdown tasks and supported page deadlines, grouped into overdue, today, tomorrow, later dates and undated items. Rename the page or reference existing `.base` databases; disable startup opening to resume the previous page.
- **Direct page creation.** New page creates a uniquely named, empty Markdown file and opens it in the main region. Rename through the native page title, without a naming dialog. Child pages follow the same flow; no duplicate heading or UI markup is inserted into the body.
- **Compact native databases.** Configured tables support linked record titles, colored tags, content-driven row heights, compact thumbnails and linked records. Boards use the first valid image in a note as a cover, with overdue-date color cues. Creation, property edits and database undo use the source Markdown data.
- **Responsive split panes.** Prose and database tools reflow as panes resize. Only database grids preserve column widths, horizontal scrolling and edge fades; their full border reappears at the end. The final table column no longer stretches with the pane.
- **Consistent reading.** Notes, tables and the sidebar share coordinated typography and colors, with a common text-leading baseline across reading and editing. Choose the **Codex system font** or bundled **LXGW WenKai**, both available offline without installing fonts; code stays monospace. Native Obsidian appearance remains one shortcut away.
- **Desktop external archives.** Archive unused pages or projects outside the vault through their context menu. Files are copied and verified before sources move to the vault trash. The manager can browse and restore them; mobile has no archive controls.

Opening a note can reuse an existing Base or create an [automatic view](docs/automatic-bases.md) for the note or its matching folder. Use [record layouts](docs/record-layout.md) to show selected fields and related records. View settings and calculation rules stay separate from the note body.

### Installation

Requires Obsidian 1.14.5 or later. Enable the **Bases** core plugin for database views.

1. Download `nebula-focus-1.12.0.zip` from [GitHub Releases](https://github.com/AnthemZhou/Nebula_Focus/releases).
2. Extract into `.obsidian/plugins/nebula-focus/` in your vault, keeping `main.js`, `manifest.json`, `styles.css` and `LXGWWenKai-Regular.woff2` together.
3. Enable **Nebula Focus** in Obsidian's Community plugins settings.
4. Open an existing note or Base, or try the [fictional examples](examples/README.md) in a separate test vault.

When updating, keep `data.json`, copy the runtime files from the new archive over the installed ones and reload the plugin. Disable the old `native-reading-ui` development plugin first if present; transfer its `data.json` with both plugins disabled when retaining old candidate ordering.

For an iCloud vault on iPhone, update the same vault's plugin folder from the computer, wait for sync, then reopen Obsidian on the phone. Fully quit and restart if it retains the old interface. GitHub releases, official directory review and client update synchronization are separate stages; release assets define the available package.

### Usage

| Action | Method |
| --- | --- |
| Open the page sidebar | Settings → Nebula Focus → 更多设置 / More settings → Page sidebar → Open sidebar; or use the command palette/ribbon |
| Search and browse | Use the top-right magnifier and switch between Direct Search, Tags, Bookmarks and Files |
| Pin a page or project | Use its pin action; the dedicated section appears above Projects. Pin again to remove the shortcut |
| Organize pages | Drag siblings or use Alt + ↑ / ↓; right-click for child creation, ordering and archive actions |
| Open the main page | Click a sidebar page, pin or search result |
| Create a page | Use sidebar New page to create an empty `未命名.md`, adding a number if needed; rename through its native page title |
| Inspect related records | Click an internal content link, reminder source or table title/page icon to open on the right; Command / Ctrl-click targets the main region |
| Edit a record title | Open the record, then edit its native page-top title; grid titles and trailing space no longer start inline editing |
| Open or rename Reminders | Use its sidebar entry; rename through the page title, entry context menu or settings. Add database references an existing Base |
| Choose and manage tags | Click a classification value; click a checked option again to deselect. Each option’s ellipsis changes its color, renames or deletes it. Column headers manage suggestions, order and display names |
| Create a record | Use the grid's final New item row or the board's New action |
| Delete a table page | Row menu ⋯ → Move page to trash moves it to vault `.trash`, with undo/redo in the current database session |
| View images | Click a thumbnail to enlarge it; board covers use 16:9 areas |
| Choose a font | Settings → Nebula Focus → 字体 / Fonts → 显示字体 / Display font |

Renaming or deleting a tag through its option menu updates that property across the database query, including records filtered out of the current view. Deletion removes only that tag value. Colors are preferences scoped to a database and property. Record changes use native property history, with one undo per record; colors and candidate settings are outside record undo.

Reminders opens on cold startup by default; hot reload does not take focus. Disable **启动时打开提醒事项** under Settings → Nebula Focus → 提醒事项 to resume the previous workspace. The old modular Home is no longer an entry point; its `home` preferences and generated Base files remain stored without moving or deleting records.

Settings initially show common controls such as fonts and Reminders. More settings contains sidebar sorting, hidden pages, desktop tools and external archives; phones omit desktop-only options. Desktop New page sits above Reminders; mobile places it at the bottom right beside Settings. The phone drawer stays closed at startup and closes after successful page navigation.

The sidebar shows Markdown pages and their folders. Standalone `.base` files remain accessible through Files in the search panel, existing embeds and selectors. Right-click the header or blank space for sidebar options. Choose visible left-rail tools in settings; Help and Settings sit at its bottom. See [page navigation](docs/page-sidebar.md) and [workspace behavior](docs/workspace-layout.md).

| Shortcut | macOS | Windows / Linux |
| --- | --- | --- |
| Toggle enhanced / native appearance | ⌘⌥U | Ctrl+Alt+U |
| Undo a database operation | ⌘Z | Ctrl+Z |
| Redo a database operation | ⌘⇧Z | Ctrl+Shift+Z |

Hold Command / Ctrl alone for about 0.6 seconds to show desktop shortcut help; release to dismiss it. Native appearance restores fonts, spacing, colors, left tools and the actual file explorer, and pauses automatic Base generation. Re-enabling retains pins, ordering and expansion state.

Database history covers database record creation, tag/ordinary board-state and other edits submitted through native property transactions, and table row-menu deletion to vault trash. Typing keeps normal text undo. Mobile hides extra undo buttons but retains history and command access. The same named/type view of an external Base can share session history across mobile tabs; closing its last owner, disabling the plugin or restarting clears it. History does not survive restarts. Candidate settings, column configuration, native page-title renaming and its mapped-property synchronization, deletion through other entry points, sidebar page creation and cross-folder moves are outside this database history. See [undo coverage](docs/undo-coverage.md).

### Data storage

Browsing and appearance changes do not insert UI code into Markdown bodies or append it to files. Explicit content edits update their source files through the corresponding operation.

| Data or action | Storage |
| --- | --- |
| Colors, typography, spacing, covers and geometry | CSS and in-memory presentation |
| Explicit native page-title rename | Obsidian renames the file; records opened from mapped tables can also synchronize their existing title property, as described below |
| Explicit tag or board-state edits | Source-note YAML |
| Column names, widths, sorting, filters and groups | Native `.base` configuration |
| Suggestions, pins, sidebar order, font and appearance preferences | Plugin `data.json` |
| Reminder name, startup and database references | `reminders` in `data.json`; no task or record copies |
| Automatic data views | `Nebula Views/<original note path>.base`, or a reused Base |
| Record-detail layouts | `nebula-record-layouts.json`; data and relations remain in Markdown |
| Historical Home settings | Existing `home` preferences and `Nebula Views/Home/` files remain; 1.3.0 removes the old entry point |
| External archives | A user-selected directory outside the vault; verified sources move to vault trash |

After opening a record from a table with an explicit title mapping, deliberately editing its native page-top title synchronizes the existing nonempty string title property only after the file rename succeeds. The original value is checked before writing. Missing or empty fields, aliases, read-only sources, conflicting mappings and concurrent edits are left untouched. No field is added, prose heading scanned, or external bulk rename or folder move synchronized.

External `.base` files are recommended. Obsidian's native save updates an inline Markdown `base` block when changing its configuration. The plugin starts no network server and has no telemetry. Optional AI recording sends messages, selected images and requested database context to the configured API. Regeneration sends only the question and answer. Web search sends only the current prompt. Dictation and read-aloud use system speech services. The optional key check requests only the model list from that provider. Credentials use Obsidian SecretStorage. Remote covers request the original image URL referenced by the note. See [AI recording and CLI](docs/ai-recording.md).

The manual ZIP stores the optional font next to `main.js`. The three-file update embeds it in `main.js`. Font data loads offline only when selected. The font retains its separate SIL OFL license; see [fonts](docs/fonts.md) and [third-party notices](THIRD-PARTY-NOTICES.md).

### Compatibility

This release targets macOS desktop and iPhone. Android, iPad, third-party themes and every mobile lifecycle boundary have not been individually validated. Desktop, physical-device mirroring and direct-touch evidence are recorded separately; passing one flow does not establish that every interface has passed. See [release notes](docs/RELEASE_NOTES.md), [testing](docs/TESTING.md) and [iPhone validation](docs/mobile-testing.md).

Some Bases enhancements depend on internal view structure and retain native controls when unrecognized. Importing formulas and rollups requires field definitions and accessible linked records. If only a result was exported, define the rule locally.

### Development and feedback

```sh
npm ci
npm run lint
npm run build
npm test
```

For a test vault, copy `main.js` and `LXGWWenKai-Regular.woff2` from `dist/folder/` alongside the root `manifest.json` and `styles.css`. WenKai loads locally when selected. The root `main.js` embeds the same font for three-file installations. Use `npm test -- workspace sidebar` for focused checks and `npm test` for the full suite. Phone testing reuses one iCloud test vault, preserving notes and settings.

Review and stage public source, documentation and version files before running `npm run package`. Source archives read the Git index; never stage private vaults, screenshots, backups or plugin `data.json`. See [review findings](docs/review-warnings.md) and the [test-suite audit](docs/test-suite-audit.md).

Report the Obsidian version, theme and reproduction steps through [GitHub Issues](https://github.com/AnthemZhou/Nebula_Focus/issues). This document follows Node Console's Chinese-first, English-second hierarchy and the [Chinese technical writing guide](https://github.com/ruanyf/document-style-guide).

---

Copyright © 2026 Shengyu Zhou. [GPL-3.0-only](LICENSE) · [Third-party notices](THIRD-PARTY-NOTICES.md).

Codex、ChatGPT 与 Notion 是设计参考；本项目与 OpenAI、Notion、Obsidian 无隶属关系。

Codex, ChatGPT and Notion are design references. This project is not affiliated with OpenAI, Notion or Obsidian.
