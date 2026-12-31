# 变更记录

按版本从新到旧。当前版本号见 [`package.json`](./package.json)。

每条都写了「现象 / 原因 / 做法 / 怎么验证的」：这个插件大量依赖 DSH 内部的类名后缀与 `data-*` 属性，
改动背后的原因往往比改动本身更重要——DSH 一升级，先看这里能省掉重新调查的时间。

版本号规则：三个主题组件、九个非主题组件与组合包共用同一个版本号，由 `node tools/release.mjs <版本>` 一起对齐。

**发版闸门**（详见 [`docs/PUBLISH.md`](./docs/PUBLISH.md) 第 4 节）：版本号只在**用户可见**的变化时才动；
`tools/`、CI、文档、测试的改动**不 bump、不发版**，先记进下面的 `## 未发布`，攒到有值得通知用户的变化再结版。
一条判据：release notes 里写不出「用户需要做什么」，这版就不该发。

---

## 3.13.0 新增：右侧栏标签「关闭其它」+ 文件链接右键「在资源管理器中打开」

现象（用户提的两个需求）：

1. 右侧栏文件 / 页面标签越积越多，只能逐个点 ✕；
2. Agent 发来的文件链接只能左键打开，想在资源管理器里定位到那个文件，缺一个右键入口。

做法（两个新组件，各自独立开关，合并在这一版）：

### 第十一个组件 `sidebar-tabs`：标签页整理

- 在标签条最右端（标签容器之后、「＋」之前）插一枚自己的小 ✕（1px 分隔线 + 14px 图标，和标签上的 ✕ 同视觉）；
  **只在 ≥2 个标签时出现**，静止半透明、鼠标移进标签条才完全显形；
- 点击 → 只保留当前激活标签，其余全部关闭：走的是 DSH **自己的**关闭路径（点每个标签的
  `[data-dockkit-tab-close]`），所以持久化 / 预览清理都照常发生；不弹确认框；
- 标签条空白处右键 → 菜单「关闭其它标签页 / 关闭全部标签页」（全部关闭埋在这里，两步更安全）；
  只剩关不掉的标签（例如唯一的「开始」页）时菜单不弹、也不吞右键；
- **步骤**：每关一个标签 React 都会重渲染，所以关一个是「重新查询 → 关下一个」，标签数连续两次不降就停手；
- 锚点只用 dockkit 露出来的 `data-dockkit-strip` / `-strip-tabs` / `-tab` / `-tab-close` / `-add-tab` / `-strip-fill`，
  不用构建哈希类名；分屏时每个面板的标签条各自独立。诊断在 `localStorage` 的 `dsh:sidebar-tabs:diag`。

### 第十二个组件 `file-link-menu`：文件链接右键

- 认得的文件链接：正文里的文件链接（`button[class*="fileLink"]`）、行内代码里的文件提及
  （`button[class*="fileMention"]`，`title` 是路径）、交付文件卡片 `[data-presented-file]`、
  已修改文件行 `[data-review-file]`、普通 `<a href>`（`file:///`、`/api/file?path=`、`dsh-resource://`、绝对路径）；
- 右键 → 小菜单「在资源管理器中打开」：**调用 DSH 宿主自带的** `session.openWorkspacePath({ path, action: "reveal" })`
  （和交付卡片「显示文件位置」同一条路），因此**不需要重打 app.asar 补丁、也不新增 IPC 通道**；
- 链接里是相对路径时，用当前会话的 cwd（`ctx.sessions`）补成绝对路径（宿主只认绝对路径）；
- 解析不出路径、或宿主不支持 reveal 时，不弹菜单、不 preventDefault（放行原生右键）；
- 输入区（contenteditable）里的 `@` 文件引用（`data-ref-chip`）不接管。诊断在 `dsh:file-link-menu:diag`。

验证：

- `test/harness-sidebar-tabs.html`（真浏览器 + 假 dockkit 标签条）：28 项全过 —— 按钮出现条件 / 位置 / 只留激活标签 /
  右键菜单两项 / 「关闭全部」/ 关不掉时放行 / 标签与按钮上右键不接管 / Escape / 卸载；
- `test/harness-file-link-menu.html`（真浏览器 + 假宿主）：37 项全过 —— 六种链接形态的路径解析、
  相对路径按 cwd 补全、`openWorkspacePath` 入参、失败文案与可用性恢复、`@` 引用与输入区豁免、贴边、卸载；
- `node test/client-modules.mjs`：12 个组件的客户端半都能作为插件加载。

安装：两个新组件 = 新增两行 Loader，**装完要完全退出 DSH 再打开**；不需要重打桌面壳补丁。

---

## 3.12.0 新增：第十个组件 `send-keymap` —— Enter 换行、Ctrl+Enter 发送

现象（用户提的）：DSH 沿用「Enter 发送 / Shift+Enter 换行」。写长 prompt 时 Enter 太容易误触，
一发就是半截消息；而**换行**才是高频动作，却被压在组合键上。所以把两者换回来。

做法（不动宿主代码、不碰 DOM 结构）：

- 在 **window 捕获阶段**拦 `keydown`，比 Lexical 挂在编辑器上的监听更早；
- **纯 Enter**：`preventDefault + stopPropagation`，然后给编辑器**重放一个 `shiftKey:true` 的 Enter** ——
  走 DSH 自己的「插入换行」代码路径，编辑器状态与撤销栈都一致（不是自己往 DOM 里塞 `<br>`）；
- **Ctrl/Cmd+Enter**：阻止默认，直接点那颗「发送消息 / 排队发送 / 插话发送」按钮 —— 与手点同一条路径；
- Shift+Enter（本来就换行）、Alt+Enter（宿主行为）原样保留。

三条边界：

1. **输入法**：`isComposing` 或 `keyCode === 229`（中文候选词确认那一下）一律放过；
2. **候选弹窗**：`/ 指令`、`@ 文件` 展开时编辑器带 `aria-activedescendant`，回车是「选中」，此时不接管；
3. **找不到发送按钮就不是会话输入框**（例如重命名输入框），原样不动。

关掉这一行即回到 DSH 原生键位，不留残余。诊断在 `localStorage` 的 `dsh:send-keymap:diag`。

同时把 README 里那条「工作步骤展示」的个人偏好提示删掉了 —— 那是用户的个人设置，与插件无关，不该出现在给下载者看的文档里。

---

## 未发布

- **Release 多挂一个补丁附件**：新增 `tools/make-patch-zip.mjs`，把桌面壳补丁打成
  `dsh-ui-theme-azure-<版本>-patch.zip`（`tools/` 五个文件 + `使用补丁.txt`，约 45 KB）；
  `tools/make-release.mjs` 现在支持多附件（`--asset` 可重复），默认一次上传 tgz + patch.zip。
  这样**不 clone 仓库的人也能用上「拖出文件」「删会话」**——之前这两个功能只在仓库里，下载安装包的人拿不到。
  已把该附件补传到 `v3.11.8`。
- 发版制度落地：新增 `docs/PUBLISH.md` 第 4 节「发版闸门」（版本号语义、release 条件、发多了怎么收），
  本文件新增 `## 未发布` 段落；同时收敛了 2026-12-02 一天内发出的 5 个 `3.11.x` Release ——
  删掉 `v3.11.2 / v3.11.5 / v3.11.6 / v3.11.7` 四条 release 条目（**tag 全部保留**），
  只留 `v3.10.2`（基线）与 `v3.11.8`（说明改写为「自 3.10.2 以来的累计更新」）。
- 无插件代码改动。

---

## 3.11.8 修复：补丁脚本的中文输出乱码（`鏂扮増鍒犻櫎…`）

现象（用户截图报的）：`patch-all.bat` 跑完，**补丁其实成功了**（`drag=1 sdel=1`、`自检通过`），
但中间几行中文变成「鏂扮増鍒犻櫎琛ヤ竵灏卞湴淇澶嶁€︽棫 533 瀛楄妭」这种乱码。

原因：那些乱码行来自 **node**（`patch-desktop.mjs` 的 stdout），而 `azure-patch.ps1` 原来用
`& $node ... | ForEach-Object { Say $_ }` 把它的输出接进管道。**node 的输出永远是 UTF-8**，
PowerShell 5.1 在中文 Windows 的 cmd 里按 **936（GBK）** 解码原生命令的管道输出，于是整段中文错位。
脚本自己 `Say` 的行（`DSH 当前没在运行。`、`-- 打补丁 --`）是 PowerShell 自己写的，所以它们没乱。

