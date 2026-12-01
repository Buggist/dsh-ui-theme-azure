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

## 4. 发版闸门（先读这一节）

**Release 页是给用户的行动清单，不是提交日志。** 每多一条，用户就要多判断一次「我要不要更新」；
当里面出现「只改了个脚本提示」，这条信号就贬值了，之后真正重要的版本也会被滑过去。

### 4.1 什么时候 bump 版本号

| 位 | 什么变化才配动它 | 例子 |
|---|---|---|
| PATCH | **用户可见**的缺陷修复 | 按钮不出现、删除报错、启动崩溃 |
| MINOR | 向下兼容的新能力 | 新增一个组件 / 一个新的用户可见交互 |
| MAJOR | 不兼容改动 | 提高最低 DSH 版本、改了配置格式 |

`tools/`、CI、文档、测试、发版脚本的改动 → **不 bump、不发版**，只提交 + 记进 CHANGELOG 的 `## 未发布`。

### 4.2 什么时候建 GitHub Release

只有三种情况：

1. **新功能**（MINOR）——到里程碑就发；
2. **用户可见的 bug 修完**（PATCH）——但**攒批**：一次发布里放多条修复，不一条一发；
3. **安全 / 数据丢失** ——立即、单独发；这是唯一「不等」的例外。

一条判据：**release notes 里写不出「用户需要做什么」（更新 / 重打补丁 / 无需动作），这版就不该发。**

### 4.3 反面教材（2026-12-02）

一天内连发了 `3.11.2 / 3.11.5 / 3.11.6 / 3.11.7 / 3.11.8` 五个 Release，其中 **4 个对插件本体没有任何改动**
（只改补丁脚本 / 显示），而且其中 3 个是在修**自己刚引入的**问题。已被收敛：删掉 4 条 release 条目
（**tag 全部保留**），只留 `v3.10.2`（基线）与 `v3.11.8`（累计更新）。

> 教训一句话：**「提交完成」不等于「值得发布」。** 发版前先问「用户在什么场景会需要知道这一版」。

### 4.4 已经发多了怎么收

- 删 **release 条目**（`DELETE /repos/{owner}/{repo}/releases/{id}`），**不要删 tag** —— tag 是追溯用的；
- 把最新那条 release 的说明改写成「自上一个里程碑以来的累计更新」；
- 中间版本的 `docs/releases/<版本>.md` 保留，文件头注明「没有单独发 Release」。

## 5. 发版动作

### 打 tag 并推

```powershell
git tag -a v3.10.2 -m '3.10.2'
git push --tags
```

### 发 GitHub Release

说明写进 `docs/releases/<版本>.md`，和代码一起提交，然后：

```powershell
$env:GITHUB_TOKEN = 'ghp_...'          # 需要 repo + workflow；不想用环境变量就加 --token-file <文件>
node tools\make-release.mjs --title '3.11.8 · azure 蔚蓝组合包（九个开关，会话可删）'
```

脚本会建/更新 Release，并上传**两个附件**（可重复执行，同名附件先删后传）：

| 附件 | 来源 | 给谁 |
|---|---|---|
| `dsh-ui-theme-azure-<版本>.tgz` | `tools/release.mjs` 装配的自包含包 | 插件本体，必装 |
| `dsh-ui-theme-azure-<版本>-patch.zip` | `tools/make-patch-zip.mjs` 现打（`tools/` 五个文件 + `使用补丁.txt`） | 桌面壳补丁，给「拖出文件 / 删会话」用，**不 clone 仓库也能打** |

先 `--dry-run` 看解析出来的仓库 / tag / 说明 / 两个附件对不对。**tgz 必须是 `release.mjs` 装配出的自包含包**，
不是 `dists/` 里的组件包；**patch.zip 必须重新生成**（它嵌了版本号和当时的脚本内容），不要手拼。

说明里有两件事必须写清，别为了好看含糊掉：

- 这个 tgz 是**自包含**的，下载后**把它的完整路径粘进【添加插件】**就能装 —— 但**别写成「拖进去就能装」**：
  拖入是本包提供的功能，第一次装还不存在（`ui-plugin-manager` 原版只收包名 / Git 地址 / 压缩包路径 / 本地绝对路径）；
- **两个附件是两件事**：tgz 是插件本体，patch.zip 是可选补丁。用户很容易以为「要装两个插件」，
  说明里要直说 patch.zip 不用拖进插件管理器。

### 发 npm（拿到账号后）

`npm login` → `node tools\publish.mjs --dry-run` → `node tools\publish.mjs`
（只发一个包，组件已装在产物的 `node_modules/` 里）。注意 `npm pack` 会把当时的 `README.md` 打进包里，
所以改完文档再发；`dists/` 若长期没重打，先跑一次 `node tools\release.mjs <版本>` 让包内文档与外层一致。

## 6. 之后的开发节奏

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

## 7. 网络：`git push` 报 `Recv failure: Connection was reset`

**现象**：`git push` / `git ls-remote` 直接报 `Recv failure: Connection was reset` 或 `Failed to connect to github.com port 443`，
而 `Invoke-WebRequest https://api.github.com/...` 却正常。原因是**浏览器/系统走了代理（WinINET 设置），git 不走**，
直连 github.com 在这类网络下被重置。

**做法**（端口按本机代理实际值，常见 7890 / 7892）：

```powershell
git -c http.proxy=http://127.0.0.1:7892 -c http.version=HTTP/1.1 push origin main
```

查本机代理端口：

```powershell
(Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings').ProxyServer
```

**推之前先 fetch**：作者可能在网页上改过 README，直接 push 会被拒（`fetch first`）。
不要 `push --force`（会冲掉对方那次提交），按下面的顺序来：

```powershell
git -c http.proxy=... fetch origin main
git rebase FETCH_HEAD          # README 冲突时保住本地版本，网页那次改动通常已经在本地合并过
git -c http.proxy=... push origin main
```

`fetch first` 是常态而非异常：网页改文档是允许的，本地提交先 rebase 再推，两边内容都不丢。
