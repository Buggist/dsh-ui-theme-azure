# 发布到 GitHub 的检查清单

一次性步骤，做完这几条仓库就对外可用了。

## 1. 在 GitHub 建空仓库

- 名字：`dsh-ui-theme-azure`
- **不要**勾选 “Add a README / .gitignore / license”——仓库里已经有了，勾了会造成首个提交冲突
- 建议的仓库描述（About）：
  `Azure-blue UI bundle for DeepSeek Harness: 8 independently switchable components (theme + Windows desktop fixes)`
- 建议的 topics：`dsh` `deepseek-harness` `dsh-plugin` `theme` `windows` `electron`

## 2. 首次推送

在仓库根目录：

```powershell
git init
git add -A
git commit -m "3.10.1: 开源整理（MIT 许可 + README/CHANGELOG/DEVELOPMENT + 测试与预览图）"
git branch -M main
git remote add origin https://github.com/buggist/dsh-ui-theme-azure.git
git push -u origin main
```

`.gitignore` 已经排除：`node_modules/`、`.fossil*`、`test/last-report.json`、系统垃圾文件。
`dists/*.tgz` 与 `docs/screenshots/*`（README 的截图与动图）是**故意提交**的（安装与 README 都要用）。

## 3. 推送前自检

```powershell
git ls-files | Measure-Object -Line          # 约 90 个文件（8 个 dists/*.tgz 也要在列）
git ls-files | Select-String -Pattern 'node_modules|\.fossil|last-report'   # 应当没有输出
git grep -n -E 'Administrator|杂项任务' ':!docs/PUBLISH.md'   # 应当没有输出
```

另外注意**图片里也可能带路径**：动图是真实录屏，`drop-in.gif` 的输入框里就明摆着
`C:\Users\Administrator\Desktop\DSH工作区\插件\dsh-ui-theme-azure-3.10.2.tgz` —— 那是这张图的重点，不能裁。
`Administrator` 是 Windows 默认管理员账户名、后面只是仓库自身路径，没有隐私内容，所以保留；
但**会话侧栏**（真实会话标题）和录进画面的其它窗口都裁掉了。改裁剪参数后要重新逐帧核对。

## 4. 可选

- **打 tag**：`git tag v3.10.2 && git push --tags`
- **发 npm**（拿到账号后）：`npm login` → `node tools\publish.mjs --dry-run` → `node tools\publish.mjs`
  （只发一个包，组件已装在产物的 `node_modules/` 里）
- **GitHub Release**：把 `..\dsh-ui-theme-azure-3.10.2.tgz` 传上去做成附件。这个 tgz 是**自包含**的，
  下载后**把它的完整路径粘进【添加插件】**就能装，是给「不想碰命令行」的人最快的一条路。
  注意别写成「拖进去就能装」——拖入是本包提供的功能，第一次装还不存在（`ui-plugin-manager` 原版只收
  包名 / Git 地址 / 压缩包路径 / 本地绝对路径）；另外 `file-drag` 需要仓库里的 `tools/patch-desktop.mjs` 打补丁，
  只装 tgz 的人拿不到那八个组件之外的这一步。

## 5. 之后的开发节奏

fossil 仍是这个仓库的开发主线（提交历史、`fossil ui`、`fossil timeline`），git 只作为对外镜像：

```powershell
# 改完、验证完，先提交 fossil
fossil commit -m "3.11.0: ..."

# 再把同一个工作树同步到 git 并推送
git add -A
git commit -m "3.11.0: ..."
git push
```

两边各自维护提交历史，不做双向同步——工作树是唯一真源，改动不会丢。