做法：新增 `Invoke-Node` —— 用 `Start-Process -RedirectStandardOutput` 把 node 输出落到临时文件，
再用 `[IO.File]::ReadAllText(路径, UTF8)` 读回来逐行 `Say`。**读写两头都显式指定 UTF-8，和代码页彻底无关**，
不需要 `chcp 65001`（那会把整个控制台切走，反而可能影响别的工具）。
四处调用（status / apply 成功 / 回滚用的 restore / 主流程 restore）都换成它，退出码取 `$proc.ExitCode`。

验证（副本安装目录）：

| 场景 | 结果 |
|---|---|
| `Status`（副本） | ✅ `状态: 已打补丁（拖出 + 删除会话）` 等 node 输出的中文全部正常 |
| `Apply`（副本，通道已齐） | ✅ 正常走「无需再打」分支，退出码正确 |
| `Restore`（副本，无备份） | ✅ 正确报错「没有备份文件，无法还原」，退出码非 0 |
| `ps1` 解析 / BOM | ✅ 解析通过，BOM 在位 |

> 这一版**只改显示**：补丁效果与 3.11.7 完全一致，已经打好的机器**不用重跑**。

---

## 3.11.7 行为：补丁脚本不再强杀 DSH，也不再替你启动它

现象（用户提的）：跑补丁脚本时被**连带关掉了 DSH**，问能不能把「启动 DSH」这个动作交回给用户。

原因：`azure-patch.ps1` 的 `Stop-Dsh` 会**最多等 90 秒，等不到就 `Stop-Process -Force`**，打完再自动 `Start-Process`
把 DSH 拉起来。两个动作都替用户做了决定：强杀可能丢掉正在跑的工作 / 没保存的草稿；自动启动则把「什么时候开 DSH」也接管了。

做法（用户选的方案 C）：

- **删掉强杀**：`Wait-DshClosed` 只在 DSH 还在运行时提示「从托盘菜单退出，然后回到窗口按回车」，
  按完回车复查进程，确认真的没了才继续；还在就**报错退出、一个字节都不改**。`-Force` 参数一并删除。
- **默认不启动**：打完补丁只提示「现在可以自己打开 DSH 了」；想自动开就加 `-Restart`（新参数）。
  还原同理（提示语换成「已还原成原版」）。
- 没有改动时（通道已齐 / 本来就没补丁）直接返回，不再多打一句「重开 DSH」。
- `patch-all.bat` / `restore-all.bat` 的提示同步改成「本窗口**不会**结束 DSH；也不会重开」。
- README 的补丁章节补上这条约定。

为什么这样更好：**强杀是不可逆动作，启动不是。**「关 / 开 DSH」对用户是家常便饭，把决定权交回用户，
代价从「可能丢工作」降到「多按一次回车」；需要一条命令到底的人仍然用 `-Restart`。

验证（副本安装目录，未碰真机文件）：

| 场景 | 结果 |
|---|---|
| DSH 正在运行 → `Apply`（喂空回车） | ✅ 提示退出 → 按回车 → 复查 → 报错「还在运行，什么都没改」；DSH 进程数 6 → 6，副本 asar 哈希未变 |
| DSH 没在运行 → `Apply`（副本） | ✅ 正常打补丁 + 自检 `drag=1 sdel=1`，**没有**启动任何进程 |
| `Restore`（副本） | ✅ 还原 + 自检通过，提示「已还原成原版」，**没有**启动任何进程 |
| `ps1` 语法解析 / BOM | ✅ 解析通过，UTF-8 BOM 在位 |

> 插件代码与 3.11.6 完全相同，tgz 不用重装。

---

## 3.11.6 可移植：补丁脚本不再写死 DSH 的安装路径

现象（用户问的）：补丁脚本里是不是硬编码了 DSH 路径？——是的，确实写死了，而且不止一处：

| 位置 | 原来 | 问题 |
|---|---|---|
| `tools/patch-desktop.mjs` | `const DEFAULT_ASAR = "C:\\temp\\Deeseek Agent\\resources\\app.asar"` | 换台机器 / 换安装位置，`apply` 直接改错文件或报 ENOENT |
| 同上 `assertDshClosed()` | 拿 `DEFAULT_ASAR` 判断「是否指向副本」 | 同上，判断依据本身写死 |
| `tools/azure-patch.ps1` | 候选目录第一档就是 `C:\temp\Deeseek Agent` | 别处的安装被排到最后，甚至找不到 |
| 同上 `Find-Node` | 第二候选是 `C:\Programming\nodejs\node.exe` | 这是本机特定位置 |
| `tools/inspect-asar.mjs` | 默认参数同上 | 调试工具也要能指别处 |

`azure-patch.ps1` 本来就会从**运行中的进程**推安装目录并缓存，所以走 `.bat` 的路径大致能用；
但只要有人按 README 直接 `node tools\patch-desktop.mjs apply`，就落到写死的那个路径上。

做法（两个脚本都改成**按可信度探测**，一个硬编码的「默认」都不留）：

1. `patch-desktop.mjs` 新增 `resolveAsar()`：
   ① 环境变量 `DSH_ASAR`（`azure-patch.ps1` 与测试就是这么传的）→ ② `DSH_INSTALL_DIR` →
   ③ `%LOCALAPPDATA%\DSHAzurePatch\install-dir.txt`（ps1 记的缓存，两脚本共用）→
   ④ **正在运行的 DSH 进程的 exe 目录**（用 PowerShell 读 `Get-Process ... Path`）→
   ⑤ 常见安装位置（`%LOCALAPPDATA%\Programs\@deepseek-ai\dsh-desktop`、`Program Files\...`、
   `%LOCALAPPDATA%\Programs\DeepSeek Harness` 等）→ ⑥ 历史位置 `C:\temp\Deeseek Agent` 兜底；
   全都没命中就**报错并说明怎么指定**（`DSH_ASAR` / `DSH_INSTALL_DIR` / `patch-all.bat -InstallDir`）。
2. 占用检查改成「**比对运行进程推出来的 asar**」：只有目标正是正在运行的那一份才拦，
   指向副本（自测、离线修复）时放行——不再依赖写死的路径。
3. `azure-patch.ps1`：
   - `Find-Node` 改为 PATH → **DSH 自带运行时**（`~\.dsh\dsh-runtimes\*\dependencies\node\node.exe`，
     没装 Node.js 的机器靠它）→ 常见安装位置 → 本机历史位置兜底；
   - 安装目录新增**注册表探测**（`Uninstall\*` 里 DisplayName 含 `DeepSeek|dsh` 的 `InstallLocation` / `DisplayIcon`），
     `C:\temp\Deeseek Agent` 降为最后一档；
   - `Test-Channels` 现在能识别 `sdel=old`（旧版删除补丁）：只有标记在、代码却用 `require` 时**不再算「已打补丁」**，
     否则 `apply` 会被「已存在」挡住，坏补丁永远修不掉；
   - 检测到旧版时会明说「本次 apply 会就地换掉它」。
4. `inspect-asar.mjs` 去掉默认路径，改为「参数或 `DSH_ASAR`，都没有就报错」。
5. `README.md` / `DEVELOPMENT.md` 写清探测顺序，并明确「不要在里面写死 DSH 的安装路径」。

验证：

| 场景 | 结果 |
|---|---|
| 不带任何环境变量跑 `node tools\patch-desktop.mjs status`（DSH 正在运行） | ✅ 从进程推出 `C:\temp\Deeseek Agent\resources\app.asar` |
| `patch-all.bat` 链路：`-Action Status`（无 `-InstallDir`） | ✅ 同样自动解析，字节自检报 `drag=1 sdel=old` 并提示会修复 |
| 端到端（副本安装目录 + `-ProcessName NoSuchProcessXYZ -NoRestart`）：`Apply` | ✅ `旧版删除补丁就地修复 533→467 字节`，打完之后 `drag=1 sdel=1`，自检通过 |
| 同一副本再 `status` | ✅ 「已打补丁（拖出 + 删除会话）」 |
| 缓存文件 | ✅ 测试后已还原为真实安装目录 |

> 插件代码与 3.11.5 **完全相同**，tgz 装不装都行；要更新的是仓库里的 `tools/`。

---

## 3.11.5 修复：删除时报 `No handler registered for 'dsh-ext:sdel'`（ESM 里没有 `require`）

