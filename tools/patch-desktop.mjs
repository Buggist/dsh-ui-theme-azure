/**
 * 给 DSH 桌面壳打「拖出文件」补丁（app.asar）。
 *
 *   node tools/patch-desktop.mjs status     # 看当前是否打过
 *   node tools/patch-desktop.mjs apply      # 打补丁（自动备份一次）
 *   node tools/patch-desktop.mjs restore    # 从备份恢复
 *
 * 为什么必须改应用本体：
 *   网页（渲染进程）发不起带真实文件的 OS 拖拽；Electron 里唯一入口是主进程的
 *   `webContents.startDrag({ file, icon })`。DSH 的 preload 只暴露了 dsh-desktop:* 那组通道，
 *   没有拖拽通道，所以 main.js 要有 ipcMain 处理器、preload 要把它 expose 给页面。
 *
 * 为什么是「等长原地改写」而不是重新打包归档：
 *   3.5.0 第一版补丁把归档整个重建了一遍（重排 offset），结果 DSH 启动失败：
 *   `Unexpected end of JSON input`。原因是 asar 的头部长度/offset 都要求 4 字节对齐，
 *   重建时头部 JSON 长度差了 1 个字节，读端算出的数据起点跟着错位，所有文件内容都偏了。
 *   现在的做法是**一个字节都不动头部**：把两处补丁写进原文件里的「注释占位」——
 *   找一段顶层注释，用等长的代码 + 空格替换掉，文件大小、offset、头部全都保持不变，
 *   归档结构没有任何改动，只有那两个文件里的一小段字节变了。
 *
 * 写之前还会做语法自检：把改好的 main.js / preload 落成临时文件跑 `node --check`，
 * 语法不过就不写。
 *
 * 注意事项：
 *   - DSH 必须完全退出（托盘菜单「退出」），文件被占用时写不进去；
 *   - DSH 升级会覆盖 app.asar，届时重跑 apply 即可（status 能看出来失效）；
 *   - 自动备份 app.asar.bak-drag-out（只备份一次，保留最早的原件）。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, execSync } from "node:child_process";
import { createHash } from "node:crypto";

/**
 * 定位 DSH 的 app.asar。
 *
 * **不写死任何一台机器上的路径**（3.11.5 之前写死的是 `C:\temp\Deeseek Agent`：
 * 用户把 DSH 装在别处、或者干脆是别的机器，就必然是错的）。探测顺序：
 *   1. 环境变量 `DSH_ASAR`：`azure-patch.ps1` 用它把已解析的路径传进来，测试也用它指副本；
 *   2. 环境变量 `DSH_INSTALL_DIR`：直接给安装目录（`resources\app.asar` 的上一级）；
 *   3. `%LOCALAPPDATA%\DSHAzurePatch\install-dir.txt`：上次 `azure-patch.ps1` 记住的位置，两个脚本共用；
 *   4. **正在运行的 DSH 进程的 exe 目录**：最可靠，但只有 DSH 开着时可用；
 *   5. 常见安装位置（`%LOCALAPPDATA%\Programs\@deepseek-ai\dsh-desktop`、`Program Files\...`、
 *      `%LOCALAPPDATA%\Programs\DeepSeek Harness` 等）；
 *   6. 历史位置 `C:\temp\Deeseek Agent`，放在**最后**兜底。
 * 全都没命中就报错并说明怎么指定——绝不猜一个路径去改。
 */
const asarOf = (dir) => path.join(dir, "resources", "app.asar");

/** `azure-patch.ps1` 记下的安装目录。 */
function cachedInstallDir() {
  const base = process.env.LOCALAPPDATA;
  if (!base) return "";
  try {
    return fs.readFileSync(path.join(base, "DSHAzurePatch", "install-dir.txt"), "utf8").trim();
  } catch (_error) {
    return "";
  }
}

