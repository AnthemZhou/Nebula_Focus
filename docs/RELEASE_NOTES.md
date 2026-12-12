# Nebula Focus 1.8.0

## 中文

- 点击侧栏放大镜旁的时钟，打开「活动视图」。每组中最近更新的条目排在前面，项目和文件夹会计入可见子项的更新时间。置顶顺序保持不变。再次点击时钟即可恢复原来的手动或名称排序。
- 侧栏有足够空间时显示更新时间或日期。窄侧栏优先显示标题，手机上的时钟和搜索按钮有独立的点击区域。
- 切换排序立即生效，偏好在后台保存。快速切换时跳过已过期的保存请求。保存失败时会提示并恢复上次保存的排序。
- 启动时减少全库扫描。打开或嵌入数据库时再检查旧版财务视图，仍可用「转换旧版财务视图」命令一次检查整个库。
- 手动安装包将霞鹜文楷单独存放，缩小启动脚本。三文件更新版继续内嵌字体，两种安装方式都支持离线使用。

需要 Obsidian 1.14.5 或更高版本。手动安装请将 `nebula-focus-1.8.0.zip` 完整解压到库的 `.obsidian/plugins/` 目录，让 `LXGWWenKai-Regular.woff2` 与 `main.js` 位于同一文件夹。升级时保留已有的 `data.json`。

## English

- Click the clock beside Search to open Activity view. Each group shows recent updates first. Projects and folders include their visible descendants’ latest edits. Pinned items keep their order. Click again to restore your manual or alphabetical order.
- Rows show the last update time or date when space permits. Narrow sidebars give titles priority. On mobile, Activity and Search have separate touch targets.
- Sorting takes effect immediately. Preferences save in the background, skipping superseded requests. If saving fails, the sidebar restores the last saved order and shows a notice.
- Startup scans fewer files. Legacy finance views are checked when you open or embed a Base. Run the “转换旧版财务视图” command to check the entire vault.
- The manual ZIP ships WenKai separately to reduce the startup script size. Three-file updates still embed the font. Both work offline.

Requires Obsidian 1.14.5 or later. For manual installation, extract the entire `nebula-focus-1.8.0.zip` into your vault’s `.obsidian/plugins/` directory. Keep `LXGWWenKai-Regular.woff2` next to `main.js` and preserve your existing `data.json` when upgrading.