现象（用户报的）：回车终于生效了，但会话删不掉，确认框不退出并显示
`Error invoking remote method 'dsh-ext:sdel': Error: No handler registered for 'dsh-ext:sdel'`。

原因：DSH 的 `lib/main.js` 是 **ESM**（`package.json` 里 `"type": "module"`），模块作用域里**没有 `require`**。
我们注入的主进程代码第一句是 `const F=require("fs")` → 求值时抛 `ReferenceError: require is not defined`
→ 被这段代码自己的 `try{...}catch{}` 吞掉 → **`ipcMain.handle("dsh-ext:sdel")` 从未注册**。
preload 那半（`exposeInMainWorld("__DSH_SESSION_DELETE__")`）是 CJS，`require("electron")` 正常，
所以页面上桥是有的、按钮也正常，只有主进程缺 handler —— 报错文案就是这么来的。

对比：拖出补丁（`ipcMain.on("dsh-ext:start-drag")`）只用 `ipcMain` / `nativeImage` 这两个**已 import** 的绑定，
所以它一直好用。区别就在「有没有用 `require`」。

为什么测试没抓到：`test/session-delete-patch.mjs` 用 `new Function(..., "require", ...)` 把 `require` 当参数喂进去，
在测试里永远存在。假环境比真环境宽松，测试就一直绿灯。

做法：

- 注入代码改成**只用 main.js 顶部已经 import 的绑定**：`ipcMain`（electron）、`join`（node:path）、
  `homedir`（node:os）、`readdirSync` / `existsSync` / `rmSync`（node:fs），一个 `require` 都不碰；
- `tools/patch-desktop.mjs` 新增**旧版就地修复**：认出 3.11.0~3.11.4 那段 `require` 版本，
  用后面的空白补齐、**等长原地换掉**（标签 `dsh-ext-sdel:p3i` 不变，自检照旧）。已经打坏的 `app.asar`
  不用 restore 再 apply，跑一次 apply 就修好；
- `status` 会明确报「**删除补丁是旧版（用了 require，ESM 里无效）：跑一次 apply 修复**」，
  不再笼统显示「已打补丁」；
- 测试不再提供 `require`，并加一条硬检查：片段里只要出现 `require(` 就直接失败，附带原因。

验证（都在 asar **副本**上跑，不碰真机）：

1. `status` → 正确报出「删除补丁是旧版」；
2. `apply` → `旧版删除补丁就地修复：旧 533 字节 → 新 467 字节，占位 571 字节`，文件大小不变、头部不变、`node --check` 通过；
3. 修复后的 main.js 里 `require(` 为 0，`ipcMain.handle("dsh-ext:sdel"` 在，五个绑定都能在顶部 import 里找到；
4. `status` → 「已打补丁（拖出 + 删除会话）」；`restore` → 与备份 SHA256 完全一致；
5. `test/session-delete-patch.mjs` 23/23（含坏 id、非会话目录、重复删除）。

> 这一版的**插件代码与 3.11.4 完全相同**，所以 tgz 装不装都行；真正要更新的是仓库里的
> `tools/`，然后在 **DSH 完全退出**的状态下跑一次 `tools\patch-all.bat`。

---

## 3.11.4 修复：热更新后回车仍是「取消」——旧实例的按钮绑着旧闭包

现象（用户报的）：装 3.11.3 后按钮**变红了**（样式生效），但点垃圾桶弹确认框、按回车依然是取消。

原因：**热更新只换了模块，没换 DOM 里的按钮**。按钮是 3.11.2 那个实例造的，它的 `click`
监听绑在 3.11.2 的 `openDialog` 上——那份代码里没有键位接管；而红色来自 3.11.3 新实例注入的 CSS。
于是出现「样式是新的、行为是旧的」。3.11.3 的 `decorate()` 里那句
`if (row.querySelector('[data-dsh-session-delete]') !== null) return;` 是帮凶：
它只判断「有没有按钮」，不判断「是不是**我**造的」，所以新实例永远不会接管旧按钮。
这也解释了为什么用 `window.addEventListener` 的那条通路一次都没触发过——它压根没被装上，
装它的是新实例的 `Form`，而用户点到的是旧实例的 `openDialog`。

做法（三条，互相独立）：

1. **拆掉旧实例的按钮重装**：新增模块级 `WeakSet` `mine` 记录自己造过哪些按钮；
   `decorate()` 发现行里的按钮不在 `mine` 里，就把它拆掉、恢复被它藏起来的归档、再按当前代码重装一遍
   （诊断里记 `event: "replaced-stale"`）。旧实例的 MutationObserver 之后也不会再抢——它的判断是
   「这行有按钮就跳过」；
2. **键位改挂 DSH 自己的钩子**：`Modal` 支持 `onKeyDownCapture`，比 `window` 捕获监听更贴近事件源，
   不再依赖「监听是否装上」。两条通路都留着，谁先到谁处理；
3. **把「删除」设为 Modal 的自动聚焦目标**：`[data-modal-autofocus]` 是 DSH 自己的机制
   （它的确认框就把这个属性放在复选框上）。焦点在删除按钮上时，回车就是**原生激活这颗按钮**，
   即使键盘监听全部失效也能删；
4. 另加 `started`（ref）闸门：同一帧内的回车可能被两条通路或「按住不放」接住多次，
   `setBusy` 渲染前拦不住，用 ref 才能真正保证「只删一次」；
5. 键盘事件写诊断（`event: "key"`，带 `seenBy: "window" | "modal"`）——
   下次键位再出问题，能直接看出事件到了哪一层。

新增测试：`test/session-delete-dom.mjs` 加一组「旧实例按钮被拆掉重装」的断言（该文件现共 12 条）。

为什么之前没测出来：测试跑的是**单个**模块实例，而热更新是**两个实例先后活在同一个 DOM 里**——
这种状态只有真机才有。教训写在这里：以后凡是改「行内注入的元素」，都要想到热更新会留下旧实例。

---

## 3.11.3 删除确认框：Enter 改成「删除」，Esc 才是「取消」；删除按钮实心红

现象（用户提的）：确认框弹出后按回车，默认动作是**取消**，跟「回车确认」的习惯正好相反；
删除是唯一不可恢复的动作，键位却最保守，容易误关。

原因：确认框用的是 DSH 的 `Modal`，默认动作取**第一个可聚焦按钮**，而我们的脚注是
「取消（outline）→ 删除（danger）」这个顺序，于是回车落在取消上。**不是 Modal 有 bug**，
是我们没接管键位——把按钮顺序改成「删除在前」也能让回车变删除，但那样违背左右布局的习惯
（危险动作应该在最右），所以选择接管键位而不是调换顺序。

做法：

- 新增 `wireKeys(target, { confirm, cancel, canConfirm })`：在 **window 捕获阶段**拦 `keydown`，
  `Enter` → 删除、`Esc` → 取消。挂在捕获阶段是为了抢在按钮自身的默认动作之前，与 Modal 的排版无关；
- 只认**单独的** Enter：带 Ctrl/Cmd/Alt/Shift 的一律放过（不抢宿主快捷键）；
- 焦点在 `INPUT` / `TEXTAREA` / `SELECT` 里时不抢回车（将来确认框加输入控件也不会误删）；
- `event.repeat === true`（按住不放）不重复触发；
- `canConfirm()` 为假时（正在删 / 没打补丁 / 按钮禁用）**不拦默认动作**，回车仍等价于取消 ——
  不让「按了没反应」这种更糟的体验出现；
- 关闭确认框时 `useEffect` 的清理函数会摘掉监听（`detach`）；
- 确认框里的「删除」改成**实心红**（`#c62828`，白字对比度约 5.3:1；图标那枚 `#d64541` 只有 3.6:1，
  做实心底会发虚）：「取消」保持 outline，两个按钮的层级一眼能分开；
- 新增 `test/session-delete-keys.mjs`（21 条断言）覆盖上面每一条，CI 也跑；
  被测的 `wireKeys` 通过 `exports.__test` 暴露，避免为了测键位去搭一套假 React。

验证：`node test/session-delete-keys.mjs`（21/21 通过）、`node test/session-delete-dom.mjs`（8/8 通过）。

---

## 3.11.2 修复：删除按钮不出现（用了一个前端不存在的类名找容器）

现象（用户报的）：补丁打好了、桥也在，但会话行里看不到垃圾桶；其它会话的归档按钮照旧。

