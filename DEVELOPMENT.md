# 开发文档

面向要改这个仓库的人。用户向说明在 [README.md](README.md)，逐版本改动在 [CHANGELOG.md](CHANGELOG.md)。

## 1. 项目形态

一个组合包 + 十二个独立组件包。十二个包共用同一个版本号（`node tools/release.mjs <版本>` 一起对齐）。

```
dsh-ui-theme-azure/
├── package.json          组合包：dsh.bundle.patch + 十二个 file: 依赖（指向 dists/ 的组件 tarball）
├── cordis.patch.yml      插入十二行 Loader（行名 = 十二个组件包名）
├── lib/index.js          组合包自身的空 host 半
├── components/<name>/    组件包：package.json + lib/{index.js,client.js} + locale/{zh,en}.json
├── dists/                组件 tarball（release.mjs 产物；npm 发布与 file: 目录安装都靠它）
├── tools/
│   ├── release.mjs           对齐版本 → 打包组件到 dists/ → 依赖改指向 → 打组合包 tgz
│   ├── publish.mjs           把自包含产物发布到 npm（--dry-run 可先检查）
│   ├── capture-previews.mjs  用 test/preview/ 生成 README 预览图
│   ├── make-demo-gif.mjs     屏幕录像 → README 动图（两遍调色板 + 体积自动降级）
│   └── patch-desktop.mjs     给桌面壳 app.asar 打「拖出文件」补丁（status/apply/restore）
├── test/
│   ├── harness-*.html        真浏览器 + 假宿主的断言页
│   ├── run-harness.mjs       通用 harness 跑法（静态服务 + 无头浏览器 + 收集报告）
│   └── preview/              预览图用的隔离页面（不含真实会话数据）
└── docs/
    ├── screenshots/      README 图（由 capture-previews.mjs 生成）
    └── PUBLISH.md        发布到 GitHub 的一次性检查清单（建仓库、首推、自检）
```

**为什么一个功能一个包**：DSH 的 `client-modules` 只把「包根行」认作客户端行，子路径行不会加载浏览器半。
所以「一个开关 = 一个 Loader 行 = 一个包」是硬约束，不能合并成单包多行。host 半留一个空 `apply` 只为占位。

## 2. 每个组件依赖的 DSH 内部契约

改组件前先对一下这张表；DSH 升级后失效，多半是某一行的后缀变了。

| 组件 | 依赖的契约 |
|---|---|
| `sidebar` | `[class*="_sidebarCol"]`、`[class*="_root"]`、`[class*="_frame"]`、`html[data-windows-titlebar]` |
| `composer` | `[class*="_composerSeat"] [class*="_card"]`、`--dsw-specific-input-major`、`data-phase` 三态 |
| `compact` | `remote.commands.execute(sessionId, "/compact", [])` |
| `image-menu` | `[role="dialog"][aria-modal="true"]`、`[class*="_close"]`、`<html data-platform>` |
| `plugin-drop` | `[data-install-phase="idle"]`、`[class*="installDialog"]`/`installField`/`installSafetyText`、`button[class*="wide"]`、`remote.pluginManager.*`、`window.__DSH_HOST_PATHS__` |
| `plugin-uninstall` | `[data-plugin-panel]`、`li[data-plugin-package]`、`[class*="cardEnd"]`、`require("@deepseek-ai/dsh-client-ui-primitives")` |
| `motion` | `[class*="_spinnerMotion"]`、`[class*="_spinnerArc"]`，且只覆盖 `prefers-reduced-motion: reduce` 分支 |
| `file-drag` | `[data-presented-file]`/`[data-review-file]`（路径在 `title`）、`a[href]` 各写法、`window.__DSH_DRAG_OUT__` |
| `session-delete` | `[data-row-key^="session:"]`（会话行）、归档按钮的 `aria-label`（归档 / 取消归档，中英四种）、`[data-modal-autofocus]`、`window.__DSH_SESSION_DELETE__` |
| `send-keymap` | `contenteditable` 编辑器、发送按钮的 `aria-label`（发送消息 / 排队发送 / 插话发送 / Send message / Queue send / Steer send）、`aria-activedescendant` |
| `sidebar-tabs` | `[data-dockkit-strip]`、`[data-dockkit-strip-tabs]`、`[data-dockkit-tab]`、`[data-dockkit-tab-close]`（点它 = 走 DSH 自己的关闭路径）、`[data-dockkit-add-tab]`、`[data-dockkit-strip-fill]` |
| `file-link-menu` | `ctx.remote.session.openWorkspacePath({ path, action: "reveal" })`（宿主自带，**不要新增 asar 通道**）、`ctx.sessions.list`（取 cwd）、`button[class*="fileLink"]` / `button[class*="fileMention"]`（`title` 是路径）、`[data-presented-file]`、`[data-review-file]`、`a[href]` |

