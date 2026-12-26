# 本地公式、汇总与卡片视图

从 1.11 起，Nebula Focus 可以在 Obsidian 内计算记录属性。下文的日历、时间线、添加视图和函数选择器需要 [1.12.0](whats-new-1.12.md)。新建数据库和已导入的数据库使用同一套功能。计算、预览和修改关联都可离线进行，前提是相应的笔记、规则和附件已下载到本机。

## 做一张会自动更新的项目表

1. 打开命令面板，运行 **新建本地计算数据库**，创建「任务」。用同一命令在同一位置创建「项目」。也可以在侧栏新建数据库时勾选「启用公式、汇总和卡片视图」。
2. 打开「任务」数据库，运行 **管理数据库公式与汇总**，选择「表格」。展开 **添加普通属性或关联**，分别添加「单件工时」和「数量」两个数字属性。每添加一个属性，重新打开管理窗口即可继续。
3. 在「新属性名称」输入「工时」，点 **添加公式**。输入下面的表达式，查看预览后保存。

   ```text
   round(prop("单件工时") * prop("数量"), 2)
   ```

4. 在「任务」看板里新建一张卡片。点标题居中预览，用属性名旁的铅笔填入单件工时 2.5 和数量 4。未显示的属性在「其他属性」里。工时应为 10。
5. 打开「项目」表格，添加一个名为「相关任务」的关联属性，目标选「任务」。再输入新属性名「总工时」，点 **添加汇总**，依次选「相关任务」「工时」「求和」。
6. 在「项目」看板中新建卡片，预览并编辑「相关任务」。搜索、勾选刚才的任务并保存。将这项任务的数量改为 7 后，总工时会从 10 更新为 17.5。

已有数据库可右键 `.base` 文件，选择 **管理公式与汇总**。从表格、记录预览或核算面板点计算结果即可编辑。规则由整个数据源共享，更改表达式会影响这个数据源的所有记录。新增列默认追加到选中的表格，其他视图可以在「属性」中单独显示。

## 复用模板

- 在有模板的主数据库上右键，选择 **用数据库模板新建记录**。也可以在模板笔记中运行同名命令，或在卡片视图点「新建条目」后选择模板。检查将填入的属性，再输入新的标题。
- 在有本地规则的记录笔记中运行 **将当前记录保存为数据库模板**。确认正文适合复用，输入模板名称。模板存放在该数据库的「模板」子目录，不参与数据统计。
- 复用时保留正文和兼容的普通属性。新记录有独立身份，不复制模板的来源标识、标题、关联、附件字段、人员或计算结果。正文中的链接与图片引用会随正文保留。若从某个看板列新建，所在列优先于模板的分组默认值。

## 选择计算方式

| 需要的结果 | 操作 |
| --- | --- |
| 根据同一行的属性返回结果 | 用公式。通过「插入字段」输入属性，预览使用当前记录或示例记录 |
| 汇总链接到当前记录的任务 | 用汇总，选择关联、目标属性与方法。支持原值、去重、计数、空值占比、数值统计、复选框统计与日期范围等 |
| 统计当前筛选后所有记录或每组记录 | 使用[视图统计](view-statistics.md)。切换筛选条件会改变统计范围 |
| 修改状态文字和底色 | 例如 `if(prop("完成"), style("完成", "green", "green_background"), "进行中")`，其中「完成」是复选框 |
| 获取日期间隔 | 例如 `dateBetween(today(), prop("开始日期"), "days")`，其中「开始日期」需要有日期值 |