原因：`decorate()` 先用 `[class*="_rowActions"]` 找动作区容器。实测前端 CSS 里**没有 rowActions 这个类**
（只有 `_iconButton_6nhg2_511` 这类名字），选择器匹配不到 → `actions === null` → 整个函数立刻返回，
既不插按钮也不隐藏归档。于是表现成「删除没生效」。

排查关键：`localStorage` 里的 `dsh:session-delete:diag` 记了 `hasBridge`。先前读到 `false` 是**打补丁前**的旧记录
（00:53 写入，而 asar 是 00:58 才打的、DSH 是 01:07 才启动）；取每类诊断的**最新一条**后是 `hasBridge: true`，
说明桥没问题，问题在装饰逻辑本身。核对类名的办法：在 app.asar 里的前端 CSS 里搜 `rowActions`，一条都搜不到。

做法：

- 不再靠类名找容器，**拿归档按钮本身当锚点**：隐藏它，然后把垃圾桶 `insertBefore` 进它所在的父节点；
- 该行没有归档按钮（例如当前打开的会话行）就**一个字都不动**，不乱塞图标；
- 修掉一个真实缺陷：`decorated` / `lastDecorated` 之前没声明（会被当成全局写入）；
- 删掉失效的 `ACTIONS_SELECTOR`，避免下一个人再踩；
- 新增 `test/session-delete-dom.mjs`：假 DOM 造三种行（有归档 / 无归档 / 无桥），断言「归档被隐藏、垃圾桶排在它前面」等 8 条，
  CI 也跑。这个测试正好覆盖 3.11.1 漏掉的那条路径（它的假容器同样没有类名，和真实 DOM 一致）。

---

## 3.11.1 修复：3.11.0 会让 DSH 起不来（启动期致命错误）

现象（用户报的）：装完 3.11.0 再打开 DSH，起不来；把 `app.asar` 还原成未打补丁也照样起不来；
最后只能清空 DSH 设置才进得来，所有插件全被禁用。

原因：**我写的第九个组件 `session-delete` 的 `client.js` 少了最后一行 `return module.exports;`**。

客户端模块的约定是 `window.__ModuleLoader__.load({ id, factory })`，**factory 的返回值就是模块**。
没有返回值 → 模块是 `undefined` → cordis 在 `plugin(undefined)` 处抛
`invalid plugin, expect function or object with an "apply" method, received undefined`
（`vendor/cordis/src/registry.ts:319`）。这条错误发生在**启动期**，于是整个应用打不开。

为什么当时没测出来：`node --check` 只检查语法，看不出「返回值对不对」；我也只验了补丁与删除逻辑，
没有把组件当作一个「要交给 cordis 的模块」加载一遍。

排查过程（下次可直接复用）：

1. DSH 自己会把致命错误写进 `%APPDATA%\@deepseek-ai\dsh-desktop\logs\crash-*-web-boot.log` —— 没有截图也能拿到原文；
2. 日志里两次崩溃行号差 18，且一次打了补丁、一次还原过补丁 → **说明与 `app.asar` 补丁无关**；
3. 真正的位置在渲染进程（`index-*.js` 的 loader），主进程那行只是 `reportFatal` 的记录点；
4. 对照同仓库其它组件 `client.js` 的结尾，发现少了 `return module.exports;`。

做法：

- 补上 `return module.exports;`；
- **整个 factory 包 try/catch**：将来再被改坏，最多降级成「没有垃圾桶」，绝不再拖垮启动；
- `apply` 内部也包 try/catch（启动期代码，装饰失败不该影响应用打开）；
- **没有桌面壳补丁时什么都不做**（不插按钮、也不藏归档）——否则等于把能用的「归档」换成一颗灰按钮；
- 新增 `test/client-modules.mjs`：把九个组件的 `client.js` 在假 `window.__ModuleLoader__` 里真跑一遍，
  断言「factory 返回对象、apply 可调用、id 与包名一致、inject 是字符串数组」；CI 静态 job 里也跑；
- 该测试做过反向验证：删掉 `return` 就报
  `✘ session-delete: factory 返回了模块对象（漏写 return module.exports 会让 DSH 起不来）`。

恢复方式（用户侧）：装 3.11.1 覆盖 3.11.0；若仍打不开，退回 3.10.2（八组件、已知可用）。

---

## 3.11.0 新增：第九个组件 `session-delete` —— 会话删得掉

现象（用户提的）：会话行只有「归档」。归档不释放磁盘，而且还要在「全部对话（显示已归档）」里继续躺着；
想真正清掉一个会话，DSH 没有任何入口。

原因：**DSH 0.2.0-rc.2 根本没有会话级的删除接口**。查过全部远程命令——`workspace/*` 只有
`archiveSession` / `unarchiveSession`（`workspace/delete` 删的是「工作区」，不是会话），
`session/*` 只有 prompt / cancel / rename / page / follow / fork / create 之类；渲染进程又没有文件系统权限。
所以「真删」只能由主进程做，而主进程只能靠 `app.asar` 补丁进去。

做法：

1. 会话行里那颗归档按钮**换成红色垃圾桶**（归档仍在 `···` 菜单与 `Ctrl+Shift+A`）；
2. 点击 → DSH 自己的 `Modal` 二次确认（写明不可恢复与目标目录形状）；
3. 确认 → **先归档**（`archiveSession(id, { stopActivity: true })`）：行立刻从列表消失、正在写这个日志的工作先停；
   再调 `window.__DSH_SESSION_DELETE__.remove(id)` 真删 `<DSH_HOME>/sessions/<项目>/<会话 id>/`；
4. `tools/patch-desktop.mjs` 加第二组补丁：`ipcMain.handle("dsh-ext:sdel")` + preload 桥；
   仍是等长原地改写（头部一个字节不动），两对补丁各占一个顶层注释位，已装过的跳过、`status` 分别报告。

两道安全绳（因为这是全项目唯一删用户数据的代码）：

- 主进程那段带三重校验：id 必须形如 `session-<uuid>`；目标路径必须是 `<sessions>/<一级目录>/<id>`；
  目录里必须真的有 `session.v*.jsonl` —— 任一条不满足就一个字节都不动；
- `test/session-delete-patch.mjs` 用假 `ipcMain` + 临时 `DSH_HOME` 把这段代码真跑一遍（22 项断言：
  正常删除、同 id 在两个项目目录、重复删除、越界 id `../../x`、坏 id、非会话目录）。CI 静态 job 里也跑。

验证：**这个测试当场抓到一个真 bug** —— 为塞进 571 字节的注释位，把 `rmSync` 的参数 golf 成了
`{ recursive: 1, force: 1 }`，而 Node 24 会抛「options.recursive 必须是 boolean」，也就是删除一次都成功不了。
改成 `true` 后 22 项全过；补丁在 `app.asar` 的副本上验证过（大小不变、头部未被改动、语法自检通过、重复执行幂等）。

注意：行集合从 8 变 9，**装完必须完全退出 DSH 再打开**；打补丁同样要先退出 DSH。

---

## 3.10.2 改动：拖一个 tgz 就能装（自包含组合包）

现象（用户报的）：把组合包的 tgz 拖进「添加插件」再点安装，装不上。根因是组合包对八个组件的依赖写成了
`file:./dists/xxx.tgz`，而 pnpm 解析依赖包内部相对 `file:` 时，基准是**安装方**目录（profile），
不是被装的包——实测直接 `ENOENT ...\profiles\desktop\dists\dsh-ui-theme-azure-sidebar-3.10.1.tgz`。
走 `github:` / `git+https:` 安装在同一处失败。也就是说：一个 tgz 里只要带 `file:` 子依赖，就装不出来。

做法：把这件「手工解包 + 把组件放回包里」的活从用户手里拿走，交给发版脚本。

- `tools/release.mjs` 增加装配步骤：临时目录里放好 `lib/`、`cordis.patch.yml`、README、LICENSE，
  再把八个组件的源码目录复制进 `node_modules/dsh-ui-theme-azure-*`；`package.json` 里依赖改成版本号，
  并加 `bundledDependencies`；然后 `npm pack` 出**自包含** tgz（约 63 KB，内含八个组件）；
- 仓库里的 `package.json` 保持相对 `file:./dists/...` 依赖不变（那是给「目录安装」用的），
  自包含只发生在发版产物的装配副本里；