## 3. 八个坑（都是真踩出来的）

1. **`Button` 是 `forwardRef` 的产物**：`typeof Button === "object"`。判断「组件拿没拿到」只能判空，
   不能判 `typeof === "function"`——3.8.0 因为这一条整版失效（按钮和确认框全空）。
2. **`data-phase` 有三种值**：`active`（有消息）/ `hero`（新会话首屏）/ `settling`（过渡态）。
   把样式挂在 `[data-phase="active"]` 上，新会话首屏就不生效——3.9.2 的 bug 就是这个。
3. **插件包里能直接 `require` 平台种子模块**：`react`、`react/jsx-runtime`、`react-dom`、`react-dom/client`、
   `@deepseek-ai/dsh-client-ui-primitives`、`@deepseek-ai/dsh-client-store`、`@deepseek-ai/dsh-client-ui-slots`、
   `@deepseek-ai/cordis`。这是「用真组件而不是仿一个」的唯一途径。
4. **cordis 只放行 `exports.inject` 里声明的服务**：没声明的 `ctx.remote` 会**抛错**（不是 undefined）。
   `remote` 与 `remote.pluginManager` 是两个独立键，都要写。
5. **类名带构建哈希**（如 `Dc7zOa_composerSeat`）：只能匹配后缀 `[class*="_composerSeat"]`。
   **`@keyframes` 名也被作用域化**，不要引用 DSH 的动画名，自己定义。
6. **`app.asar` 只能等长就地改写**：任何「重建 asar」的做法都会破坏 4 字节对齐，DSH 起不来。
   `tools/patch-desktop.mjs` 走的是等长替换 + `node --check` 校验 + 进程占用检查。
   **不要在里面写死 DSH 的安装路径**：它按「环境变量 `DSH_ASAR` → `%LOCALAPPDATA%\DSHAzurePatch\install-dir.txt`
   （`azure-patch.ps1` 记的）→ 正在运行的 DSH 进程 → 常见安装位置 → 报错并要求 `-InstallDir`」的顺序去发现。
   只有 `C:\temp\Deeseek Agent` 作为历史位置留在最后一档；判断「DSH 是否在运行」也是拿运行进程推出来的
   asar 路径来比对，指向副本时不拦。
7. **安装按钮不能等 IPC**：`listBundles()` 是一趟重 IPC，等它返回再放行点击会让按钮僵住几百毫秒。
   现在的做法是「对话框一出现就预读库存 + 点击时同步决策」。
8. **不要用 PowerShell 改写 UTF-8 项目文件**：会按 GBK 读坏（这个仓库历史上坏过两次）。
   用编辑器 / `edit` 工具；批量改脚本用 Node 或 Python 读写。
9. **客户端模块的解析结果会缓存到进程重启**：`client/modules` 把「包名 → client.js 路径」记在内存里
   （源码注释原话：owning-tree base URL *until restart*）。所以**任何改变客户端文件落点的安装/升级都必须重启**，
   否则旧路径失效 → 该行被静默从客户端表里摘掉，表现是「插件在跑、样式和按钮全没、也没有报错」。
   3.10.2 从「八个小包平铺在 profile」改成「组件装在组合包自己的 node_modules 里」时就踩了这个：
   装完不重启，主题直接消失。改安装布局的版本，发版说明里要写清「必须重启」。

## 4. 测试：真浏览器 + 假宿主

没有单测框架。每个组件有一个 harness 页面，里面搭一份 DSH 的假骨架（根节点、类名后缀、`data-*`），
加载真实的 `client.js`，然后用**计算样式 / DOM 状态**断言。跑法：

```powershell
$env:CHROME_BIN="C:\path\to\chrome-headless-shell.exe"   # 或任何 Chromium

node test\run-harness.mjs harness-composer.html components\composer\lib\client.js
node test\run-harness.mjs harness.html          components\image-menu\lib\client.js
node test\run-harness.mjs harness-plugin-uninstall.html components\plugin-uninstall\lib\client.js
node test\run-harness.mjs harness-file-drag.html    components\file-drag\lib\client.js
node test\run-harness.mjs harness-drop.html         components\plugin-drop\lib\client.js
node test\run-harness.mjs harness-motion.html       components\motion\lib\client.js --force-prefers-reduced-motion
node test\run-harness.mjs harness-sidebar-tabs.html components\sidebar-tabs\lib\client.js
node test\run-harness.mjs harness-file-link-menu.html components\file-link-menu\lib\client.js
```

当前基线：7 / 44 / 38 / 39 / 83 / 10 / 28 / 37 全部通过。报告同时写到 `test/last-report.json`。

两条规矩：

- **每次都要做反向验证**：故意改坏一处（换个选择器、去掉一个判断），确认断言真的会红。
  不能红过的断言等于没有断言。
