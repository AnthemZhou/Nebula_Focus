# 选择示例 / Choose a template

每个示例都可独立使用。建议先在空白测试库中启用 Bases 和 Nebula Focus，再从 [vault](vault) 复制所需文件夹到库的根目录。保留目录名称，筛选条件和新建路径会引用它们。若库里已有同名目录，请先在测试库中改好路径，避免混合记录。

| 用途 | 复制哪些文件夹 | 打开哪个文件 | 可以尝试 |
| --- | --- | --- | --- |
| 跟进项目 | [Projects](vault/Projects) | [项目跟踪.base](vault/Projects/项目跟踪.base) | 按阶段合计工时，切到「未完成」按状态数任务 |
| 安排发布 | [Content](vault/Content) | [发布计划.base](vault/Content/发布计划.base) | 统计各进度的选题数，切到「渠道表现」比较浏览量 |
| 收集灵感 | [Bases](vault/Bases) 和 [Ideas](vault/Ideas) | [想法收集箱.base](vault/Bases/想法收集箱.base) | 选择标签，打开关联笔记 |
| 管理收支 | [Finance](vault/Finance) | [财务示例.base](vault/Finance/财务示例.base) | 按币种分别汇总，查看[字段对应关系](../docs/finance-view.md) |

所有记录都是虚构示例。完整复制 [vault](vault) 后可以打开 [Home.md](vault/Home.md) 浏览全部示例。插件安装包不含这些文件。通用统计菜单需要 Nebula Focus 1.10.0 或更新版本。只想使用自己的数据时，可以保留 `.base` 和对应目录，省略虚构记录，按[视图统计](../docs/view-statistics.md)调整配置。

开发者运行 `npm run package` 后，可在 `dist/` 找到各自的 `*-template-*.zip`。每个包可单独解压到测试库根目录。

## English

Enable Bases and Nebula Focus in a test vault. Copy only the folders you need from [vault](vault) to the vault root. Filters and creation paths refer to those names. Use an empty vault if a folder already exists.

- [Projects](vault/Projects) groups estimated hours by phase and counts outstanding tasks by status.
- [Content](vault/Content) tracks drafts and compares views across publishing channels.
- [Bases](vault/Bases) and [Ideas](vault/Ideas) work together as a tagged idea inbox.
- [Finance](vault/Finance) demonstrates optional [cash flow settings](../docs/finance-view.md) with separate totals per currency.

All records are fictional. The plugin installer contains no examples. To browse everything, copy the complete sample vault and open [Home.md](vault/Home.md). The [view statistics](../docs/view-statistics.md) menu requires Nebula Focus 1.10.0 or later.

Developers can run `npm run package` after building to get separate `*-template-*.zip` files in `dist/`. Extract the chosen archive into the root of a test vault.