- 为什么这样能被加载：DSH 的 Loader 用**补丁文件所在目录**作为行名解析基准
  （`vendor/include`：`ctx.baseUrl = new URL('.', 补丁文件)`），八行从组合包目录出发先命中
  `组合包/node_modules/<包>`；浏览器半同理（`client/modules` 用同一个 baseUrl 调 `resolveSync`，
  再向上找名字匹配的 `package.json`）；
- `tools/publish.mjs` 相应简化：npm 上只需要发**一个**包（组件已装在它的 `node_modules/` 里），
  不再需要「先发八个组件、再发组合包」。

验证（在干净目录里模拟真实安装，不碰本机 DSH）：

- `pnpm add file:<自包含 tgz>`：装成功，`node_modules/dsh-ui-theme-azure/node_modules/` 下八个组件齐全；
- 以补丁文件为基准解析八个包名：全部命中 `lib/index.js`，且每个包都有 `dsh.client.platform === "web"`
  与可读的 `exports["./client"]`——host 半与 client 半都能找到；
- `pnpm add file:<薄 tgz>`（3.10.1 那种）仍然复现 `ENOENT`，反向确认这次的修法确实是对因下药；
- `tools/publish.mjs --dry-run`：自检产物含 8 个组件并通过 npm 打包校验。

**实机验证（用户机器，2026-11-29）**：把自包含 tgz 拖进「添加插件」→ 安装 → **重启 DSH** → 主题生效。
安装日志 `+ dsh-ui-theme-azure … Packages: +1`，profile 里组合包自带的 `node_modules/` 八个组件齐全，
从补丁文件位置解析 8/8 命中。

这次实机验证还暴露了第一版没写到的一条：**不重启会「装成功但界面无效」**。原因是客户端模块把
「包名 → `client.js` 路径」缓存到进程重启（`client/modules` 源码注释：owning-tree base URL *until restart*），
而 3.10.2 恰好改变了客户端文件的落点（从 profile 平铺 → 组合包自带的 `node_modules/`），
旧路径失效后那几行被静默摘掉：host 半还在跑、浏览器半没有加载，于是不报错、只是蓝色消失。
已在 README 安装第 3 步与 DEVELOPMENT 第 9 条坑里写明「装完必须完全退出再打开」。

---

## 3.10.1 改动：为开源做的一次整理（功能零变化）

这一版没有改任何组件行为，只把仓库整理成可以公开的样子。所有组件代码与 3.10.0 逐字节相同。

**许可与元数据**

- 新增 `LICENSE`（MIT，© 2026 zihe liu）；
- 九个 `package.json` 补齐 `license` / `author` / `repository` / `homepage` / `bugs`，并去掉 `private: true`
  （否则 npm 发布会被拒绝）；
- 新增 `CHANGELOG.md`（就是本文件，从 README 里抽出来）、`DEVELOPMENT.md`（原 `HANDOFF.md`，去掉本机路径）、
  `CONTRIBUTING.md`、`.gitignore`、`.gitattributes`、`.editorconfig`、`.github/workflows/ci.yml`。

**安装形态（重要）**

- 组合包对组件的依赖从**绝对** `file:C:/Users/.../dists/*.tgz` 改成**相对** `file:./dists/*.tgz`：
  绝对路径只在一台机器上成立，相对路径才能让「clone 下来用 `file:` 目录安装」在任何机器上都装得上；
- 同时实测确认了两条走不通的路，写进 README 与 DEVELOPMENT：
  单个组合包 tgz、`github:`/`git+https:` 安装都会因为「包内相对 `file:` 依赖按导入方目录解析」而 `ENOENT`；
- `tools/release.mjs` 增加「清掉旧版本 tarball」：`dists/` 是要提交进仓库的，只保留当前版本这一套。

**测试与预览图**

- 六个 harness（`harness-*.html`）与通用跑法 `test/run-harness.mjs` 进仓库，夹具图片随仓库提供；
  跑分：composer 7/7、image-menu 44/44、plugin-uninstall 38/38、file-drag 39/39、plugin-drop 83/83、motion 10/10；
- 新增 `test/preview/` 与 `tools/capture-previews.mjs`：用无头浏览器渲染 README 里的五张预览图，
  页面是假骨架但样式来自组件本身，不含任何真实会话内容。

**新增脚本**

- `tools/publish.mjs`：发布九个包到 npm（`--dry-run` 可先自检）。发布组合包时会临时把依赖改写成
  `^<版本>`，发完在 `finally` 里改回来——npm 上不能有 `file:` 依赖，仓库里需要它。

---

## 3.10.0 改动：让「进行中」的圆圈转起来

现象：会话正在处理、任务正在执行时，旁边那个小圆圈是**静止**的，看着像卡死了。

**先说结论：这不是 DSH 的 bug，是这台机器的系统设置。**
我用 P/Invoke 查了 Windows 的 `SPI_GETCLIENTAREAANIMATION`，返回 `false` ——
也就是「设置 → 辅助功能 → 视觉效果 → 动画效果」是**关**着的。Chromium 据此报告
`prefers-reduced-motion: reduce`，而 DSH 的 `StateDot` 样式里明确写了：

```css
@media (prefers-reduced-motion: reduce) {
  .spinnerMotion, .spinnerArc { animation: none }   /* 用户要求减少动效，就不转 */
  .spinnerArc { stroke-dasharray: 18 150; stroke-dashoffset: -3 }
}
```

所以它是**按无障碍规范主动停掉的**。会话列表那个圈子、任务列表里「进行中」的圈子
用的是同一个 `StateDot`，所以一起停。

**两条路，你选一条：**

| 做法 | 效果 |
|---|---|
| 打开 Windows「动画效果」 | 全系统动画恢复（窗口/菜单/滚动也会一起动） |
| **装这一版，新组件 `ui-theme-azure-motion` 默认开** | 只把 DSH 的「进行中」转圈找回来，其它动效仍按系统设置；不想要了在【插件】页关掉这一行即可 |

**它是怎么做的：** 只在 `prefers-reduced-motion: reduce` 这个分支里，给
`[class*="_spinnerMotion"]` / `[class*="_spinnerArc"]` 重新挂上动画。两个细节：

- **不复用 DSH 的 `@keyframes`**：它的名字带 CSS module 作用域后缀（`_dsh-state-dot-spin_1i3xo_1`），
  哈希每次构建都变。这里自己定义 `az-state-dot-spin` / `az-state-dot-dash`，只依赖
  `_spinnerMotion` / `_spinnerArc` 这两个稳定的类名后缀。
- **只在 reduce 分支里生效**：正常机器上这份样式不产生任何效果（不改变现有行为）；
  `StateDot` 自己的 `animation.startTime = 0` 相位对齐同样会作用到我们的动画上，多个转圈不会各转各的。

验证：新增 `harness-motion.html` + `run-motion-harness.mjs`，用 Chromium 的
`--force-prefers-reduced-motion` 把"系统关了动画"这个状态造出来，10 项断言全绿：
装之前 `animation-name: none`（复现静止圈）+ dasharray 兜底值 `18 150`；
装之后 `az-state-dot-spin` / `az-state-dot-dash`、1.5s / linear / infinite、dasharray 回到 `12 150`、
`getAnimations()` 能数到 2 个（相位对齐可生效）；卸载后回到 `none`。

## 3.9.2 改动：新会话的输入框也是淡蓝色了

现象：已有会话里输入框是淡蓝的，**新会话首屏**却还是纯白。

原因：输入卡片那两条规则（底色 + 外阴影）都挂在 `[data-phase="active"]` 上。
那是 DSH 会话根节点的「有消息」状态；新会话首屏是 **`data-phase="hero"`**
（输入区在页面中央、上方没有内容），于是两条规则整条失效，输入框退回主题白底。

改法：把底色与外阴影从 phase 里摘出来，直接作用在 `[class*="_composerSeat"]` 上
（双写类名保持原来的特异性 0,3,0，压过主题的卡片规则）。于是 `active` / `hero` / `settling`
三种状态下输入框完全一致；过渡态也不会闪一下白底。

`[data-phase="active"]` 只留在「顶边发丝线」那条上——它描述的是"输入区贴在会话底部"
这件事，新会话首屏不需要（而且那条开关当前是关的）。

验证：新增 `harness-composer.html` + `run-composer-harness.mjs`（7 项断言）——
在 hero / active / settling 三种 phase 下断言卡片底色是 `#e6edf8`、外阴影是我们那条、
深色下是 `#2f3746`、卸载后回到白底。反向验证：把选择器改回 `[data-phase="active"] …` →
hero / settling / 深色 hero 三项立刻失败（正是用户看到白底的那种状态）。