- **打包后复跑**：解开 `dists/<包>-<版本>.tgz`，对包里的 `lib/client.js` 再跑一遍，
  防止「源码对、包里是旧的」。

harness 里的假 `Button`/`Modal` 要照着真身写形状（`Button` 用 `{ $$typeof, render }` 这种 forwardRef 形状），
否则上面第 1 条坑永远测不出来。

## 5. 预览图

```powershell
$env:CHROME_BIN="...\chrome-headless-shell.exe"
node tools\capture-previews.mjs        # → docs/screenshots/*.png
```

剩三张静图都由 `test/preview/` 的隔离页面 + 真实组件的 `client.js` 渲染：图片右键菜单（浅色/深色）、关闭按钮避让。
夹具图片在 `test/preview/assets/`。主题本身、拖入对话框、拖出文件这些**不再用示意图**——README 里用的是真实截图与录屏，
仿制的示意图（`theme.png` / `showcase.png` / `plugin-drop.png`）已删除，别再往仓库里加，真实素材更有说服力。

### 动图

`docs/screenshots/*.gif` 由录屏裁出来，不进 `capture-previews.mjs`（静态页拍不出手势）：

```powershell
$env:FFMPEG_BIN="...\ffmpeg.exe"
node tools\make-demo-gif.mjs --in 拖入.mkv --out docs/screenshots/drop-in.gif `
     --start 3.2 --duration 7 --width 960 --fps 14 --crop 1200:760:80:60
