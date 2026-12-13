# Nebula Focus 1.9.0

## 中文

- 侧栏搜索每批显示 60 条结果。滚动到列表底部或选择「显示更多」即可继续浏览。输入关键词时会搜索全部可用页面。切换页面时复用侧栏索引，减少重复扫描。
- 导入 Notion 视图时，保留支持的筛选条件、列顺序和分组。日期区间显示起止日期，仍可按开始日期排序。分组求和柱状图跟随表格筛选更新，下方的明细表可直接编辑。
- 公式可以用 `filter` 筛选关联记录，再用 `map` 和 `current.prop` 读取字段并用 `sum` 求和。也支持 `first` 和 `some`。公式预览会检查关联字段的访问范围。
- 改善手机输入框的焦点保持。读取截图期间取消发送会停止后续保存和请求。聊天窗口只追加新消息，保留已有内容。

需要 Obsidian 1.14.5 或更高版本。手动安装请将 `nebula-focus-1.9.0.zip` 完整解压到库的 `.obsidian/plugins/` 目录，让 `LXGWWenKai-Regular.woff2` 与 `main.js` 位于同一文件夹。升级时保留已有的 `data.json`。

## English

- Sidebar search displays 60 results at a time. Scroll to the bottom or choose Show more. Queries cover all eligible pages. Switching pages reuses the sidebar index to reduce repeated scans.
- Notion view imports preserve supported filters, column order and grouping. Date ranges display both dates and sort by start date. Column charts show grouped sums for the filtered rows and keep the underlying table editable.
- Formulas can filter related records with `filter`, read fields with `map` and `current.prop`, and total the results with `sum`. They also support `first` and `some`. The preview checks which related fields a formula can access.
- The mobile composer keeps input focus more reliably. Canceling while a screenshot is being read stops the attachment save and request. Chat appends new messages without rebuilding the conversation.

Requires Obsidian 1.14.5 or later. For manual installation, extract the entire `nebula-focus-1.9.0.zip` into your vault’s `.obsidian/plugins/` directory. Keep `LXGWWenKai-Regular.woff2` next to `main.js` and preserve your existing `data.json` when upgrading.
