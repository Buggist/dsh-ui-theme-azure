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

const DEFAULT_ASAR = "C:\\temp\\Deeseek Agent\\resources\\app.asar";
const asarPath = process.env.DSH_ASAR ?? DEFAULT_ASAR;
const backupPath = `${asarPath}.bak-drag-out`;
const command = process.argv[2] ?? "status";
const MARKER = "dsh-ext-drag-out";

const ICON_PNG =
	"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

/** main.js：ipcMain 与 nativeImage 已经在文件顶部 import；第三个参数是页面给的拖拽图标（可省）。 */
const MAIN_PATCH =
	`/*${MARKER}:p1i*/;try{ipcMain.on("dsh-ext:start-drag",(e,p,i)=>{try{if(typeof p==="string"&&p)e.sender.startDrag({file:p,icon:nativeImage.createFromDataURL(typeof i==="string"&&i.length>64?i:"${ICON_PNG}")})}catch{}})}catch{}`;

/** preload：把「开始拖出」暴露给页面，带上可选的拖拽图标。 */
const PRELOAD_PATCH =
	`/*${MARKER}:p2i*/;try{electron.contextBridge.exposeInMainWorld("__DSH_DRAG_OUT__",{file:(p,i)=>electron.ipcRenderer.send("dsh-ext:start-drag",p,typeof i==="string"?i:"")})}catch{}`;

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
	const current = mainText.includes(`${MARKER}:p1i`) && preloadText.includes(`${MARKER}:p2i`);
	const legacy = mainText.includes(`${MARKER}:p1*/`) && preloadText.includes(`${MARKER}:p2*/`);
	console.log(`app.asar: ${asarPath}`);
	console.log(`备份: ${fs.existsSync(backupPath) ? backupPath : "（无）"}`);
	console.log(`状态: ${current ? "已打补丁（最新，带拖拽图标）" : legacy ? "已打旧版补丁（再跑一次 apply 可升到带图标版）" : "未打补丁"}`);
	return current;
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
	if (path.resolve(asarPath) !== path.resolve(DEFAULT_ASAR)) return; // 指向副本时（自测）不拦
	let output = "";
	try {
		output = execSync('tasklist /FI "IMAGENAME eq DeepSeek Harness.exe" /NH', {
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"]
		});
	} catch (_error) {
		return;
	}
	if (!/DeepSeek Harness\.exe/i.test(output)) return;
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
	if (mainText.includes(`${MARKER}:p1i`) && preloadText.includes(`${MARKER}:p2i`)) {
		console.log("已经打过补丁（最新版），无需重复。");
		return;
	}
	if (!preloadText.includes('require("electron")')) throw new Error("preload 结构和预期不符");

	let mainOut;
	let preloadOut;
	if (mainText.includes(`${MARKER}:p1*/`) && preloadText.includes(`${MARKER}:p2*/`)) {
		// 旧版补丁 → 原地升级（不重新找注释，用旧代码后面那块空格当空间）
		const mainUpgraded = upgradeSlot(mainText, LEGACY_MAIN_PATCH, MAIN_PATCH);
		const preloadUpgraded = upgradeSlot(preloadText, LEGACY_PRELOAD_PATCH, PRELOAD_PATCH);
		if (mainUpgraded === null || preloadUpgraded === null) {
			throw new Error("旧版补丁的占位空间不够升级：先 restore 再 apply（会重新挑更大的注释位）");
		}
		mainOut = Buffer.from(mainUpgraded.text, "utf8");
		preloadOut = Buffer.from(preloadUpgraded.text, "utf8");
		console.log(`旧版补丁就地升级：main.js 可用 ${mainUpgraded.room} 字节，preload 可用 ${preloadUpgraded.room} 字节`);
	} else {
		const mainSlot = findCommentSlot(mainText, MAIN_PATCH);
		if (mainSlot === null) throw new Error("main.js 里没找到够大的顶层注释可用作占位");
		const preloadSlot = findCommentSlot(preloadText, PRELOAD_PATCH);
		if (preloadSlot === null) throw new Error("preload 里没找到够大的顶层注释可用作占位");
		mainOut = Buffer.from(mainSlot.text, "utf8");
		preloadOut = Buffer.from(preloadSlot.text, "utf8");
		console.log(`main.js 占位注释 ${mainSlot.bytes} 字节，补丁 ${Buffer.byteLength(MAIN_PATCH)} 字节`);
		console.log(`preload 占位注释 ${preloadSlot.bytes} 字节，补丁 ${Buffer.byteLength(PRELOAD_PATCH)} 字节`);
	}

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
	if (!after.subarray(mainAt, mainAt + mainOut.length).toString("utf8").includes(`${MARKER}:p1i`)) throw new Error("复核失败：main.js 里没写进去");
	if (!after.subarray(preloadAt, preloadAt + preloadOut.length).toString("utf8").includes(`${MARKER}:p2i`)) throw new Error("复核失败：preload 里没写进去");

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