## 3.9.1 改动：拖不动的那几种"文件路径"渲染方式

3.9.0 只处理了 `<a href>`。实际试下来拖不动，排查后补上三类：

| 情况 | 3.9.1 的做法 |
|---|---|
| 链接被渲染成 `draggable="false"` | 只要 `href` 能解析出绝对路径，就**强制**改回可拖（否则 `dragstart` 根本不会触发） |
| 文件路径渲染成 `<button>`（不是链接） | 只要按钮文案是文件名、且它自己带绝对路径的 `title`，就标记为可拖 |
| 两者都不是（第三种渲染方式） | 认不出来时**不瞎猜**，但会把它的长相（标签名、class、title、href、outerHTML 片段）记进 `dsh:file-drag:probe`（最多 5 条），下次照着改 |

探测是在 `pointerover` 上做的，只有"整段文案就是一个文件名"的元素才会被记，鼠标扫过就够了，不用点。

## 3.9.0 改动：正文里的文件路径也能拖出去了

AI 呈上文件有两种形式：**交付卡片**（带图标和元信息的那张卡）和**正文里的文件路径**（渲染成链接）。
以前只有卡片能拖，现在两种都能拖。

卡片靠 `data-presented-file` / `data-review-file` 钩子，路径在卡片里的 `title` 上；
链接没有这些钩子，路径只在 `href` 上，所以按几种写法依次解析：

| href 的写法 | 结果 |
|---|---|
| `C:/…/x.html`、`C:\…`、`\\server\share\…`、`/home/…` | 直接用 |
| `/api/file?path=C%3A%5C…` | 解码 `path` 参数（图片和文档预览走这条） |
| `file:///D:/out/x.html` | 去掉 scheme |
| `dsh-resource://file/session/<sid>/<相对路径>` | 只有相对路径、拿不到 workspace 根 → **不接管** |
| `https://…` | 不接管 |

解析不出来时**什么都不做**，浏览器照旧拖那个链接（不会变成"拖了没反应"）；
同时把前三条解析不了的 href 记进 `dsh:file-drag:diag`（`event: "link-unresolved"`），
万一以后 DSH 换了链接写法，这个键里就有现成的证据。

## 3.8.2 改动：让「安装」按钮一点就有反馈

3.3.0 加了「同名包自动升级」之后，点「安装」会先僵住几百毫秒才变成「检查中…」。
原因是拦截虽然是同步的，但"这个包是不是已经装过"要去问宿主——`listBundles()` 是一趟
读 profile、逐个读 manifest、再算兼容性的 IPC；我们在等它回来才把点击还给 DSH 自己的流程。
用户看到的就是"我到底点到了没有"。

现在：

| 情况 | 点下去那一刻发生什么 |
|---|---|
| 这个包**没装过**（绝大多数） | 一次 `preventDefault` 都不做，点击原样落到 DSH 自己的处理函数上，「检查中…」在**同一拍**出现，与没有本功能时完全一样 |
| 装过、且可卸载 | 当场挡下，并在**同一拍**把按钮置灰、文案换成「正在卸载 3.8.1…」，卸载完再把点击还给原流程（React 随后会把按钮改回它自己的状态） |
| 装过、但卸不掉 | 不拦，只提示一句「不能卸载，已按原流程安装」 |

判断靠的是**预读的库存**：对话框一出现、输入框一有动静就在后台读一份，
宿主一发 `plugin-manager/changed` 就作废。只有"对话框刚弹出就立刻点"（缓存还没回来）
才会走回"先拦再查"的老路径，而那时按钮也是立刻就有反馈的。

验证：harness 83 项断言全绿，其中新增一组**延迟契约**断言——同步断言（不等任何 `await`）
点击当场落到原生处理函数（`runs === 1`）、没被 `preventDefault`、一次目录都没查；
拦截路径则断言同一拍按钮已经 `disabled` 且文案已换。反向验证：关掉缓存快路径 → 5 项失败；
去掉"按住按钮" → 2 项失败。

## 3.8.0 改动：按钮和确认框都换成 DSH 自己的

3.7.0 那套交互是我自己发明的（淡色垃圾桶图标 + 内联"再点一次确认卸载"），用起来像外挂。3.8.0 全部换成
DSH 自己那套 —— 而且是**真的那套**，不是照着画。

DSH 的客户端模块系统给每个插件包的 `require` 提供了一张静态表（web 前端产物里的 `staticModules`），
里面本来就有这些种子词：

```
react、react/jsx-runtime、react-dom、react-dom/client、
@deepseek-ai/cordis、@deepseek-ai/dsh-client-store、
@deepseek-ai/dsh-client-ui-slots、@deepseek-ai/dsh-client-ui-primitives、
@deepseek-ai/dsh-client-ui-dockkit
```

所以本组件直接 `require("@deepseek-ai/dsh-client-ui-primitives")` 拿真的 `Button` / `Modal` /
`IconTrashOutlineRegular`，用 `require("react-dom/client").createRoot` 渲染到卡片尾部槽里：

| | 3.7.0 | 3.8.0 |
|---|---|---|
| 列表里的按钮 | 自绘的 26px 垃圾桶图标，淡显 | 详情页那颗 `Button variant="outline" size="sm"` + 13px 垃圾桶 + 「卸载」；连 danger 覆盖的三行 CSS 都逐字照搬，hover / 焦点环 / 禁用态 / 深色主题全是原生的 |
| 确认 | 自家的「再点一次确认卸载」红飘条 | 详情页那个 `Modal`：「卸载「name」？」+「卸载后它提供的功能会消失。」+ 底部 `[取消][卸载]`，主按钮带 danger 覆盖 |
| 卸载进行中 | —— | 按钮置灰（`disabled`），与详情页的 busy 行为一致 |
| Esc / 点遮罩 | 自己写的 | `Modal` 自己处理 |

**一个必须承认的代价。** 这让本组件从"DOM 契约"（`data-plugin-package`、`[class*=cardEnd]` 这类
有意留出来的钩子）升级成"组件契约"（`Button` / `Modal` 的 props 是 DSH 的内部 API）。
好处是外观行为永远不走样、DSH 改样式自动跟随；风险是将来某个版本可能换参数名。
防御：`require` 拿不到模块、或导出缺了 `Button` / `Modal` / `createRoot` 时，**一个按钮都不渲染**，
弹一次说明并把原因写进 `dsh:plugin-uninstall:diag`——绝不留下一个点了没用的按钮。

**顺带删掉的：** 自绘的垃圾桶 SVG、`data-armed` 状态机、红飘条与它的 CSS、4 秒超时 / 点外面 / Esc
那一整套手写逻辑，以及自绘按钮的所有 hover/焦点样式。

**3.8.1 修的是这里翻的一次车。** 3.8.0 用 `typeof primitives.Button !== "function"` 判断"组件拿到了没有"，
可 `Button` 是 `React.forwardRef(...)` 包出来的 —— `typeof` 是 `"object"` 而不是 `"function"`。
于是好好的组件被判成"不可用"，插件页上只剩一条红字说明（正是上面说的那道防线触发了）。
现在改成**只判空、不判函数**，并把失败原因写进 `dsh:plugin-uninstall:diag` 的 `loadError` 字段
（3.8.0 那条会被后续事件覆盖，事后查不到）。harness 里的 `Button` 替身也改成了 `forwardRef` 的形状，
这个坑以后跑一遍就能测出来。

## 3.7.0 改动：在「已安装」列表里直接卸载（交互已被 3.8.0 取代）

卸载一个插件原本要点三次：点卡片进详情页 → 点「卸载」→ 在确认框里再点「卸载」。
3.7.0 先把第一步砍掉：「已安装」每张卡片的**开关左侧**多一枚卸载按钮，点两次就能卸掉。
（那枚按钮当时是自己画的，3.8.0 换成了 DSH 原生的那颗，见上一节；位置与其余行为不变。）

**为什么放在开关左侧**（这是本版唯一需要定夺的细节）：

| 位置 | 问题 |
|---|---|
| 开关右侧 | DSH 自己的详情页就是「左：卸载 / 右：开关」（`detailActions` 的子节点顺序是 `[自定义 slot, 卸载按钮, 开关]`），列表里放右边就成了同一产品两套顺序；而且开关是一列贴右对齐的状态，塞东西到它右边会破坏「竖着扫一眼就知道谁开着」的扫描线；屏幕最右一列本就最容易命中，不该留给不可逆动作 |
| **开关左侧（已采用）** | 动作在左、状态收尾，与详情页一致；开关继续贴右对齐；刚好填进卡片尾部槽 `.cardEnd`（本来就是 `inline-flex; gap:8px; z-index:1`，插在首位天然有间距，还盖住标题按钮那个 `inset:0` 的点击热区，不会点着点着跳进详情页） |

