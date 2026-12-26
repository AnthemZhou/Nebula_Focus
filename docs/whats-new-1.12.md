# Nebula Focus 1.12.0 · 操作指南

[中文](#中文) · [English](#english) · [下载 1.12.0](https://github.com/AnthemZhou/Nebula_Focus/releases/tag/1.12.0)

## 中文

### 找回上次做到的地方

1. 点侧栏顶部放大镜旁的时钟，选 **按日期**。展开「今天」或「昨天」，点一条记录继续编辑。想看层级时点 **按目录**。再点时钟退出活动视图。
2. 在一条记录上打开菜单。桌面可右键，手机点行尾 **…**。点 **在目录中定位** 查看上下级。从数据库的直接子记录还可 **打开所属数据库**。
3. 只想看一个项目时，在目录菜单选 **只看此目录**。此时可在目录内查找、新建子页或逐层返回。选 **返回全部目录** 恢复原来的树。
4. 经常打开同一个看板时，在数据库菜单点 **选择数据库视图**，点看板右侧的星标。下次从本机侧栏点数据库名就会优先打开它。再点星标即可取消。其他设备和正文里的嵌入视图分别保留各自的选择。

**整理长列表。** 手动排序时，在至少有三个同级条目的列表中选 **指定位置…**。长列表可输入 `#7` 移到第七位。手机也能精确排序。置顶项单独排序。隐藏或调整顺序后，可点提示中的撤销。文件本身仍在原目录。更多键盘操作见[侧栏指南](page-sidebar.md)。

### 用一条记录试试本地重算

以下名称与数量均为示例。建议在空白测试库进行这组操作。

1. 运行 **新建本地计算数据库**，取名「拍摄计划」。默认会有表格、看板、画廊、列表、动态、日历和时间线。已有数据库也可用 **添加数据库视图**，选择原视图和新布局，同一条记录会在不同视图中复用。
2. 打开数据库，运行 **管理数据库公式与汇总**。新增一个数字属性「组数」，再创建公式「照片张数」。输入 `prop("组数") * 6`。用 **插入函数** 搜索函数或按分类查看。若已选中一段表达式，可用选区填入函数的第一个参数。
3. 从侧栏的数据库菜单点 **新建条目**，取名「清晨」。核对保存位置，选择需要的模板。打开记录预览，必要时展开 **其他属性**，把组数改为 2。照片张数应为 12。
4. 在同一规则文件下再建一个「路线」数据库。在路线中新建指向「拍摄计划」的关联，把「清晨」关联到一条路线。对关联记录的「照片张数」建立 **求和** 汇总。
5. 将「清晨」的组数由 2 改成 5。照片张数变成 30，路线合计随之增加 18。若数值与预期不符，从记录运行 **查看当前记录的本地核算**，核对关联、输入属性和公式。用[完整示例](local-notion-views.md)了解哪些值会写回笔记。

### 同一批记录的不同用法

| 想做的事 | 操作 |
| --- | --- |
| 选图或看摘要 | 在画廊选择封面、内容或附件预览。点卡片，切换记录，展开其他属性编辑。 |
| 梳理进度 | 用状态分组看板。桌面可拖动卡片，手机用卡片菜单里的「移至」。有撤销提示时可直接退回。 |
| 给任务排期 | 打开日历的「未安排」，选记录并安排日期。选中某天查看当日清单。窄屏下先打开「日程选项」。 |
| 调整跨日计划 | 用时间线观察跨度。可写的日期支持改期，原来的时分和跨度会保留。文件的创建和修改时间只用于查看。 |
| 查明数值来源 | 从表格行菜单选「预览记录」，或在折线图选数据点查看明细。更换预览对象可检查相同公式在多条记录上的结果。 |

**本地和共享设置。** 星标只影响本机侧栏。新增视图会修改 `.base`，编辑公式会影响共用同一规则的数据源。新建本地规则默认启用结果写回，已有规则沿用原设置。附件、记录和规则需要先下载到本机。插件不会将这些操作同步回 Notion。

**导入差异。** 导入器尽量采用来源提供的日期属性、分组、时间范围和布局信息。未导出的视图选项、缺失的关联对象和不受支持的表达式无法从快照中推断。可用本地视图控件补配。参考 [Notion 视图配置](https://developers.notion.com/guides/data-apis/working-with-views)、[日历](https://www.notion.com/help/calendars)和 [Obsidian Bases 视图](https://help.obsidian.md/bases/views)。

### 手机上仍是旧界面时

打开 **设置 → Nebula Focus → 更多设置 → 检查本机版本**，或运行 **检查本机插件版本**。结果会分别列出已加载的程序、样式和本机清单。检查不联网获取最新版本。三项一致只表示本机文件的版本号匹配。若有差异，确认当前库正确，等文件下载完成并保存工作后，在「第三方插件」里单独关闭再开启 Nebula Focus。仅刷新插件列表可能会继续运行内存中的旧程序。若连这个入口都没有，先检查本机的插件版本和安装位置。

### 手机复测清单

本轮没有使用实体手机。移动端检查使用本地模拟页面、合成记录与自动化事件。桌面另在 Obsidian 1.15.1 的隔离库核对了插件重启、视图切换、排序撤销、日历改期和关联汇总。此前版本的 iPhone 测试记录只对应当时的构建。

| 复测项目 | 预期 |
| --- | --- |
| 更新 | 确认测试库正确。在「更多设置」点「检查版本」。运行程序、当前样式、本机清单应一致。若界面仍旧，等下载完成，保存工作后单独关闭再开启插件 |
| 侧栏 | 从活动视图定位子记录，收起再展开。检查当前行仍可见、正文位置未变、底部输入框跟随抽屉 |
| 触控 | 在行尾菜单指定位置，用提示撤销。长按、拖动或滚动时不应误开条目。看板用「移至」，日历用「改期」 |
| 输入 | 用中文键盘搜索正文、选择候选词、修改公式，确认输入法的回车不会直接保存。检查横屏、窄屏、大字号与软件键盘遮挡 |
| 计算 | 编辑一条测试记录，核对关联项目的合计，再恢复原值。切换后台再返回，检查日期相关结果 |

## English

### Pick up where you left off

1. Use the clock beside Search and choose **按日期** to group edited files by date. **按目录** restores the hierarchy. Tap the clock again to exit Activity.
2. Right-click a row or tap **…** on a phone. Reveal a record in its folder, return to its parent database or focus on a single project with **只看此目录**.
3. In manual order, select **指定位置…** on a list of at least three siblings. In a long list, search for `#7` to place the item seventh. Pins have an independent order. The notice offers an undo action.
4. Choose **选择数据库视图** and star the view you want to open from this device's sidebar. Tap again to clear it. Embedded views and other devices keep their settings. See [sidebar navigation](page-sidebar.md#english).

### Verify a local calculation

Use a test vault. Run **新建本地计算数据库** to create a shoot planner. Its seven views share the same notes. Use **添加数据库视图** to append another layout, including a line chart. Run **管理数据库公式与汇总** to add a numeric `Sets` property and a `Photos` formula with `prop("Sets") * 6`. The searchable function picker can use selected text as the first argument.

Choose **新建条目** on the database row. Set the new record's set count to 2 and check that the photo count is 12. Create a second database under the same rules file, relate a route to the shoot and sum the related photo counts. Change 2 to 5. The shoot should show 30 and the route total should increase by 18. See [formulas and rollups](local-notion-views.md#english-quick-start) for writeback and verification.

### Work across layouts

Open a card or use the table row preview to edit properties. On phones use the card menu to move between board columns. In a calendar, open **未安排** to schedule undated records. On small screens look under **日程选项**. Use the timeline to review spans and reschedule editable dates. Creation and modification timestamps are read-only. Open a chart point to inspect the contributing records.

Adding a view edits the `.base` file. Rule changes apply to the entire source. New local rules enable result writeback by default and existing rules keep their setting. Download all related records and rules before editing. Local edits do not write back to Notion. Missing source options, unavailable records and unsupported expressions may require manual review.

### Check a device

Expand **更多设置** and choose **检查本机版本** or run **检查本机插件版本**. Compare the loaded program, active CSS and on-disk manifest versions. Matching versions indicate local consistency only. If they differ, check the vault, finish downloading the plugin files and save your work. Turn Nebula Focus off and back on under Community plugins. Refreshing the list alone may leave the previous program running.

The mobile checks for this build use simulated viewports and synthetic data. Desktop checks used a separate Obsidian 1.15.1 vault. Physical iPhone coverage still needs the version check, drawer and dock motion, native keyboard and touch gestures, background resume and cross-record recalculation. The device results below belong to earlier versions.
