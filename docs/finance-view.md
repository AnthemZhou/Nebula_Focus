# 可选示例 · 收支管理 / Optional cash flow template

[返回模板目录](../examples/README.md) · [通用视图统计](view-statistics.md)

根据自己的库修改下方字段和方向取值。每种币种独立汇总。方向、币种、数值或精度不符合配置的记录会列出原因。已有 `showSummaries: true` 的增强表格可继续使用原配置。

Map each field and direction value to your own database. Each currency has a separate total. Expand exclusions to review missing or invalid inputs. Existing enhanced views with `showSummaries: true` retain their settings.

财务工作台使用原生 Bases **表格**布局。Nebula Focus 增强记录标题导航、彩色标签和内容行高；筛选、排序、分组、视图管理及数据类型继续由 Bases 提供。无需切换到单独的「财务关联」布局。

The finance workspace uses the native Bases **Table** layout. Nebula Focus adds linked record titles, colored tags and content-driven row heights. Bases continues to provide filtering, sorting, grouping, view management and property types. There is no separate Linked finance layout to select.

## 日常操作 / Working with records

- 点击标题文字或前面的笔记图标打开原始记录：桌面默认右侧，Command / Ctrl 点击主区，手机使用普通页面。标题改名在页面顶部原生标题中进行，由 Obsidian 重命名文件。
- 点击标签打开选项面板，选择或取消选项。文字字段保持单选，列表字段保留多选数据。
- 布局的「内容显示」可选「自动换行 · 完整显示」或「单行折叠」。前者随内容调整行高；列宽保存在原生 `columnSize` 配置中。
- 删除视图：视图菜单 → 该视图右侧 `>` → 配置窗口右上角 `…` →「删除视图」。
- 同一个 Base 可以保留收支流水、项目、待报销、已报销、发票、待确认等视图，每个视图独立配置筛选和列顺序。
- 启用 `showSummaries: true` 的流水视图，在表格上方按币种分别显示当前筛选记录的收入、支出和净额；未计入记录可展开查看原因。
- 标准 `[[记录|名称]]` 链接保留出向和反向关联。打开笔记后，可运行「查看记录属性与关联」命令检查项目指标、关联明细和来源。

Click title text or its note icon to open the original record: desktop defaults to the right, Command / Ctrl-click targets the main region, and mobile uses ordinary pages. Rename through the native page-top title; Obsidian renames the file. Tags open a selection panel, retaining scalar and list property values. Rows follow wrapped text and tag content, while widths use native `columnSize` settings. One Base can contain focused ledger, project, reimbursement and invoice views with independent filters and columns. Ledger views with `showSummaries: true` display income, expense and net for the current filter, separately by currency, with expandable exclusion reasons. Standard wiki links retain outgoing links and backlinks; the record inspector command shows configured project metrics, related tables and provenance.

The view's Content display control switches between full wrapping with automatic height and a folded single line. To delete a view, open its view menu, click `>` beside its name, then `…` in the configuration panel and Delete view.

## 配置 / Configuration

增强配置放在 `.base` 文件中，不添加到笔记正文。以下为单个原生视图的最小示例：

Presentation settings live in the `.base` file, not the note body. A minimal native-table example:

```yaml
formulas:
  Nebula标题_流水摘要: 'link(file.path, if(note["流水摘要"], note["流水摘要"], file.name))'
properties:
  formula.Nebula标题_流水摘要:
    displayName: 流水摘要
views:
  - type: table
    name: 收支流水
    nebulaSummary: money
    amountProperty: note.金额
    currencyProperty: note.币种
    directionProperty: note.方向
    incomeValue: 收入
    expenseValue: 支出
    showSummaries: true
    order:
      - formula.Nebula标题_流水摘要
      - note.方向
      - note.金额
      - note.关联项目
    columnSize:
      formula.Nebula标题_流水摘要: 360
      note.方向: 120
    nebulaTable:
      titleProperty: 流水摘要
      titleColumn: formula.Nebula标题_流水摘要
      tags:
        方向: single
      wrap: true
      attachments: []
      scopeNote: 仅包含已导入记录；缺失计算值不代表零。
```

| 配置 / Option | 含义 / Meaning |
| --- | --- |
| `titleProperty` | 记录显示标题的来源属性名，不含 `note.` / Source property for the record title, without `note.` |
| `titleColumn` | 显示标题链接的完整公式列 ID / Full formula column ID displaying the title link |
| `tags` | 属性名到 `single` 或 `multi` 的映射 / Property names mapped to single- or multi-select editing |
| `wrap` | 按内容换行并调整高度 / Wrap content and size rows to fit |
| `attachments` | 附件属性名列表，不含 `note.` / Attachment property names without `note.` |
| `scopeNote` | 样例、筛选或快照范围的说明 / Scope of the sample, filter or snapshot |