**当时仍然是两次点击**（3.8.0 已改成弹 DSH 原生确认框）。卸载有代价，所以第一次点击只是让按钮变红、
左侧浮出「再点一次确认卸载」，4 秒内（或点到别处、按 Esc 之前）再点一次才真的调宿主卸载。

**只对真装得上的包出现：**
- 宿主 `listBundles()` 里 `installed === true` 的包才给按钮；官方可选包里那些没安装的不会长出按钮；
- `removable === false` 的（比如插件管理器自身、宿主保护的行）渲染成禁用态，鼠标悬停给出原因
  「插件管理所需，不能卸载」，点了也不会有任何请求丢出去；
- 卡片被 React 重渲染冲掉时，`MutationObserver` 会在下一帧把按钮补回原位。

**卸载之后列表怎么更新。** 插件不自己摘 DOM（那是 React 的树，硬摘下次渲染会炸），而是只调
`remote.pluginManager.removeBundle(name)`，卡片消失交给宿主自己的 `plugin-manager/changed` 广播去重读。
万一广播没到、900ms 后卡片还在，才补点一下页面自己的刷新按钮。
需要重启才生效时（宿主返回 `restart-required`）提示条会直说「重启 DSH 后彻底移除」，不会假装已经干净。

## 3.6.0 改动

**出站拖拽不再被当成本窗口的入站文件。**
`startDrag` 发起的是真正的 OS 拖拽：鼠标划回 DSH 窗口时窗口就是合法落点，
Chromium 照样把带 `Files` 的 `dragenter/dragover` 送进页面，输入区的
「文件或图片拖动到此处即可添加」就会闪一下——方向完全是反的。

现在 `file-drag` 在发起拖拽时置一个"出站中"标志，并在 `window` 的**捕获阶段**把
`dragenter / dragover / dragleave / drop` 全部掐掉，页面看不到这次拖拽。
标志在 `dragend`（松手或 Esc）、窗口失焦、30 秒兜底计时器三处清除，
任何一个卡住都不会让 DSH 以后收不到拖入；而「从外面往里拖」时标志为假，行为完全不变。

**拖拽图标来自卡片本身。** 卡片的文件类型图标是 SVG，插件在卡片出现时就把它栅格化成
32×32 的 PNG data URL 缓存起来（`dragstart` 时只能同步取），跟着路径一起交给桥。
补丁里的 `startDrag` 现在收第二个参数，没给就退回一张透明占位图。

**补丁需要再跑一次**（DSH 完全退出时）：新版把补丁从 `p1/p2` 升到 `p1i/p2i`（带图标参数）。
`apply` 会识别出旧版补丁并**就地升级**（复用当年补的空格，字节数仍然完全不变），
`status` 会显示「已打旧版补丁（再跑一次 apply 可升到带图标版）」。
不升级也能用——旧的桥会忽略图标参数，只是拖拽时显示系统默认光标。

## 3.5.0 改动：把交付文件拖出 DSH

对话里 AI 呈上的文件，现在可以直接从卡片上拖出去：

- 拖到**资源管理器 / 桌面** → 同名静默落盘，不弹保存框、不让改文件名，就是一次原生的文件复制；
- 拖到 **Firefox / 编辑器 / 播放器** → 由那个程序打开（HTML 就是浏览器打开）。
- 落点行为完全交给 Windows 决定，DSH 只负责"发起这次拖拽"。

**为什么需要给桌面壳打补丁。**
网页（渲染进程）不可能发起带真实文件的 OS 拖拽，浏览器安全模型不允许；Electron 里唯一入口是主进程的
`webContents.startDrag({ file, icon })`，而 DSH 的 preload 只暴露了 `dsh-desktop:*` 那组通道，没有拖拽通道。
所以补丁做两件事（都在 `app.asar` 里，各带 `try/catch`，失败不影响启动）：

| 文件 | 补上的东西 |
|---|---|
| `lib/main.js` | `ipcMain.on("dsh-ext:start-drag")` → `event.sender.startDrag({ file, icon })` |
| `lib/preload-app.cjs` | `window.__DSH_DRAG_OUT__.file(path)` → 往上面那条 IPC 发路径 |

**怎么打**（DSH 必须完全退出）：

```
双击 tools\patch-all.bat
或命令行：`node tools\patch-desktop.mjs apply`
```

它会先把 `app.asar` 备份成 `app.asar.bak-drag-out`（只备份一次，永远保留最早的原件）。
补丁是**等长原地改写**：在 `main.js` / `preload-app.cjs` 里各找一段顶层注释当占位，
用等长的代码 + 空格顶掉它——归档头部、offset、文件大小一个字节都不动，只改那两小段字节。
写盘前会把改好的两份代码落成临时文件跑 `node --check`，语法不过就不写。

> 3.5.0 第一版把整个归档重排 offset 重建，结果 DSH 启动报 `Unexpected end of JSON input`：
> asar 的头部长度与 offset 都要求 4 字节对齐，重建后头部长了 1 个字节，读端算出的数据起点
> 跟着错位，所有文件内容都偏了。所以现在完全不动归档结构。想撤销就双击
> `tools\restore-all.bat`。

**这个补丁会被 DSH 升级覆盖**：升级后 `node tools\patch-desktop.mjs status` 会显示"未打补丁"，
重跑一次 apply 即可。补丁不在时，拖动不会静默失败，而是弹一条说明，告诉你该跑哪条命令。

**插件侧**（`file-drag` 组件）只做三件事：

1. 认出交付卡片（`[data-presented-file]` / `[data-review-file]`），标成可拖；
2. 从卡片上取绝对路径——DSH 把 `resolveWorkspacePath(cwd, file.path)` 写在预览按钮的 `title` 里，
   这是 DOM 里最稳的一处来源，不依赖 React 内部结构；
3. `dragstart` 时把路径交给桥，并挡掉浏览器自带的拖拽。

没有桥、或卡片上没有绝对路径时，一律**放行原始行为**并说明原因，不会出现"拖了没反应还吞掉了点击"。

## 3.4.1 改动（一次真实的翻车与两个根因）

3.4.0 装上了、也启用了，但对话框里的提示语一个字没变。查下来是两个独立的问题叠加：

**根因一：升级到新版本时，五个组件根本没更新。**
组合包的依赖是 `file:` 指向组件的**目录**，而 pnpm 把这种目录依赖按**路径**锁进
`pnpm-lock.yaml`（`resolution: {directory: …, type: directory}`，没有 integrity）。
规格字符串不变，pnpm 就认为无需重解析：根包换成了 3.4.0，profile 里的
`dsh-ui-theme-azure-plugin-drop` 还是 3.3.0 —— 页面加载的自然是 3.3.0 的代码，
3.4.0 才加的提示语改写从来没被加载过。
（3.3.0 那次之所以生效，是因为先做了卸载：`pnpm remove` 把整棵依赖树剪掉再装，才重新解析。）

**根因二：拿不到宿主的插件管理 Remote，自动升级一直是空转。**
cordis **只放行 inject 里声明过的服务**：没声明时 `ctx.remote` 访问会抛错、
`ctx.get("remote")` 也取不到。组件当时只导出了 `apply`，于是
`pluginManager()` 永远返回 null —— 诊断里一直是 `"remote": false`、
事件 `upgrade-no-remote`，点「安装」只会退回原流程。shipped 的 `ui-plugin-manager`
导出的是 `exports.inject = ["slots","locale","remote","remote.pluginManager",…]`，
`ui-commands` 用 `["remote","remote.commands"]`，都是这个机制。

修法：

- 模块末尾补 `exports.inject = ["remote", "remote.pluginManager"]`
  （两个键必须都写：前者是通道，后者是命名空间）；
- 组件依赖改成**打好的 tarball**：`file:…/dists/dsh-ui-theme-azure-plugin-drop-3.4.1.tgz`。
  文件名带版本，规格字符串每次发版都变，pnpm 必然重新解析；tarball 又按内容做 integrity，
  装上的副本不会再是旧的；
