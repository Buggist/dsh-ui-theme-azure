/**
 * 测 `tools/patch-desktop.mjs` 里那段「删除会话」的注入代码本身。
 *
 *   node test/session-delete-patch.mjs
 *
 * 为什么单独测它：那是全仓库唯一会 rm 用户数据的代码，而且它不在我们的仓库里跑——
 * 它会被等长写进 DSH 的 app.asar，只有重启 DSH 才生效。所以在把补丁打进去之前，
 * 先在这里用假的 ipcMain 把它真跑一遍：
 *
 *   · 正常 id：删掉 `<DSH_HOME>/sessions/<项目>/<id>`，返回 {ok:1}
 *   · 同一个 id 出现在两个项目目录下：两个都删（会话按项目分目录，同 id 只会有一个，但别漏）
 *   · 目录里没有 session.v*.jsonl（不是会话目录）：一个字都不动
 *   · 伪造 / 越界 id（`../../x`、空串、undefined）：直接拒绝，不碰文件系统
 *
 * 退出码：0 全过，1 有失败。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = fs.readFileSync(path.join(project, "tools", "patch-desktop.mjs"), "utf8");

/**
 * 从工具源码里抠出 SDEL_MAIN_PATCH 的模板字符串正文。
 *
 * 注意必须**当成模板字符串**求值，而不是直接当源码用：工具里写的是 `\\.` / `\\d`
 * （模板里两个反斜杠），求值后才是正则里的 `\.` / `\d`。直接 eval 原文会让正则变成
 * 「匹配反斜杠」，测试就会假失败——这里绕的这一步正是它当初的坑。
 */
function extractSnippet() {
	const match = /const SDEL_MAIN_PATCH =\s*\n?\t`([\s\S]*?)`;/.exec(source);
	if (match === null) throw new Error("在 patch-desktop.mjs 里找不到 SDEL_MAIN_PATCH");
	// eslint-disable-next-line no-new-func
	const render = new Function("SDEL_MARKER", `return \`${match[1]}\`;`);
	return render("dsh-ext-sdel");
}

const snippet = extractSnippet();
if (/\$\{/.test(snippet)) throw new Error("补丁片段里还有没替换的模板占位符");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-sdel-test-"));
const sessions = path.join(root, "sessions");
const uuid = "2c81a90d-5f6d-429b-8e4f-7b426d35463f";
const id = `session-${uuid}`;

/** 画一棵会话目录树，返回各目录路径。 */
function layout() {
	fs.rmSync(sessions, { recursive: true, force: true });
	const projectA = path.join(sessions, "--proj-a--");
	const projectB = path.join(sessions, "--proj-b--");
	const decoy = path.join(projectA, "session-11111111-2222-3333-4444-555555555555");
	for (const dir of [
		path.join(projectA, id),
		path.join(projectB, id),
		decoy,
	]) fs.mkdirSync(dir, { recursive: true });
	fs.writeFileSync(path.join(projectA, id, "session.v4.jsonl.zstd"), "a".repeat(64));
	fs.writeFileSync(path.join(projectB, id, "session.v4.jsonl.zstd"), "b".repeat(64));
	fs.writeFileSync(path.join(decoy, "notes.txt"), "not a session log");
	return { projectA, projectB, decoy };
}

const handlers = new Map();
const fakeProcess = { env: { DSH_HOME: root } };

/**
 * 补丁片段只能依赖 main.js 顶部已 import 的绑定（那个文件 `"type": "module"`，没有 `require`）。
 * 3.11.0~3.11.4 用的 `require("fs")` 在真实模块里直接抛 ReferenceError、被自身 try/catch 吞掉，
 * 结果是 `ipcMain.handle` 从未注册，页面报 `No handler registered for 'dsh-ext:sdel'`。
 * 这个测试以前把 `require` 当参数喂进去，所以一路绿灯 —— 现在不喂了，写回去就失败。
 */
if (/\brequire\s*\(/.test(snippet)) {
	throw new Error("补丁里用了 require：main.js 是 ESM，没有 require（这正是 3.11.5 修掉的坑）");
}

/* eslint-disable no-new-func */
const load = new Function(
	"ipcMain", "process", "join", "homedir", "readdirSync", "existsSync", "rmSync",
	`${snippet.replace("/*dsh-ext-sdel:p3i*/", "")}\nreturn { handler: ipcMain.__handler };`,
);

const ipcMain = {
	handle(channel, fn) {
		if (channel !== "dsh-ext:sdel") throw new Error(`通道名不对：${channel}`);
		ipcMain.__handler = fn;
	},
};
const { handler } = load(ipcMain, fakeProcess, path.join, os.homedir, fs.readdirSync, fs.existsSync, fs.rmSync);
if (typeof handler !== "function") throw new Error("补丁没注册 ipcMain.handle");

let failed = 0;
function check(name, condition, extra) {
	if (condition) console.log(`✔ ${name}`);
	else {
		failed += 1;
		console.error(`✘ ${name}${extra === undefined ? "" : `  ${JSON.stringify(extra)}`}`);
	}
}

try {
	// 1. 正常删除（夹具里同一个 id 存在两个项目目录下，所以 ok 应该是 2）
	let tree = layout();
	let result = handler({}, id);
	check("合法 id 把两个目录都算上（ok:2）", result.ok === 2, result);
	check("项目 A 里的会话目录被删除", !fs.existsSync(path.join(tree.projectA, id)));
	check("项目 B 里的同 id 目录也被删除", !fs.existsSync(path.join(tree.projectB, id)));
	check("不是会话目录的邻居没被动", fs.existsSync(tree.decoy) && fs.existsSync(path.join(tree.decoy, "notes.txt")));
	check("根目录本身还在", fs.existsSync(sessions));

	// 2. 再删一次：已经没有这个目录了，不应该报错、也不应该乱删
	result = handler({}, id);
	check("重复删除返回 ok:0 且无异常", result.ok === 0 && result.err === "", result);

	// 3. 各种坏 id
	tree = layout();
	for (const bad of ["", "session-", "../../etc", "session-../../x", `session-${"z".repeat(36)}`, undefined, null, 42]) {
		const before = fs.readdirSync(sessions).length;
		result = handler({}, bad);
		const intact = fs.existsSync(path.join(tree.projectA, id)) && fs.existsSync(path.join(tree.projectB, id));
		check(`坏 id ${JSON.stringify(bad)} 被拒且没动文件`, result.ok === 0 && result.err === "bad id" && intact, result);
		check(`坏 id ${JSON.stringify(bad)} 没改目录结构`, fs.readdirSync(sessions).length === before);
	}

	// 4. 目录存在但没有会话日志：不认
	fs.rmSync(path.join(tree.projectA, id, "session.v4.jsonl.zstd"));
	fs.rmSync(path.join(tree.projectB, id, "session.v4.jsonl.zstd"));
	result = handler({}, id);
	check("没有 session.v*.jsonl 的目录不动", result.ok === 0 && fs.existsSync(path.join(tree.projectA, id)), result);
} finally {
	fs.rmSync(root, { recursive: true, force: true });
}

if (failed > 0) {
	console.error(`\n${failed} 项失败`);
	process.exit(1);
}
console.log("\n全部通过");
