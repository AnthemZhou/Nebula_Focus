# 视图统计 / View statistics

打开原生 Bases 表格，点击左上角的视图名，再点击目标视图右侧的箭头。在「配置视图」中展开「视图统计」。

1. 选择「记录数」「合计」「平均值」「最小值」或「最大值」。普通视图默认关闭。
2. 选择一个数字字段。统计记录数时跳过这一步。
3. 如需分别统计，选择「分组字段」。例如在[项目跟踪](../examples/vault/Projects)里，选「合计」「预计工时」「阶段」。换成「平均值」即可比较各阶段任务的平均工时。

结果来自当前筛选的全部记录，包括滚动区域外的行。数字 0 和负数会参与计算。空值、文本形式的数字和无效数值会单独列出，可展开查看原因。空分组显示为「未分组」。分组支持文本、数字或复选框等单值，列表不会被重复计入多个组。平均值前的 ≈ 表示显示值经过舍入。

## 存储与复用

设置保存在当前 `.base` 的对应视图中。同一数据库的其他视图可以独立设置。下面的配置可用于已有「预计工时」和「阶段」属性的笔记。

```yaml
views:
  - type: table
    name: 阶段工时
    order: [file.name, note.阶段, note.预计工时]
    nebulaSummary: sum
    nebulaSummaryProperty: note.预计工时
    nebulaSummaryGroupBy: note.阶段
```

`nebulaSummary` 支持 `off`、`count`、`sum`、`average`、`min`、`max`。数字字段也可以是返回数字的 `formula.*`。不同单位需要分组或分别筛选。需要分币种检查方向和精度时，可参考[收支模板](finance-view.md)。

[发布计划](../examples/vault/Content/发布计划.base)的「渠道表现」演示了可选的 `nebulaChart` 配置。柱状图按文本分组求和，`digits` 指定 0 到 6 位小数，默认 2 位。超过指定精度的输入会列入未计入条数。已有图表或分币种汇总可在菜单中关闭或恢复，原字段映射保留。

## English

Open a Bases table and click the view name. Choose the arrow beside the desired view, then expand **视图统计** in its configuration.

Choose a count, sum, average, minimum or maximum. Select a numeric property for all operations except count. Optionally group by a single text, numeric or checkbox value. In the [project tracker](../examples/vault/Projects), change the sum to an average to compare task duration across phases.

Statistics cover the whole filtered result. Zero and negative numbers count. Expand exclusions to review missing values, numeric text and unsupported groups. A visible ≈ marks a rounded average. Group or filter by unit before combining measurements.

The YAML above belongs to a single view. Set `nebulaSummary` to `off` to hide the result. Existing chart and currency presets retain their mappings. See the [publishing calendar](../examples/vault/Content/发布计划.base) for grouped column sums and the [cash flow template](finance-view.md) for per-currency totals.