原生 `order`、`sort`、`filters`、`groupBy`、`columnSize` 仍按 Bases 的格式保存。日期、数值、复选框、文本和列表保留其原有数据类型。公式标题是记录导航入口，不在表格中编辑。打开记录后主动修改原生顶部标题，可同步已登记的明确 `titleProperty`，不会把链接文字写入正文。

Native `order`, `sort`, `filters`, `groupBy` and `columnSize` keep their Bases format. Dates, numbers, booleans, text and lists retain their types. The title formula is a record-navigation entry, not a grid editor. An explicit native page-top rename can synchronize a registered, unambiguous `titleProperty`, without inserting link markup into the note body.

从带明确标题映射的表格打开记录后，主动修改页面顶部原生标题，会在文件改名成功后同步该记录已有的非空字符串标题属性。同步前核对原值；缺失或空字段、别名、只读来源、多种标题映射冲突或并发修改均不覆盖。不会添加新字段，也不会扫描正文标题、同步外部批量改名或文件夹移动。

After opening a record from a table with an explicit title mapping, deliberately editing its native page-top title synchronizes the existing nonempty string title property only after the file rename succeeds. The original value is checked before writing. Missing or empty fields, aliases, read-only sources, conflicting mappings and concurrent edits are left untouched. No field is added, prose heading scanned, or external bulk rename or folder move synchronized.

收支汇总在视图层配置：`showSummaries: true` 开启；`amountProperty`、`currencyProperty`、`directionProperty` 默认分别为 `note.金额`、`note.币种`、`note.方向`，也可以指定公式属性；`incomeValue`、`expenseValue` 默认为 `收入`、`支出`。仅汇总当前筛选结果，不按屏幕可见行计算，不额外提供分组汇总。金额使用整数最小单位，缺失金额、负金额、无效币种、未知方向及不支持的精度会被排除。

Summary options belong to the view: enable `showSummaries: true`; `amountProperty`, `currencyProperty` and `directionProperty` default to `note.金额`, `note.币种` and `note.方向`, and can also reference formulas. `incomeValue` and `expenseValue` default to `收入` and `支出`. Totals cover the entire current filter, not just visible rows, with no separate group totals. Integer minor-unit arithmetic avoids cumulative rounding errors; missing amounts, negative magnitudes, unsupported currencies, unknown directions and unsupported precision are excluded.

## 旧布局迁移 / Legacy migration

打开旧数据库或展示其嵌入视图时，插件检查该文件。需要一次处理整个库时，在命令面板运行「转换旧版表格视图」。

旧 `.base` 中的 `type: nebula-finance` 转为 `type: table`，原标题列转为可显示记录链接的公式列。原有筛选、排序、分组、列顺序、其他自建视图和未知配置都保留；旧 `columnWidths` 补入原生 `columnSize`，已有原生列宽优先。再次运行转换不会重复添加公式或视图。

Opening or embedding a Base checks it for migration. The **转换旧版表格视图** command checks the entire vault on demand.

Legacy `type: nebula-finance` views convert to `type: table`, with a linked formula for the title column. Filters, sorting, grouping, column order, user-created views and unknown configuration remain intact. Legacy `columnWidths` fill missing native `columnSize` entries without replacing existing native widths. Repeated conversion does not duplicate formulas or views.

迁移只修改视图配置，不修改记录内容，也不补算资金池或将缺失金额写成零。原有 `showSummaries: true` 视图继续保留总体收支汇总，以原生表格上方的轻量说明展示。

Migration changes view configuration only. It does not modify records, infer fund balances or replace missing amounts with zero. Views with `showSummaries: true` retain overall cash-flow totals as a compact summary above the native table.

## 示例与关联 / Example and relationships

打开[虚构示例](../examples/vault/Finance/README.md)查看资金总览、日常账本和月度收支。报销视图保留费用内容、项目归属、报销金额、时间、支付记录、报销人员六列；记录图标位于标题单元格中。

The [fictional example](../examples/vault/Finance/README.md) includes a funds overview, daily book and monthly cash flow. Reimbursement views keep six columns, with the note icon inside the title cell.

记录详情的指标和关联表格由 `nebula-record-layouts.json` 配置，放在记录文件夹或祖先文件夹。匹配依据是源表标识和真实笔记链接，不根据相似标题猜测关系。详情配置见[记录布局](record-layout.md)。

Place `nebula-record-layouts.json` beside the records or in an ancestor folder to configure inspector metrics and related tables. Relations use source identities and resolved note links, not similar titles. See the [record layout contract](record-layout.md).

## 数据与边界 / Data and limits

每条记录仍是 Markdown。AI 可以直接读取 YAML 金额、日期和 `[[链接]]`，追到对应记录；导入器还可以生成按 Notion ID 查找路径、标题和关联的 `index.json`。仅浏览或调整展示不写正文；用户主动编辑属性时会更新对应 YAML 数据。参见[导入契约](notion-backup.md)。