- 新增 `tools/release.mjs`：`node tools/release.mjs 3.4.2` 一条命令完成「五个组件对齐版本
  → 打进 dists/ → 组合包依赖指向新 tarball → 打组合包 tgz」，避免两处版本漂移。

诊断怎么自证：`localStorage["dsh:plugin-drop:diag"]` 里的 `version` 字段是**页面里正在跑**
的组件版本，`remote` 是 Remote 是否可用。3.4.0 那份是 `version:"3.3.0", remote:false`；
修好之后应为 `version:"3.4.1", remote:true`，并出现 `event:"upgrade-remote-ready"`。

## 3.4.0 改动

**改写安装对话框里过时的升级说明**。DSH 那段安全提示的原文是：

> 插件安装后，暂不支持自动更新。若需升级，请先卸载再安装新版，后续版本会持续改善升级体验。

装上本组件（3.3.0 起）之后这句话已经不成立：本地 tgz 拖进来点一次「安装」就会先卸载再装，
不必手动卸载、也不必重启。留着原文会让人白跑一遍卸载流程，所以只改**这一句**：

> 升级本地 .tgz：把新版拖进这里点「安装」，会自动卸载旧版再装，不需要重启；
> 用包名或 GitHub 地址安装时，仍需先卸载旧版。

实现与边界：

- 只改 `.installSafetyText` 里的**第二句**，第一句「请确认插件来源可信……」原文照旧；
- 用「只盯对话框」的独立 MutationObserver 跟随 React 重渲染（正文流式输出不经过它，没有额外开销）；
- 只在中英文两种**已知原文**上动手，文案变了就不猜、保持原样；
- 关掉 `plugin-drop` 这一行，或卸载本包，提示语立刻还原成 DSH 原文——这句话的正确性依赖本组件在运行。

## 3.3.0 改动

**安装同名插件时自动先卸载**。以前升级必须「插件页卸载 → 添加插件 → 粘贴路径」，
漏一步就装不上；现在把新版 tgz 拖进对话框、点一次「安装」就行。

为什么以前必须手动卸载：

- 宿主 `installBundle` 装完后会判断「这个包名在装之前是否已存在」，已存在就返回
  `restart-required`（只能重启生效），而不是热重载；
- 同样的 tgz 再装一次时，`dependencies` 里的 spec 没变化，宿主认不出「装进来的是哪个包」，
  直接报 `ambiguous-install`。

卸载 + 重装能把这两条都绕开：卸载后包名不在清单里，安装走的是「新装」分支，会热重载。

实现方式（只改「谁先动手」，安装仍由 DSH 自己的流程执行）：

1. 捕获「安装」按钮的点击（capture 阶段，Enter 提交同样处理），只处理本地 `.tgz` 路径；
2. `npm pack` 产出的文件名固定是 `<包名>-<版本>.tgz`，从文件名反推包名；
3. 调宿主 Remote `pluginManager.listBundles()` 看这个包是否已装（多一道事实校验，
   对不上就当普通安装，什么都不做）；
4. 已装且 `removable` → `removeBundle(name)`，提示条显示「检测到已安装 3.2.2，正在卸载旧版…」；
5. 卸载成功后**把这次点击补发一次**，后面完全交给 DSH 原流程（inspect、pnpm、进度、构建批准、
   失败提示都不重复实现）；
6. 对话框这时已经不在（极端情况）→ 直接用 `installBundle(spec, { enabled: true })` 装完。

三道保险：

- 只认「文件名能反推、且宿主确认同名已装、且 `removable` 为真」三者同时成立，否则原样放行；
- 卸载失败立即停下，不补发点击（提示条给出错误码），不会出现「旧版没了新版也没装上」；
- 拿不到 Remote（浏览器版、或 Remote 被裁剪）→ 整个功能静默退化为普通安装。

已知边界：

- 作用域包（`@scope/name-1.0.0.tgz`）反推不出正确包名，退回普通安装流程（DSH 会按原样处理）；
- 只对**本地 tgz 路径**生效；包名 / GitHub 地址的安装无法预知包名，维持原流程；
- 装到一半需要批准构建脚本时，和普通安装一样会停下等你在插件页点「允许这些脚本并重试」。

## 3.2.2 改动

- **提示改成输入框内的徽章**：3.2.1 那行「也可以把插件的 .tgz 包拖到这里」独占一行，
  形式上与下方的「插件安装引导和示例」是两行同级小灰字，而后者可点、前者不可点，
  层级被抹平；语义上它以「也可以…」承接上方说明句，位置却像下一行的注释。
  现在改成输入框右侧的 `可拖入 .tgz`（11px、三级色、不拦鼠标）：
  能力归属到输入框本身，下方只剩引导行，不再并排两行。
- **有内容就让位**：输入框一有内容，徽章淡出、右侧 100px 留白收回 14px；清空后自动回来。
- **失败原因就地显示**：文件类型不对 → 徽章临时变「只支持 .tgz」并转为错误色；
  拿不到路径 → 「拖入不可用」（长解释仍写在诊断里）。2.4 秒后自动还原。
- 徽章高度按输入框实测值设置，不写死 40px；`file:` 依赖与行名不变，可直接覆盖安装。

## 3.2.1 改动

- **不再静默失败**：3.2.0 的 `apply` 在拿不到路径桥时直接 return，页面既没有提示也没有反应。
  现在照样安装；拖动时如果拿不到路径，会在输入框下方显示「拿不到文件路径：当前不是桌面版，
  或路径桥未注入」。
- **对话框识别加兜底**：优先 `[data-install-phase="idle"]`，找不到就退回 `[class*="installDialog"]`
  卡片，避免阶段名变化后整个功能失效。
- **提示节点被 React 删掉后自动补回**（观察器同时处理删除记录）。
- **写入诊断**：运行状态写进 `localStorage` 的 `dsh:plugin-drop:diag`（桥是否存在、协议、
  platform、是否有输入框、所在阶段、最近一次 drop 的结果），出问题可直接从
  `Local Storage/leveldb` 里读，不必开 DevTools。

## 3.2.0 改动

- **拖入插件包**：桌面壳的 preload 暴露了 `window.__DSH_HOST_PATHS__.pathFor(file)`，
  能把拖进窗口的文件还原成真实绝对路径。安装对话框处于编辑态时，把 `.tgz` / `.tar.gz`
  拖到窗口任意位置松手，路径自动填入输入框；拖动经过时显示「松开即可填入安装路径」，
  输入框下方常驻一行「也可以把插件的 .tgz 包拖到这里」。
  **不自动安装**：安装是代码执行，保留用户点击「安装」这一步。
  只接管安装弹窗（以 `[data-install-phase="idle"]` 存在为唯一条件），无弹窗时不影响任何拖放。

## 3.1.2 改动

- **关闭按钮避让 Windows 标题栏**：原图浏览层的关闭按钮是 `position: fixed; top: 20px;
  right: 20px` 的 36×36 圆钮，而 Windows 桌面壳用 `titleBarOverlay` 把「最小化 / 最大化 /
  关闭」画在视口顶部 40px 的条带里（preload 在 `<html data-windows-titlebar>` 上发布
  `--dsh-windows-titlebar-height: 40px`）。原生按钮永远在网页之上，改 `z-index` 没用，
  只能让位：把关闭按钮下移到 `calc(标题栏高度 + 12px)`。
  只在「Windows + 非全屏」生效——macOS 的交通灯在左侧，网页端没有标题栏，都不需要移动。

## 3.1.1 改动

- **表面改不透明**：DSH 自带的菜单填充色是 `#f8f9fa94`（约 58% 不透明）+ 40px 模糊，
  那是浮在应用背景上的设计。浮在照片上时，底下越暗菜单越灰，文字对比度掉得很快。
  现在先铺主题的页面底色 `--dsw-alias-bg-base`，再叠菜单填充色——明暗两套主题下都保留
  原来的色相，但不再透出底下的图片。
- **跨实例互斥（防御性）**：同一份代码理论上可能被重复挂载（重复 Loader 行，或装完没重启
  时的 HMR 残留）。用 `window.__DSH_AZURE_IMAGE_MENU__` 做接管，同屏永远只有一个菜单；
  同一模块被 `apply` 两次也只装一套监听。日常使用碰不到，纯属兜底。

> 目录名仍是 `dsh-ui-theme-azure-3.1.0`：包里的 `file:` 依赖用绝对路径指向它下面的 `dists/`，
> 改名会让已安装的包找不到组件 tarball；版本号与目录名不一致是刻意的。