表达式参照 [Notion 公式语法](https://www.notion.com/help/formula-syntax)。本地解释器支持常用算术与条件、文本、列表、关联遍历、日期、样式和变量等操作。它不执行任意 JavaScript。保存前会检查可识别的字段引用和循环依赖。遇到不支持的函数、缺失的关联或没有完整导入的字段，先查看预览或打开「查看当前记录的本地核算」排查。不要把上次保存的值当作当前计算结果。

### 修改公式并校验结果

在 1.12.0 里，打开计算结果，点「插入函数」，按用途或名称筛选函数。用「插入字段」选择实际属性，先在一条记录上预览，再切换预览记录检查空值、零和日期。取消编辑可以保留原规则。更改规则或关联时，如果本地文件已被其他窗口修改，先重新打开核对内容。

使用关联时，确认两端都在本机，并且目标记录可读。只改原记录即可触发下游重算。检查问题时，沿着「关联 → 汇总 → 使用汇总的公式」逐项核对。首次打开云端仓库时，等相关笔记和规则下载完成再编辑。可对照 [Notion 关联和汇总](https://www.notion.com/help/relations-and-rollups)理解这两类字段。

## 使用视图

| 视图 | 常用操作 |
| --- | --- |
| 画廊 | 选择页面封面、页面内容、附件字段或无预览。可切换三种尺寸、图片填充方式、属性排布和标签显示 |
| 看板 | 选择分组依据，调整分组顺序和空列。桌面端拖动，手机端在卡片的「…」菜单选择「移至」。短时间内可通过提示撤销移动 |
| 列表 | 按属性分组，展开分组查看记录，可切换是否显示属性名 |
| 动态 | 选择时间字段，按时间查看内容摘要。没有时间字段时采用本地笔记的修改时间 |
| 折线图 | 选择横轴、纵轴、系列和计算方式。点击图例切换系列，选中数据点查看明细 |
| 日历 | 点日期看当天条目。从「未安排」给空日期排期，或点「改期」修改可写日期。窄屏下打开「日程选项」 |
| 时间线 | 按时间段查看跨日条目。日期可以来自同一范围或两个属性，跨日改期会尽量保留时间和原有跨度 |

在画廊、看板、列表和动态中，可以选择居中预览、当前页或新标签页。居中预览支持左右方向键浏览。点击铅笔修改可写属性，点击关联名称打开原笔记。若两条记录同名，关联选择器会附上路径帮助分辨。预览只加载本库内的图片，长文、复杂嵌入与不能直接编辑的属性请打开原笔记。

看板需要能写入的选项字段才可移动卡片。若备份缺少可用的分组字段，选择已有字段或用「新建分组属性」建立一列。原有记录保留在未分组，移动卡片时才改变分组值。重复点击保存不会重复发起同一次写入，发生并发修改时请重开预览后再保存。

在 1.12.0 中，从数据库菜单或命令面板选择 **添加数据库视图**，指定原视图、布局和名称。新视图会追加到同一份 `.base` 配置中。表格的行菜单也可以「预览记录」。仅想改变自己从侧栏打开时看到的布局，可以用「选择数据库视图」中的星标，无需改动数据库设置。

## 导入和数据保护

- **有结构化备份的库**　如果库内有配套的 `.notion-backup/Notion-source.zip`、已转换的 `.base` 和对应笔记，运行 **从本地 Notion 备份恢复公式与视图**。先看变更数量和需留意的项目，再点「备份并恢复」。已有本地规则会保留。普通 Markdown/CSV 导出没有提供表达式时，仍可手动添加新规则。详见[导入说明](notion-backup.md)。
- **备份范围**　恢复操作前会在 `.notion-backup` 保存本次要改的配置和新增文件清单。这个压缩包不包含后续新增的笔记、计算值和附件。编辑前请按需另做整库备份。恢复配置时先停用插件，检查 `restore.json` 并逐一比对变更。
- **本地规则**　记录使用最近一层的 `nebula-notion-rules.json`。只有同一规则文件下的源可以在管理窗口中直接互选关联，新建的关联默认单向。导入的双向关联需要双方均有明确的关系定义。
- **自动计算**　管理窗口里的自动写入选项控制整个规则文件。开启时，修改原始属性或关联会刷新相关计算值，结果写入记录的 YAML 属性，可用于排序、筛选、绘图和本地工具读取。普通重算不改正文。使用 `now()` 的规则按分钟、仅使用 `today()` 的规则在本地日期变化时更新。关闭自动写入后可手动运行 **更新本地表格核算值**。
- **边界**　来源未提供的视图配置不能精确恢复。动态视图可按本地日期重建。公式和汇总只支持已实现的语法、字段类型和聚合方法。插件不把本地修改回写到 Notion，也不自动下载受限附件。

## English quick start

[Version 1.12.0](whats-new-1.12.md#english) adds a calendar, a timeline, a function picker and an **添加数据库视图** command. Start with an existing view, give the new layout a unique name and select the date or grouping property when prompted. Open the schedule menu on narrow screens to find undated items. Use the date controls to schedule or move a record. File creation and modification times are read-only. Click a calculated result, insert a function and check another record in the preview before saving. Wait for linked files to finish downloading before making changes.

Run **新建本地计算数据库** to create a local database with table, board, gallery, list and feed tabs. Open **管理数据库公式与汇总** from the command palette to add typed properties, links, formulas and rollups. Click a calculated value to edit the shared rule. Use a card’s preview to edit properties, select related records or open the original note. A separate line chart view supports multiple series.

The nearest `nebula-notion-rules.json` defines the source folders and calculation rules. Its automatic update option writes results into note properties. Back up the vault before changing shared rules. A structured Nebula backup can restore supported layouts and formulas from `.notion-backup/Notion-source.zip`. A plain CSV may contain only the last result. Unsupported expressions and missing links require review. Changes stay in the vault and do not sync back to Notion.