Each record remains Markdown. An AI can read YAML amounts, dates and wiki links without running the plugin. The optional importer creates an `index.json` mapping Notion IDs to paths and relationships. Viewing or changing presentation does not write note bodies; an explicit property edit updates that YAML value. See the [import contract](notion-backup.md).

导入时，Notion 公式结果以历史快照保存。带规则文件的目录支持下述本地核算。未取得的计算结果保持缺失，不能视作零。少量样例不代表银行余额、项目利润或最终可分配金额；本插件不猜测税费、资金分配、结算和换汇规则。1.2.0 的财务表格改动尚需单独进行 iPhone 真机验证。

Imported Notion formula results start as source snapshots. A rules file enables the local calculations described below. Missing results remain unavailable rather than zero. A bounded sample does not establish bank balances, project profit or final distributions. Tax, allocation, settlement and currency-conversion rules are never inferred. The finance-table changes in 1.2.0 still require separate physical-iPhone validation.

## 本地核算 / Local calculations

在 Bases 的布局菜单选择「实时核算表」，可以逐行查看关联记录计算出的公式和汇总。点标题可打开原记录。修改来源记录的字段或链接后，表内数值会自动刷新。导入笔记顶部的「查看导入信息」可展开来源 ID、链接和导入时间。

Choose **实时核算表** in a Base’s layout menu to display live formula and rollup values for its records. Open a record through its title. Editing a source field or link refreshes the calculated cells. On imported notes, **查看导入信息** reveals the original source metadata.

点带 **Σ** 的列中的计算结果，可以查看和编辑公式。「插入字段」可以引用当前数据库的属性。编辑时会显示预览，点击「保存公式」会更新本地规则文件，并重新计算使用这个字段的记录。缩窄分栏后可以横向滚动核算表。公式编辑器里的「文字颜色」和「背景色」可给选中的表达式着色。状态与备注会随公式条件变色。正文编辑模式下，可选中文字，从右键菜单或命令面板打开「文字颜色与背景」。

Click a result in a **Σ** column to edit the local formula. Insert a property from the field picker and preview the result for the selected record. Saving updates the shared expression in the local rules file. The grid scrolls horizontally in narrow panes.

在迁移目录放置 `nebula-notion-rules.json`，其中的 `version` 为 `1`，`sources` 按数据源 ID 保存 Notion 的 `properties` 定义，包括公式表达式、关联和汇总目标。把字段与原文保存在 Markdown，规则集在上级目录共享。

打开记录后运行「查看当前记录的本地核算」，可以根据当前库内数据重算该记录的公式及汇总。页面也可用以下代码块显示指定记录的实时结果，将示例 ID 替换为目标记录的 `nf_source_id`；代码块留空表示当前记录。首行 ID 后可逐行写入想要显示的公式或汇总字段，顺序与页面显示顺序一致。首行使用句点（.）可选择当前记录的指定字段。

````markdown
```nebula-notion-rules
11111111-1111-4111-8111-111111111111
```
````

修改库内字段或关联后，打开的核算表会刷新。核算范围是规则文件所在目录及其子目录，成员关系依据数据源和本地链接识别。未导入的汇总目标、冲突的双向关联、循环依赖或不支持的表达式会在对应字段显示原因。Markdown 属性初始保存导入时的来源值。

A record’s **查看当前记录的本地核算** command and the `nebula-notion-rules` Markdown block evaluate imported formulas against current local records. An empty block selects its own note. Enter a source page ID to display another record within the same migration. List one exact formula or rollup field name per line after the ID to select fields and their order. A period on the first line targets the current note. Each source in the version 1 rules file retains its official Notion property definitions. Sums and original-value rollups follow linked records. The display updates on local metadata changes and reports unavailable results per field.

在该目录打开总览或任一记录，运行「更新本地表格核算值」，即可把当前公式与汇总结果写入记录的 YAML 工作字段。普通 Bases 表格、CLI 和 AI 下次读取 Markdown 即可取得新值。规则按最近的一份 `nebula-notion-rules.json` 确定范围。命令先索引并核算全部记录，再逐文件更新有差异的计算字段，空结果清除旧值。用户输入、正文和 `_source/original-properties.json` 的原始导入快照保持可供核对。记录的 `nf_snapshot_fields` 与 `nf_unavailable_fields` 标记采集时的来源状态。运行中遇到笔记变动会停止，提示已完成的条数；待同步完成后可重新运行。

Run **更新本地表格核算值** from the dashboard or a record to materialize calculated fields in Markdown for native Bases and external readers. The command validates the entire local scope before writing, uses per-file conflict checks, and can be rerun after an interrupted update. Missing formula results clear old working values. The imported property snapshot remains in `_source/original-properties.json`.