/** 正在运行的 DSH 的 exe 全路径（没在跑就返回空串）。 */
function runningDshExe() {
  if (process.platform !== "win32") return "";
  try {
    const out = execSync(
      "powershell -NoProfile -NonInteractive -Command \"(Get-Process -Name 'DeepSeek Harness' -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Path)\"",
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], windowsHide: true }
    );
    return out.trim();
  } catch (_error) {
    return "";
  }
}

/** 候选安装目录（按可信度从高到低）。 */
function installDirs() {
  const dirs = [];
  const add = (dir) => {
    if (dir !== "" && dir !== undefined && dir !== null) dirs.push(dir);
  };
  add(process.env.DSH_INSTALL_DIR ?? "");
  add(cachedInstallDir());
  const exe = runningDshExe();
  if (exe !== "") add(path.dirname(exe));
  const local = process.env.LOCALAPPDATA ?? "";
  if (local !== "") {
    add(path.join(local, "Programs", "@deepseek-ai", "dsh-desktop"));
    add(path.join(local, "@deepseek-ai", "dsh-desktop"));
    add(path.join(local, "Programs", "DeepSeek Harness"));
  }
  add(path.join(process.env.ProgramFiles ?? "C:\\Program Files", "@deepseek-ai", "dsh-desktop"));
  add(path.join(process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)", "@deepseek-ai", "dsh-desktop"));
  add("C:\\temp\\Deeseek Agent"); // 历史位置：最后兜底
  return dirs;
}

function resolveAsar() {
  const explicit = process.env.DSH_ASAR;
  // 明确指定就照用：路径不存在也让后面读文件时报错，别静默换成别的目标
  if (explicit !== undefined && explicit !== "") return explicit;
  for (const dir of installDirs()) {
    const file = asarOf(dir);
    if (fs.existsSync(file)) return file;
  }
  throw new Error(
    "找不到 DSH 的 app.asar。可以这样指定：\n"
    + "  · DSH 开着的时候直接跑本脚本（会从正在运行的进程里读安装路径）；\n"
    + "  · 设环境变量 DSH_ASAR=<...\\resources\\app.asar>，或 DSH_INSTALL_DIR=<安装目录>；\n"
    + "  · 用 tools\\patch-all.bat -InstallDir \"C:\\...\\DeepSeek Harness\"。"
  );
}

let asarPath;
try {
  asarPath = resolveAsar();
} catch (error) {
  console.error(String(error.message ?? error));
  process.exit(2);
}
const backupPath = `${asarPath}.bak-drag-out`;
const command = process.argv[2] ?? "status";
const MARKER = "dsh-ext-drag-out";
/** 第二组补丁（删除会话）的标记；和拖出互不干扰，各占一个注释位。 */
const SDEL_MARKER = "dsh-ext-sdel";

const ICON_PNG =
	"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

/** main.js：ipcMain 与 nativeImage 已经在文件顶部 import；第三个参数是页面给的拖拽图标（可省）。 */
const MAIN_PATCH =
	`/*${MARKER}:p1i*/;try{ipcMain.on("dsh-ext:start-drag",(e,p,i)=>{try{if(typeof p==="string"&&p)e.sender.startDrag({file:p,icon:nativeImage.createFromDataURL(typeof i==="string"&&i.length>64?i:"${ICON_PNG}")})}catch{}})}catch{}`;

/** preload：把「开始拖出」暴露给页面，带上可选的拖拽图标。 */
const PRELOAD_PATCH =
	`/*${MARKER}:p2i*/;try{electron.contextBridge.exposeInMainWorld("__DSH_DRAG_OUT__",{file:(p,i)=>electron.ipcRenderer.send("dsh-ext:start-drag",p,typeof i==="string"?i:"")})}catch{}`;

/**
 * main.js：删除一个会话的日志目录。
 *
 * 这是全仓库唯一一处「删用户数据」的代码，所以三道校验一道不少：
 *   1. id 必须长成 `session-<uuid>`，别的字符串一律拒绝；
 *   2. 目标路径必须是 `<DSH_HOME>/sessions/<一级目录>/<id>`，目录名就是那个 id；
 *   3. 目录里必须真的有 `session.v<N>.jsonl[.zstd]`，否则不认。
 * 任一条不满足就什么都不删。删失败（会话还开着、文件被占用）把原因带回页面，不静默吞掉。
 * 页面用 `window.__DSH_SESSION_DELETE__.remove(id)` 调到它。
 *
 * **只能用 main.js 顶部已经 import 进来的绑定**：那个文件 `"type": "module"`，
 * 模块里根本没有 `require`。3.11.0~3.11.4 用的 `require("fs")` 会在求值时抛
 * ReferenceError，被本段自己的 try/catch 吞掉 —— 于是 `ipcMain.handle` 从未注册，
 * 页面侧只看到 `No handler registered for 'dsh-ext:sdel'`（3.11.5 修的就是这个）。
 * 现在用的都是现成的导入：`ipcMain`（electron）、`join`（node:path）、
 * `homedir`（node:os）、`readdirSync` / `existsSync` / `rmSync`（node:fs）。
 * `test/session-delete-patch.mjs` 现在**不再提供 require**，谁再写回去就直接测试失败。
 */
const SDEL_MAIN_PATCH =
	`/*${SDEL_MARKER}:p3i*/;try{ipcMain.handle("dsh-ext:sdel",(e,v)=>{const R=join(process.env.DSH_HOME||join(homedir(),".dsh"),"sessions"),ID=/^session-[0-9a-f-]{36}$/,LOG=/^session\\.v\\d+\\.jsonl/;if(!ID.test(v))return{ok:0,err:"bad id"};let n=0,E="";try{for(const d of readdirSync(R)){const c=join(R,d,v);if(!existsSync(c)||!readdirSync(c).some(x=>LOG.test(x)))continue;rmSync(c,{recursive:true,force:true});n++}}catch(x){E=String(x.message||x)}return{ok:n,err:E}})}catch{}`;

/**
 * 3.11.0~3.11.4 打进去的那一版（用了 `require`，在 ESM 里必然失效）。
 * 保留原文是为了 apply 时能**原地换掉**它 —— 只认标记的话，坏代码会一直躺在 app.asar 里。
 */
const BROKEN_SDEL_MAIN_PATCH =
	`/*${SDEL_MARKER}:p3i*/;try{const F=require("fs"),P=require("path"),O=require("os"),R=P.join(process.env.DSH_HOME||P.join(O.homedir(),".dsh"),"sessions"),ID=/^session-[0-9a-f-]{36}$/,LOG=/^session\\.v\\d+\\.jsonl/;ipcMain.handle("dsh-ext:sdel",(e,v)=>{if(!ID.test(v))return{ok:0,err:"bad id"};let n=0,E="";try{for(const d of F.readdirSync(R)){const c=P.join(R,d,v);if(!F.existsSync(c)||!F.readdirSync(c).some(x=>LOG.test(x)))continue;F.rmSync(c,{recursive:true,force:true});n++}}catch(x){E=String(x.message||x)}return{ok:n,err:E}})}catch{}`;

/** preload：把「删除会话」暴露给页面。 */
const SDEL_PRELOAD_PATCH =
	`/*${SDEL_MARKER}:p4i*/;try{electron.contextBridge.exposeInMainWorld("__DSH_SESSION_DELETE__",{remove:v=>electron.ipcRenderer.invoke("dsh-ext:sdel",v)})}catch{}`;

/** 3.5.0 装过的旧版补丁（不带图标参数）。保留原文是为了能原地升级成新版。 */
const LEGACY_MAIN_PATCH =
	`/*${MARKER}:p1*/;try{ipcMain.on("dsh-ext:start-drag",(e,p)=>{try{if(typeof p==="string"&&p)e.sender.startDrag({file:p,icon:nativeImage.createFromDataURL("${ICON_PNG}")})}catch{}})}catch{}`;
const LEGACY_PRELOAD_PATCH =
	`/*${MARKER}:p2*/;try{electron.contextBridge.exposeInMainWorld("__DSH_DRAG_OUT__",{file:p=>{if(typeof p==="string"&&p)electron.ipcRenderer.send("dsh-ext:start-drag",p)}})}catch{}`;

/* ───────────── 归档读取 ───────────── */

function readAsar() {
	const buffer = fs.readFileSync(asarPath);
	const jsonLength = buffer.readUInt32LE(12);
	const header = JSON.parse(buffer.subarray(16, 16 + jsonLength).toString("utf8"));
	const dataStart = 16 + jsonLength;
	const entries = [];
	(function walk(node, prefix) {
		if (node.files === undefined) {
			entries.push({ path: prefix, entry: node });
			return;
		}
		for (const [name, child] of Object.entries(node.files)) walk(child, prefix === "" ? name : `${prefix}/${name}`);
	})(header, "");
	return { buffer, header, dataStart, entries };
}

function fileOf(entries, wanted) {
	return entries.find((item) => item.path === wanted);
}

function contentOf(buffer, dataStart, item) {
	const offset = dataStart + Number(item.entry.offset);
	return buffer.subarray(offset, offset + item.entry.size);
}

function status() {
	const { buffer, dataStart, entries } = readAsar();
	const mainItem = fileOf(entries, "lib/main.js");
	const preloadItem = fileOf(entries, "lib/preload-app.cjs");
	const mainText = mainItem === undefined ? "" : contentOf(buffer, dataStart, mainItem).toString("utf8");
	const preloadText = preloadItem === undefined ? "" : contentOf(buffer, dataStart, preloadItem).toString("utf8");
	const drag = mainText.includes(`${MARKER}:p1i`) && preloadText.includes(`${MARKER}:p2i`);
	const sdel = mainText.includes(`${SDEL_MARKER}:p3i`) && preloadText.includes(`${SDEL_MARKER}:p4i`);
	// 3.11.0~3.11.4 的删除补丁在 ESM 里根本注册不上（用了 require），标记在、功能无 —— 必须单独报出来
	const sdelBroken = mainText.includes(BROKEN_SDEL_MAIN_PATCH);
	const legacy = mainText.includes(`${MARKER}:p1*/`) && preloadText.includes(`${MARKER}:p2*/`);
	const label = sdelBroken ? "删除补丁是旧版（用了 require，ESM 里无效）：跑一次 apply 修复"
		: drag && sdel ? "已打补丁（拖出 + 删除会话）"
		: drag ? "已打补丁（只有拖出，缺「删除会话」，再跑一次 apply）"
		: legacy ? "已打旧版补丁（再跑一次 apply 可升级）"
		: sdel ? "状态异常：有删除补丁但没有拖出补丁，先 restore 再 apply"
		: "未打补丁";
	console.log(`app.asar: ${asarPath}`);
	console.log(`备份: ${fs.existsSync(backupPath) ? backupPath : "（无）"}`);
	console.log(`状态: ${label}`);
	console.log(`  拖出 window.__DSH_DRAG_OUT__          ${drag ? "有" : "无"}`);
	console.log(`  删除 window.__DSH_SESSION_DELETE__    ${sdel ? "有" : "无"}`);
	return drag && sdel;
}

/**
 * 把已打的旧版补丁原地升级成新版：旧代码后面是我们当年补的空格，
 * 从旧代码结尾往后吃空格，得到这块区域的可用长度，再用新代码 + 空格填满同样的字节数。
 */
function upgradeSlot(source, legacyCode, newCode) {
	const at = source.indexOf(legacyCode);
	if (at < 0) return null;
	let end = at + legacyCode.length;
	while (source[end] === " ") end++;
	const room = end - at;
	const need = Buffer.byteLength(newCode, "utf8");
	if (need > room) return null;
	return { text: source.slice(0, at) + newCode + " ".repeat(room - need) + source.slice(end), room };
}

/* ───────────── 找「可替换的注释占位」 ───────────── */

/**
 * 在源码里找一段**顶层注释**（`/* … *​/`），它的字节数不小于补丁代码。
 * 顶层 = 不在字符串里、且花括号深度为 0——这样的位置用语句替换注释是合法的。
 * 返回 { text, offset, size }：替换后的整段文本、注释在源文本里的偏移、原注释字节数。
 */
function findCommentSlot(source, code) {
	const codeBytes = Buffer.byteLength(code, "utf8");
	let depth = 0;
	let index = 0;
	while (index < source.length) {
		const ch = source[index];
		if (ch === '"' || ch === "'" || ch === "`") {
			const quote = ch;
			index++;
			while (index < source.length) {
				if (source[index] === "\\") {
					index += 2;
					continue;
				}
				if (source[index] === quote) {
					index++;
					break;
				}
				index++;
			}
			continue;
		}
		if (ch === "/" && source[index + 1] === "/") {
			const end = source.indexOf("\n", index);
			index = end < 0 ? source.length : end + 1;
			continue;
		}
		if (ch === "/" && source[index + 1] === "*") {
			const end = source.indexOf("*/", index + 2);
			if (end < 0) return null;
			const block = source.slice(index, end + 2);
			const blockBytes = Buffer.byteLength(block, "utf8");
			if (depth === 0 && blockBytes >= codeBytes) {
				const padded = code + " ".repeat(blockBytes - codeBytes);
				const text = source.slice(0, index) + padded + source.slice(index + block.length);
				return { text, offset: index, size: block.length, bytes: blockBytes };
			}
			index = end + 2;
			continue;
		}
		if (ch === "{") depth++;
		else if (ch === "}") depth = Math.max(0, depth - 1);
		index++;
	}
	return null;
}

/** 语法自检：落成临时文件跑 node --check，语法不过就不写。 */
function syntaxCheck(source, extension) {
	const file = path.join(os.tmpdir(), `dsh-patch-check-${Date.now()}${extension}`);
	fs.writeFileSync(file, source, "utf8");
	try {
		execFileSync(process.execPath, ["--check", file], { stdio: ["ignore", "pipe", "pipe"] });
	} finally {
		fs.rmSync(file, { force: true });
	}
}

/* ───────────── 占用检查 ───────────── */

function assertDshClosed() {
	if (process.platform !== "win32") return;
	const exe = runningDshExe();
	if (exe === "") return; // DSH 没在跑，随便改
	// 目标是「正在运行的那一份」才拦；指向副本（自测、离线修复）时不拦
	const liveAsar = asarOf(path.dirname(exe));
	if (path.resolve(asarPath) !== path.resolve(liveAsar)) return;
	const locked = new Error("DSH 还在运行：请从托盘菜单「退出」把它完全关掉（只关窗口不算），等两三秒后再运行本脚本。");
	locked.exitCode = 2;
	throw locked;
}

/* ───────────── 打补丁 ───────────── */

function apply() {
	assertDshClosed();
	const { buffer, dataStart, entries } = readAsar();
	const mainItem = fileOf(entries, "lib/main.js");
	const preloadItem = fileOf(entries, "lib/preload-app.cjs");
	if (mainItem === undefined || preloadItem === undefined) {
		throw new Error("app.asar 里找不到 lib/main.js 或 lib/preload-app.cjs");
	}
	const mainText = contentOf(buffer, dataStart, mainItem).toString("utf8");
	const preloadText = contentOf(buffer, dataStart, preloadItem).toString("utf8");
	const full = (text) => text.includes(`${MARKER}:p1i`) && text.includes(`${SDEL_MARKER}:p3i`);
	// 旧版删除补丁（用 require 的那一版）在场时必须先修，不能因为「标记都在」就提前返回
	const hasBrokenSdel = mainText.includes(BROKEN_SDEL_MAIN_PATCH);
	if (!hasBrokenSdel && full(mainText) && preloadText.includes(`${MARKER}:p2i`) && preloadText.includes(`${SDEL_MARKER}:p4i`)) {
		console.log("已经打过补丁（拖出 + 删除会话），无需重复。");
		return;
	}
	if (!preloadText.includes('require("electron")')) throw new Error("preload 结构和预期不符");

	let mainNext = mainText;
	let preloadNext = preloadText;

	// 3.5.0 装过的旧版拖出补丁 → 先原地升级（不重新找注释，用旧代码后面那块空格当空间）
	if (mainNext.includes(`${MARKER}:p1*/`) && preloadNext.includes(`${MARKER}:p2*/`)) {
		const mainUpgraded = upgradeSlot(mainNext, LEGACY_MAIN_PATCH, MAIN_PATCH);
		const preloadUpgraded = upgradeSlot(preloadNext, LEGACY_PRELOAD_PATCH, PRELOAD_PATCH);
		if (mainUpgraded === null || preloadUpgraded === null) {
			throw new Error("旧版补丁的占位空间不够升级：先 restore 再 apply（会重新挑更大的注释位）");
		}
		mainNext = mainUpgraded.text;
		preloadNext = preloadUpgraded.text;
		console.log(`旧版拖出补丁就地升级：main.js 可用 ${mainUpgraded.room} 字节，preload 可用 ${preloadUpgraded.room} 字节`);
	}

	// 3.11.0~3.11.4 的删除补丁用了 `require`（main.js 是 ESM，没有 require）→ 原地换掉。
	// 这一段是「已经打坏了」的现场修复：只认标记的话，坏代码会一直留在 app.asar 里。
	if (mainNext.includes(BROKEN_SDEL_MAIN_PATCH)) {
		const repaired = upgradeSlot(mainNext, BROKEN_SDEL_MAIN_PATCH, SDEL_MAIN_PATCH);
		if (repaired === null) {
			throw new Error("旧版删除补丁的占位空间不够换新：先 restore 再 apply（会重新挑更大的注释位）");
		}
		mainNext = repaired.text;
		console.log(`旧版删除补丁就地修复：旧 ${Buffer.byteLength(BROKEN_SDEL_MAIN_PATCH)} 字节 → 新 ${Buffer.byteLength(SDEL_MAIN_PATCH)} 字节，占位 ${repaired.room} 字节`);
	}

	/** 把一条补丁装进这个文件的下一个够大的顶层注释位；已经装过就原样返回。 */
	function install(text, code, tag, label) {
		if (text.includes(tag)) {
			console.log(`${label}: 已有，跳过`);
			return text;
		}
		const slot = findCommentSlot(text, code);
		if (slot === null) {
			throw new Error(`${label} 里没有够大的顶层注释位：补丁 ${Buffer.byteLength(code, "utf8")} 字节。`
				+ "先 restore 再 apply 会重新挑位置；仍失败说明这一版 app.asar 没有余量，只能等 DSH 升级后再试。");
		}
		console.log(`${label}: 占用注释 ${slot.bytes} 字节，补丁 ${Buffer.byteLength(code, "utf8")} 字节`);
		return slot.text;
	}

	mainNext = install(mainNext, MAIN_PATCH, `${MARKER}:p1i`, "main.js 拖出");
	mainNext = install(mainNext, SDEL_MAIN_PATCH, `${SDEL_MARKER}:p3i`, "main.js 删除会话");
	preloadNext = install(preloadNext, PRELOAD_PATCH, `${MARKER}:p2i`, "preload 拖出");
	preloadNext = install(preloadNext, SDEL_PRELOAD_PATCH, `${SDEL_MARKER}:p4i`, "preload 删除会话");

	const mainOut = Buffer.from(mainNext, "utf8");
	const preloadOut = Buffer.from(preloadNext, "utf8");

	// 等长：字节数必须和原文件一模一样，否则文件大小会变
	if (mainOut.length !== contentOf(buffer, dataStart, mainItem).length) throw new Error("内部错误：main.js 长度不一致");
	if (preloadOut.length !== contentOf(buffer, dataStart, preloadItem).length) throw new Error("内部错误：preload 长度不一致");

	// 语法自检（在写盘之前）
	syntaxCheck(mainOut.toString("utf8"), ".mjs");
	syntaxCheck(preloadOut.toString("utf8"), ".cjs");
	console.log("语法自检通过");

	// 备份（只备份一次）
	if (!fs.existsSync(backupPath)) {
		fs.copyFileSync(asarPath, backupPath);
		console.log(`已备份原文件 → ${backupPath}`);
	}

	// 原地改写：只动这两个文件的数据区，头部一个字节不碰
	const handle = fs.openSync(asarPath, "r+");
	try {
		const mainAt = dataStart + Number(mainItem.entry.offset);
		fs.writeSync(handle, mainOut, 0, mainOut.length, mainAt);
		const preloadAt = dataStart + Number(preloadItem.entry.offset);
		fs.writeSync(handle, preloadOut, 0, preloadOut.length, preloadAt);
	} finally {
		fs.closeSync(handle);
	}

	// 复核：大小不变、头部不变、两处已变、其它字节不变
	const after = fs.readFileSync(asarPath);
	if (after.length !== buffer.length) throw new Error("复核失败：归档大小变了");
	const headerLength = 16 + buffer.readUInt32LE(12);
	if (createHash("sha1").update(buffer.subarray(0, headerLength)).digest("hex") !== createHash("sha1").update(after.subarray(0, headerLength)).digest("hex")) {
		throw new Error("复核失败：头部被改动了");
	}
	const mainAt = dataStart + Number(mainItem.entry.offset);
	const preloadAt = dataStart + Number(preloadItem.entry.offset);
	const mainRanges = [[mainAt, mainAt + mainOut.length]];
	const preloadRanges = [[preloadAt, preloadAt + preloadOut.length]];
	const inRange = (index, ranges) => ranges.some(([from, to]) => index >= from && index < to);
	let mismatches = 0;
	for (let index = 0; index < after.length; index++) {
		if (after[index] === buffer[index]) continue;
		if (inRange(index, mainRanges) || inRange(index, preloadRanges)) continue;
		mismatches += 1;
		if (mismatches > 8) break;
	}
	if (mismatches > 0) throw new Error(`复核失败：补丁范围外有 ${mismatches} 个字节变了`);
	const written = after.subarray(mainAt, mainAt + mainOut.length).toString("utf8");
	const writtenPreload = after.subarray(preloadAt, preloadAt + preloadOut.length).toString("utf8");
	for (const [text, tag, label] of [
		[written, `${MARKER}:p1i`, "main.js 拖出"],
		[written, `${SDEL_MARKER}:p3i`, "main.js 删除会话"],
		[writtenPreload, `${MARKER}:p2i`, "preload 拖出"],
		[writtenPreload, `${SDEL_MARKER}:p4i`, "preload 删除会话"],
	]) {
		if (!text.includes(tag)) throw new Error(`复核失败：${label} 没写进去`);
	}

	console.log(`已原地写入 ${asarPath}（大小不变：${after.length} 字节，头部未改动）`);
	console.log("请重启 DSH；验收：node tools/patch-desktop.mjs status");
}

function restore() {
	if (!fs.existsSync(backupPath)) throw new Error(`没有备份：${backupPath}`);
	assertDshClosed();
	fs.copyFileSync(backupPath, asarPath);
	console.log(`已从备份恢复 ${asarPath}`);
}

try {
	if (command === "apply") apply();
	else if (command === "restore") restore();
	else status();
} catch (error) {
	console.error(String(error.message ?? error));
	process.exit(error.exitCode ?? 1);
}
