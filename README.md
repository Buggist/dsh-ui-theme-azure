# dsh-ui-theme-azure

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)
[![DSH](https://img.shields.io/badge/DeepSeek%20Harness-0.2.0--rc.2-5b6ef5.svg)](https://github.com/deepseek-ai/deepseek-harness)
[![Components](https://img.shields.io/badge/components-12%20switches-4176e6.svg)](./cordis.patch.yml)

> 作者本人：把两个月以来DSH使用中遇到的麻烦逐个解决掉，以插件的形式汇总发布。
> 自用为主，长期更新。接下来请看首席程序员大肥鱼的介绍。

> 开发说明：这个包的代码、测试与文档由 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 内的 AI Agent 在作者主导下完成——
> 需求与取舍由作者拍板，每项改动都由作者在真机上验收。写在这里是说明工作方式，不是署名。

给 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 桌面版准备的 azure 蓝 UI 组合包：
三个主题组件，加上九个桌面增强、显示修复、键位习惯与标签页整理。

一个组合包，十二行 Loader，**十二个独立开关**——关掉任意一行不影响其余，也随时可以再打开。

![主界面：浅蓝渐变的侧栏、白底会话区、淡蓝输入卡片](docs/screenshots/main-window.png)

## 装了什么

| 组件包 | 开关（Loader 行 id） | 分类 | 作用 |
|---|---|---|---|
| `dsh-ui-theme-azure-sidebar` | `ui-theme-azure-sidebar` | 主题 | 左侧栏浅蓝底色 + 竖向渐变 + Windows 顶栏条带 + 会话区卡片投影 |
| `dsh-ui-theme-azure-composer` | `ui-theme-azure-composer` | 主题 | 输入卡片淡蓝底色 + 外阴影（另有可选的顶边发丝线开关） |
| `dsh-ui-theme-azure-compact` | `ui-theme-azure-compact` | 主题 | 上下文用量气泡底部的「压缩上下文」按钮，等价于输入 `/compact` |
| `dsh-ui-theme-azure-image-menu` | `ui-theme-azure-image-menu` | 桌面修复 | 图片原图浏览：右键菜单（复制图片 / 复制文件路径 / 信息）+ 关闭按钮避让 Windows 标题栏 |
| `dsh-ui-theme-azure-plugin-drop` | `ui-theme-azure-plugin-drop` | 桌面增强 | 把 `.tgz` 拖进「添加插件」对话框；装同名插件时自动「卸载旧版 → 装新版」；顺手改写对话框里那句过时的「请先卸载再安装新版」 |
| `dsh-ui-theme-azure-plugin-uninstall` | `ui-theme-azure-plugin-uninstall` | 桌面增强 | 在「已安装」列表里、每个插件开关的左侧给一枚卸载按钮，确认框是 DSH 自己的 `Modal` |
| `dsh-ui-theme-azure-motion` | `ui-theme-azure-motion` | 显示修复 | 系统关掉「动画效果」时（`prefers-reduced-motion: reduce`），把「进行中」那个转圈重新挂上 |
| `dsh-ui-theme-azure-file-drag` | `ui-theme-azure-file-drag` | 桌面增强 | 把交付文件拖出 DSH：落到文件夹即同名静默落盘，落到浏览器/播放器即用它打开（需一次性桌面壳补丁） |
| `dsh-ui-theme-azure-session-delete` | `ui-theme-azure-session-delete` | 桌面增强 | 会话行里用红色垃圾桶取代「归档」：确认后先归档（行立刻消失、正在跑的工作先停），再把这个会话的日志目录从磁盘删掉（同一份桌面壳补丁） |
| `dsh-ui-theme-azure-send-keymap` | `ui-theme-azure-send-keymap` | 键位习惯 | Enter 换行、Ctrl/Cmd+Enter 发送；Shift+Enter 仍然换行。写长 prompt 时回车不再误发半截消息 |
| `dsh-ui-theme-azure-sidebar-tabs` | `ui-theme-azure-sidebar-tabs` | 标签页整理 | 右侧栏标签条右端一枚「关闭其它标签页」按钮（≥2 个标签才出现）；标签条空白处右键可「关闭其它 / 关闭全部」 |
| `dsh-ui-theme-azure-file-link-menu` | `ui-theme-azure-file-link-menu` | 桌面增强 | Agent 发来的文件链接可右键 → 菜单里有「在资源管理器中打开」（走 DSH 宿主自带的 reveal 能力，**不需要桌面壳补丁**） |

十二个组件彼此独立。主题三件套只写 CSS，关掉就完全回到 DSH 默认外观；九个非主题组件只依赖 DSH 的全局 `--dsw-*`
设计令牌、稳定的 `data-*` 钩子或类名后缀与桌面壳能力，不依赖任何主题组件。

## 界面

### 1. 更清晰的视觉分区

侧栏、会话区、输入区原来都是同一片白；现在用浅蓝渐变 + 白底会话卡片 + 淡蓝输入卡片分成三层，
眼睛不用再靠留白去猜边界。窗口顶部那条 Windows 原生按钮条带也被让了出来（不再和内容争地方）。

### 2. 上下文压缩，一个按钮

上下文用量气泡下面多了一个「压缩上下文」——点它等于在输入框里敲 `/compact`，不用记命令。

<img src="docs/screenshots/compact-button.png" width="330" alt="上下文已用的气泡，底部是压缩上下文按钮">

### 3. 插件包拖进去就能装

装好本包之后，把 `.tgz` 拖进【添加插件】对话框即可：输入框右侧会有一枚 `可拖入 .tgz` 提示，拖进去时弹出「松开即可填入安装路径」，
松手就把完整路径填好、「安装」按钮同时亮起。装同名插件时会自动「卸载旧版 → 装新版」，不用先手动卸。

> 这个能力由本包提供，所以**第一次装本包时用不了**——第一次请把 tgz 的完整路径粘进输入框（见[安装](#安装)）。

![把 .tgz 拖进添加插件对话框，路径自动填好](docs/screenshots/drop-in.gif)

### 4. 文件也能拖出去

会话里的交付卡片、正文里指向文件的链接都能直接拖出 DSH：拖到文件夹即同名静默落盘，
拖到浏览器/播放器就用它打开，拖动过程中跟着一枚带 `+` 的文件图标。

![把交付卡片拖到文件夹，同名文件直接落盘](docs/screenshots/drag-out.gif)

### 5. 会话删得掉

会话行里原来只有「归档」——归档既不释放磁盘，还要在「全部对话（显示已归档）」里继续躺着。
现在那个位置是一枚红色垃圾桶：点它弹 DSH 自己的确认框，确认后**先归档**（这一行立刻从列表消失、正在写这个日志的工作先停掉），
**再把这个会话的日志目录真删掉**。归档没有丢，它还在 `···` 菜单和 `Ctrl+Shift+A` 里。

确认框里 **Enter = 删除、Esc = 取消**（删除按钮是实心红，跟「取消」分层），不必去够鼠标。

> 这是全项目唯一会删用户数据的组件，所以：确认框里写明不可恢复；主进程那段代码带三重校验（id 形状、目录名就是该 id、
> 目录里必须有 `session.v*.jsonl`）；`test/session-delete-patch.mjs` 会把它真跑一遍（含越界 id、坏 id、非会话目录）。

### 6. 其它显示修复

| 项 | 之前 | 现在 |
|---|---|---|
| 上下文用量显示 | 气泡贴边、文字与按钮挤在一起 | 用量、明细、操作各占一行，深色浅色都不发灰 |
| 图片查看（原图） | 右键毫无反应；关闭按钮被 Windows 窗口按钮盖住 | 右键菜单（复制图片 / 复制文件路径 / 信息）；关闭按钮下移避让 |
| 动效 | 系统关掉「动画效果」时，「进行中」的转圈是静止的，看着像卡死 | 只把那一处转圈挂回来，其余动效仍遵循系统设置 |

| 图片浏览右键菜单 | 关闭按钮避开窗口按钮 |
|---|---|
| ![图片右键菜单](docs/screenshots/image-menu.png) | ![关闭按钮避让标题栏](docs/screenshots/lightbox-close.png) |

深色主题下同样处理（[深色·右键菜单](docs/screenshots/image-menu-dark.png)）。

### 7. 右侧栏标签一键整理

右侧栏标签越积越多时，标签条最右端（最后一个标签之后、「＋」按钮之前）多一枚小 ✕：

- 点击 → 除了当前激活的那个标签，其余全部关闭；
- 标签条空白处右键 → 「关闭其它标签页 / 关闭全部标签页」（全部关闭埋在这里，两步更安全）；
- 只有 1 个标签时按钮不出现；都关不掉（比如只剩「开始」页）时右键菜单不弹；
- 关标签走 DSH 自己的关闭路径，不弹二次确认；分屏时每个面板各管自己的标签条。

### 8. 文件链接能右键

Agent 发来的文件链接（正文里的文件链接、行内代码里的文件提及、交付文件卡片、已修改文件行）上右键，
菜单里多一项「在资源管理器中打开」：

- 走的是 DSH 宿主自带的 `session.openWorkspacePath({ action: "reveal" })`——和交付卡片「显示文件位置」同一条路，
  **不需要重打桌面壳补丁**；
- 链接里是相对路径时按当前会话的工作目录补成绝对路径；
- 解析不出路径、或宿主不支持时，不弹菜单、也不吞掉原生右键；输入区里的 `@` 文件引用不接管。

## 安装

前置：**DeepSeek Harness 桌面版**（在 0.2.0-rc.2 上验证过）。主题三件套只改样式，Web 版里同样生效；
九个非主题组件里，`image-menu` / `plugin-drop` / `plugin-uninstall` / `file-drag` / `session-delete` 依赖桌面壳，
`file-link-menu` 用宿主自带的「在资源管理器中显示」能力（桌面版），`motion` 只写 CSS、`send-keymap` 只处理键盘事件、
`sidebar-tabs` 只操作标签条 DOM（这三者在 Web 版里也有效）。

### 第一次装：把 tgz 的完整路径粘进去

**原版 DSH 的【添加插件】只认包名、Git 地址、压缩包路径和本地绝对路径，它自己不支持拖拽** ——
「拖进来就装」是这个组合包装好**之后**才有的便利。所以第一次请走粘贴：

1. 从 [Releases](https://github.com/buggist/dsh-ui-theme-azure/releases) 下载 `dsh-ui-theme-azure-<版本>.tgz`；
   （同一页还挂着一个 `...-patch.zip`，那是**可选的桌面壳补丁**，装完插件再解压跑它，见下一节；
   它**不是**第二个插件，不要拖进插件管理器。）
2. 打开【插件】→【添加插件】，把 **tgz 的完整路径**粘进输入框：

   ```
   C:\Users\you\Downloads\dsh-ui-theme-azure-3.13.0.tgz
   ```

   这是**文件**路径，不要加 `file:` 前缀（`file:` 只在「装一个目录」时才需要，见下一节）；
3. 点「安装」；**首次安装**要完全退出 DSH 再重新打开——新增的 Loader 行、以及客户端模块的解析位置，只有重启才会重扫。
   **只更新已装过的同名包**时 DSH 会热重载客户端模块，通常装完当场生效（3.11.3 更新垃圾桶时实测如此），但重启总归最稳。
   **不重启的最坏表现是「插件在跑、按钮和样式却不见了，也没有任何报错」**——这不是装坏了，重启即可；
4. `file-drag` 和 `session-delete` 还要给桌面壳打一次补丁（Windows；用 Release 页的 patch.zip，
   或仓库里的脚本，见下）；
5. 装好之后打开本组合包详情页，「包含的组件」里应该有十二行、都在运行。已有旧版时会自动
   「卸载旧版 → 装新版」，不用手动卸。

### 之后装别的插件包：拖进去就行

本包装好之后（`plugin-drop` 在跑），【添加插件】的输入框右侧会多一枚 `可拖入 .tgz` 的小字，
窗口任意位置都收 `.tgz` / `.tar.gz` 拖入：松手把路径填好、「安装」按钮同时亮起。上面动图里演示的就是这一步。

### 桌面壳补丁（`file-drag` 需要）

两种拿法，**用哪个都行**：

**A. 不装 git（推荐给只下安装包的人）**：从 [Releases](https://github.com/buggist/dsh-ui-theme-azure/releases)
下载同版本的 `dsh-ui-theme-azure-<版本>-patch.zip` → 解压 → **DSH 完全退出**后双击
`tools\patch-all.bat`。里面还有一份 `使用补丁.txt`。

**B. 跟着仓库走**：

```powershell
git clone https://github.com/buggist/dsh-ui-theme-azure.git
cd dsh-ui-theme-azure
node tools\patch-desktop.mjs status   # 先看当前状态
node tools\patch-desktop.mjs apply    # 需要时打补丁；restore 是还原（DSH 需完全退出）
```

**装在哪都行，脚本自己找**：`patch-desktop.mjs` 不写死任何路径，按这个顺序定位 `app.asar` ——
① 环境变量 `DSH_ASAR` / `DSH_INSTALL_DIR`；② 上次 `patch-all.bat` 记住的位置（`%LOCALAPPDATA%\DSHAzurePatch`）；
③ **正在运行的 DSH 进程**的 exe 目录；④ 常见安装位置；⑤ 都没有就报错并告诉你用 `-InstallDir` 指定。
`patch-all.bat` 走的是同一套逻辑，找不到时它会参数化报错，不会猜一个路径去改。

**脚本不碰你的进程**：检测到 DSH 还在跑，它只提示「从托盘退出，然后按回车」，复查确认真的退干净了才动 `app.asar`；
退不干净就停下报错。**它不会强杀 DSH，也不会替你重新打开 DSH**（打完只提示「可以打开了」；
想让它顺手打开就加 `-Restart`）。

> 只有 `file-drag`（把文件拖出 DSH）和 `session-delete`（删会话）需要这一步：它们靠 preload 桥接桌面壳的能力，
> 而那段桥要打进 `app.asar`。其余十个组件不需要补丁（`file-link-menu` 用的是宿主已有能力）。补丁脚本随仓库走、不随 tgz 走；DSH 升级后重新 `status` 一次。

这个 tgz 是**自包含**的：十二个组件就装在包里（`node_modules/` + `bundledDependencies`），
安装时 pnpm 只用包内副本，不联网、不查 registry。

> **为什么以前装不上**：组合包对组件的依赖如果写成 `file:...`，pnpm 会按**安装方**目录去解析，
> 于是 `ENOENT ...\profiles\desktop\dists\xxx.tgz`——单个 tgz 分发因此不可能。
> 这个坑现在由发版脚本消除：`tools/release.mjs` 打包时把十二个组件塞进包里、依赖改写成版本号并加
> `bundledDependencies`。而 DSH 的 Loader 恰好按**补丁文件所在目录**解析插件名
> （`vendor/include`：`ctx.baseUrl = new URL('.', 补丁文件)`），所以十二行从组合包目录出发就能命中包内组件。

### 从源码安装（改代码时用）

```powershell
git clone https://github.com/buggist/dsh-ui-theme-azure.git
```

然后【添加插件】里粘贴**这个 clone 目录的绝对路径，并保留前面的 `file:` 前缀**：

```
file:C:\Users\you\dsh-ui-theme-azure
```

两点要注意：**`file:` 前缀不能省**（不带前缀时 pnpm 只做 `link:` 链接，不装组件依赖）；
`git pull` 之后要在插件页卸载再装一次（组件版本钉在 `dists/` 的 tarball 名里）。

### npm（发布后）

`node tools/publish.mjs` 发的也是这个自包含产物——只需要发**一个**包，
组件已经装在它的 `node_modules/` 里，npm 上不需要存在任何组件包。发布之后安装就是
【添加插件】里粘一个名字。

## 每个组件在做什么

### 主题三件套

`sidebar` 只给左侧栏那一片刷底色与渐变，并给 Windows 顶部留出原生标题栏条带的位置；`composer` 给输入卡片换淡蓝底
外加一层柔和外阴影（新会话首屏 `data-phase="hero"` 与已有会话 `data-phase="active"` 都覆盖）；`compact` 在上下文用量气泡
底部加一枚「压缩上下文」按钮，点它等于输入 `/compact`。

三个组件都只写样式，不碰 DOM 结构，所以主题升级时最不容易出问题。

### `image-menu`：桌面图片浏览修复

DSH 桌面壳（Electron）**没有默认右键菜单**——主进程里那段 `webContents.on("context-menu")` 只对「可编辑区」和
「有选中文字」建菜单，图片命中的是空分支。结果就是点开原图后右键毫无反应，也没法把图复制出来。

本组件右键**任意内容图片**（小于 16×16 的图标不算）弹出菜单：

- **复制图片**：取原图字节（DSH 的图片统一走同源 `…/api/file?path=<绝对路径>`），PNG 直传，JPEG/WebP/SVG 按原始像素重编码成 PNG——Chromium 的 `ClipboardItem` 只可靠支持 `image/png`；
- **复制文件路径 / 复制图片地址**；
- 顶部一行显示 `宽 × 高 · 格式 · 体积`；
- Esc 只关菜单、不关图片；`Tab` / `↑↓` 移动，`Enter` 执行；
- 只接管桌面壳（靠 `<html data-platform>` 判定，这个属性只有桌面壳 preload 会写），浏览器里保留原生右键菜单。

另外一条 CSS 把原图浏览层的关闭按钮下移，避开 `titleBarOverlay` 顶部的原生窗口按钮。选择器刻意收得很窄
（必须是「对话框的直接子按钮」且类名含 `_close`），避免误伤其它弹窗。

> 如果将来 DSH 原生补上了图片右键菜单（`webContents.copyImageAt`），**请关掉这一行**：
> 页面里的 `preventDefault` 会吞掉主进程的 `context-menu` 事件，两者不能同时开。

### `plugin-drop`：把 `.tgz` 拖进安装对话框

安装对话框原本只接受手输路径。桌面壳 preload 已经提供了 `window.__DSH_HOST_PATHS__.pathFor(file)`，本组件把这条能力接到对话框上：

- 把 `.tgz` / `.tar.gz` 拖到窗口任意位置松手，路径自动填入，然后照常点「安装」；
- 输入框右侧常驻一枚 `可拖入 .tgz` 的小字，说明这个框还能收拖入的文件（框里有内容时淡出）；
- 拖动经过时出现「松开即可填入安装路径」的提示；
- 这个 tgz 对应的插件**已经装过**时，点「安装」会自动先卸载旧版再装新版，提示条显示「检测到已安装 x.y.z，正在卸载旧版…」；
- **不自动安装**：只填路径，安装仍由你点确认——安装是代码执行，不能被一次误拖触发；
- 失败可见：扩展名不符、拿不到路径，都在徽章位置显示一句短原因，详情写进 `localStorage` 的 `dsh:plugin-drop:diag`。

### `plugin-uninstall`：在列表里直接卸载

把「卸载」从详情页提到「已安装」列表：每个插件开关的左侧一枚与详情页完全相同的按钮，确认框是 DSH 自己的 `Modal`
（不是仿造的对话框）。

### `motion`：把「进行中」的转圈找回来

如果你的 Windows 关了「动画效果」（`设置 → 辅助功能 → 视觉效果 → 动画效果`），Chromium 会报告
`prefers-reduced-motion: reduce`，而 DSH 会按无障碍规范把 `StateDot` 的转圈停掉——于是会话正在处理时，旁边那个小圆圈
静止不动，看着像卡死。

这一行**只在 `reduce` 分支里**把那个转圈挂回来：

- 不复用 DSH 的 `@keyframes`（名字带构建哈希，每版都会变），自己定义 `az-state-dot-spin` / `az-state-dot-dash`，只依赖 `_spinnerMotion` / `_spinnerArc` 这两个稳定后缀；
- 选择器全部包在 `@media (prefers-reduced-motion: reduce)` 里，正常机器上完全不产生效果；
- 其它动效仍然遵循系统设置。

### `file-drag`：把交付文件拖出 DSH

默认情况下 DSH 只能「拖文件进来」，拖不出去。本组件让交付卡片和正文里的文件链接都能拖：

- 拖到**文件夹**：同名静默落盘（不弹保存框，重名自动加序号）；
- 拖到**浏览器 / 播放器**：用那个程序打开；
- 拖出时不会再误触发输入区的「拖到此处添加」覆盖层，并带上文件图标。

需要桌面壳补丁（`tools/patch-desktop.mjs`）——Electron 默认会拦掉页面发起的外部拖拽。

### `session-delete`：会话删得掉

DSH 只给会话「归档」，归档不动磁盘、也还得在筛选里继续看到。这个组件把会话行里那颗归档按钮换成红色垃圾桶：

- 点击 → DSH 自己的 `Modal` 二次确认（写明不可恢复、以及要删的目录形状）；
- 确认 → 先 `workspaces.archiveSession(id, { stopActivity: true })`：这一行立刻从列表消失，正在写这个日志的工作先停；
- 然后 → `window.__DSH_SESSION_DELETE__.remove(id)` 把 `<DSH_HOME>/sessions/<项目>/<会话 id>/` 真删；
- 拿不到这个桥（没打补丁）时按钮置灰、确认框里直接写清要跑哪条命令，不做「点了没反应」的按钮；
- 失败可见：归档被拒、目录被占用、通道缺失，都会弹提示条并写进 `localStorage` 的 `dsh:session-delete:diag`。

归档没有消失：`···` 菜单里的「归档会话」和 `Ctrl+Shift+A` 都还在。想两者都留在行内，把本组件的插入位置从「替换」改成「并列」即可。

### `sidebar-tabs`：右侧栏标签页一键整理

右侧栏的标签越开越多时，不必再逐个去点 ✕：

- **标签条最右端**（最后一个标签之后、「＋」之前）多一枚小 ✕ 按钮，只有 ≥2 个标签时才出现；
- 点击它 → 保留当前激活的标签，其余全部关闭；走的是每个标签自己的关闭按钮（DSH 自己的关闭路径），不弹确认框；
- 在**标签条空白处右键** → 菜单「关闭其它标签页 / 关闭全部标签页」——全部关闭放在右键里，两步更安全；
- 关不掉的情况（例如只剩唯一的「开始」页）不弹空菜单；分屏时每个面板的标签条各自独立；
- 锚点是 dockkit 的 `data-dockkit-*` 属性，不依赖构建哈希类名；关掉这一行就完全撤掉按钮、菜单和样式。

### `file-link-menu`：文件链接右键「在资源管理器中打开」

Agent 发来的文件链接现在可以右键：

- 正文里的文件链接、行内代码里的文件提及、交付文件卡片、已修改文件行都能右键；
- 菜单里是「在资源管理器中打开」——调用 DSH 宿主自带的 `session.openWorkspacePath({ action: "reveal" })`，
  和交付卡片「显示文件位置」走同一条路（Windows 上是 `explorer /select,<路径>`），**不需要桌面壳补丁**；
- 链接里是相对路径时，用当前会话的 cwd 补成绝对路径；`dsh-resource://`、`/api/file?path=`、`file:///` 也能解；
- 解析不出路径或宿主不支持时，不弹菜单、也不吞掉原生右键；输入区里的 `@` 文件引用不接管。

## 开关怎么用

- 关掉某个组件 = 该组件那条 Loader 行被禁用 → 它的浏览器端 bundle 不再加载 → 样式/按钮/菜单随之消失；
- 十二行全关，本组合包仍在（随时能再打开），页面上没有任何改动；
- 开关状态写进 profile 的 `cordis.patch.yml`（按行 id 记 `disabled`），和 DSH 自带组合包是同一套机制。

## 兼容性与已知边界

| 事项 | 现状 |
|---|---|
| DSH 版本 | 在 0.2.0-rc.2 桌面版验证。DSH 升级后请先看详情页十二行是否都在运行 |
| 类名依赖 | 组件靠「类名后缀」匹配（如 `_composerSeat`、`_spinnerMotion`），构建哈希会变但后缀稳定。若某次升级后某行失效，多半是后缀变了——见 [DEVELOPMENT.md](DEVELOPMENT.md) 的排查步骤 |
| 平台 | 主题三件套跨平台；`image-menu` 的关闭按钮避让、`file-drag` 的拖出、`plugin-drop` 的拖入只在 Windows 桌面壳上验证过 |
| 剪贴板 | 浏览器只能写**位图**：复制图片后在资源管理器里 `Ctrl+V` 不会生成文件；GIF/WebP 动图只取首帧 |
| 跨域图片 | 外链图没有 CORS 时取不到原始字节，会退回「按屏幕像素重绘」 |
| 桌面壳补丁 | 只能等长就地改写 `app.asar`（重建会破坏 4 字节对齐，DSH 起不来）；DSH 每次升级都会覆盖补丁，升级后需重跑 `status` |

## 开发

架构、DSH 内部契约、八个踩过的坑、测试与发版流程都在 **[DEVELOPMENT.md](DEVELOPMENT.md)**。
变更记录在 **[CHANGELOG.md](CHANGELOG.md)**，每条都写了现象、原因、做法和验证方式。

```powershell
# 语法自检（PowerShell 不会替你展开通配符）
Get-ChildItem components\*\lib\client.js | ForEach-Object { node --check $_.FullName }

# 浏览器 harness（需要 CHROME_BIN）
$env:CHROME_BIN="...\chrome-headless-shell.exe"
node test\run-harness.mjs harness-composer.html components\composer\lib\client.js

# 发版与发布
node tools\release.mjs 3.13.0      # 对齐版本 + 打组件 tarball + 打组合包
node tools\publish.mjs --dry-run   # 检查 npm 发布是否就绪（不发）

# 重生成 README 预览图
node tools\capture-previews.mjs
```

## 许可

[MIT](./LICENSE) © 2026 zihe liu