```

- 两遍法：先 `palettegen` 采样本片专用调色板，再 `paletteuse` 上色；一句 `-vf scale` 硬压会又脏又大；
- 体积超标（默认 >4 MB）自动降级：颜色 192→128→96→64→48、帧率、宽度依次让步，五档都不行才报错退出 4；
- 实测：**近乎静止的界面录屏** 6 秒 960px/12fps ≈ 1.5 MB；**高动态画面**（游戏、视频流）同参数会到 8 MB+，
  所以动图只适合界面操作，别指望用它录动画效果；
- `--crop` 在缩放前按源视频像素裁剪，先裁后缩比反过来锐；
- 两条动图的取段：`drop-in.gif` 0.5–3.8 秒（松手瞬间在 2.6 秒）、`drag-out.gif` 0.3–4.3 秒（落盘在 2.8 秒，末尾留 1 秒看结果）；
- 演示「拖出」时拖的是 `test/preview/assets/azure-bloom.png`（azure 光晕壁纸，1400×900）。
  **别拿界面截图当被拖的图片**：截图拖进图片查看器后像"另一个 DSH 窗口"，观众会看岔（踩过一次）；
- 录屏用「截图工具 → 录制」框选 DSH 窗口，5–12 秒足够。**别用 Xbox Game Bar 的 `Win+Alt+R`：
  它录的是当前聚焦的游戏窗口**，在游戏上按快捷键会得到一段游戏录像（这个坑踩过一次）。

## 6. 发版

```powershell
node tools\release.mjs 3.13.0     # 对齐版本 → dists/*.tgz → 装配自包含 tgz 到上级目录
```

脚本做三件事，顺序别搞反：

1. 对齐十二个 `package.json` 的版本 + 组件里诊断用的版本字符串（`plugin-drop` / `plugin-uninstall` / `file-drag` / `session-delete` / `send-keymap` / `sidebar-tabs` / `file-link-menu`）；
2. 每个组件 `npm pack` 到 `dists/`，并清掉旧版本（仓库只留当前一套）；
3. **装配自包含包**：临时目录里放 `lib/`、`cordis.patch.yml`、README、LICENSE，十二个组件的源码目录
   复制进 `node_modules/`，依赖改写成版本号 + `bundledDependencies`，再 `npm pack` 到上级目录。
   这就是用户拖进对话框的那个 tgz。

- 仓库里的 `package.json` 保持相对 `file:./dists/...` 依赖（给「目录安装」用），自包含只发生在装配副本里；
- 组件依赖**不能指向目录**：pnpm 按路径锁进 lockfile，规格不变就永远拿旧副本（3.4.0 的新代码就是这样没生效的）；
- `dists/*.tgz` 是构建产物，但**要提交进 git**（`file:` 目录安装与自包含装配都靠它）；
  fossil 那边是忽略的（`*.tgz`），因为随时能用 `release.mjs` 重新生成；
- **新增/删除组件行 = 行结构变化**，装完必须重启 DSH；纯代码改动装完即生效。

### 发到 npm

`dsh-ui-theme-azure` 这个包名目前在 npm 上没人占用。发布前先 `npm login`，然后：

```powershell
node tools\publish.mjs --dry-run   # 只自检（会核对产物里是否真的带全部组件）
node tools\publish.mjs             # 真发
```

只发**一个**包：组件已经装在自包含产物的 `node_modules/` 里，npm 上不需要存在组件包，
所以不用「先发组件、再发组合包」，也不需要临时改写依赖。

## 7. 分发的硬约束（实测结果）

| 安装形态 | 结果 |
|---|---|
| **自包含 tgz**（`release.mjs` 的产物，组件在包内 `node_modules/`） | ✅ 任意机器都能装，不联网。**这是 README 推荐给用户的路径** |
| 薄 tgz（依赖写成 `file:./dists/...`） | ❌ pnpm 把包内相对 `file:` 解析到**导入方**目录：`ENOENT ...\profile\dists\xxx.tgz` |
| `github:` / `git+https:` | ❌ 同一个原因失败（同一个 ENOENT） |
| `file:<clone 目录>`（带前缀） | ✅ 十二个包都装上，但目录得留着、更新要重装。**改代码时用这个** |
| 裸目录路径（不带 `file:`） | ❌ pnpm 当成 `link:`，只链一个目录，**不装依赖** → 十二行 Loader 找不到包 |
| npm（自包含 tgz） | ✅ 只需要发一个包 |

关键点：pnpm 解析依赖包内部 `file:` 依赖时，基准是 importer（profile），不是依赖包自己；
而 DSH 的 **Loader 解析插件名用的是补丁文件所在目录**（`vendor/include` 里
`ctx.baseUrl = new URL('.', 补丁文件)`；浏览器半由 `client/modules` 用同一个 baseUrl 调 `resolveSync`）。
所以「组件随包携带 + 依赖写成版本号 + `bundledDependencies`」是唯一能同时满足双方的分发形态，
由 `tools/release.mjs` 装配、`tools/publish.mjs` 发布。改动发布逻辑时，别把这两个约束搞反。

## 8. 桌面壳补丁（只有 `file-drag` 与 `session-delete` 需要）
```powershell
node tools\patch-desktop.mjs status     # 未打 / 已打旧版 / 已打最新
node tools\patch-desktop.mjs apply      # DSH 必须完全退出；会先备份 app.asar.bak-drag-out
node tools\patch-desktop.mjs restore
```

四处等长改写：`lib/main.js` 补 `ipcMain.on("dsh-ext:start-drag")` 与 `ipcMain.handle("dsh-ext:sdel")`，preload 补
`window.__DSH_DRAG_OUT__.file(path, icon)` 与 `window.__DSH_SESSION_DELETE__.remove(id)`。DSH 升级会覆盖补丁，升级后重跑 `status`。

> **`file-link-menu` 的「在资源管理器中打开」不走这里**：它用宿主已有的
> `session.openWorkspacePath({ action: "reveal" })`（见第 2 节表格），不需要改 app.asar。别为它加第三条 IPC 通道。

## 9. 诊断

用户报「没反应」时**先读诊断再猜**。诊断都写在渲染进程的 `localStorage`：

| 组件 | 键 |
|---|---|
| `plugin-drop` | `dsh:plugin-drop:diag` |
| `plugin-uninstall` | `dsh:plugin-uninstall:diag`（含 `loadError`） |
| `file-drag` | `dsh:file-drag:diag`（含 `link-unresolved` 的 href） |
| `file-drag`（探针） | `dsh:file-drag:probe` |
| `motion` | `dsh:theme-azure-motion:diag` |
| `session-delete` | `dsh:session-delete:diag` |
| `send-keymap` | `dsh:send-keymap:diag` |
| `sidebar-tabs` | `dsh:sidebar-tabs:diag`（`menu-open` / `close-others` / `close-all` 等） |
| `file-link-menu` | `dsh:file-link-menu:diag`（`menu-open` / `reveal-ok` / `reveal-failed` 等） |

读法：在 DevTools Console 里 `localStorage.getItem("dsh:plugin-drop:diag")`，或直接扫
`%APPDATA%\@deepseek-ai\dsh-desktop\Local Storage\leveldb`。

## 10. 逆向 DSH 内部实现的套路

这个仓库的所有契约都是这么挖出来的，不随仓库提供脚本，但方法值得记：

1. `app.asar` 是一个 pickle 头 + JSON 目录 + 文件数据。读出目录后可以按偏移取任意文件；
   注意数据区起点是 `8 + headerSize`（不是 16 + headerSize，差 8 字节会读出乱码）。
2. 客户端 bundle 里的类名是「构建哈希 + `_后缀`」，所以搜索时要按后缀搜，不要搜完整类名。
3. `data-*` 属性最稳：`find-data-attrs` 式的全量统计能快速看出哪个属性是跨版本稳定的锚点。
4. 插件诊断写进 `localStorage` 是最省事的可观测手段——用户贴一段 JSON 就能定位。
