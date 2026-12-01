/**
 * 会话行装饰逻辑的 DOM 级测试（假 DOM，不需要浏览器）。
 *
 *   node test/session-delete-dom.mjs
 *
 * 为什么要有它：3.11.1 的失败原因就是「用了一个前端不存在的类名找容器」
 * （实测 CSS 里只有 `_iconButton_6nhg2_511` 这类名字，没有 `rowActions`），
 * 于是整个 `decorate()` 在第一道判断就返回：界面看上去「删除没生效」。
 * 那次没有任何测试能发现它，因为逻辑只在真实 DOM 里跑。
 *
 * 这里用最小的假 DOM 造三种行，直接断言结果：
 *   1. 有归档按钮 → 归档被隐藏，垃圾桶插在它前面（同一父节点）；
 *   2. 没有归档按钮（例如当前会话行）→ 一个字都不动；
 *   3. 没有桌面壳桥 → 也不动（不能把能用的归档换成灰按钮）。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = fs.readFileSync(path.join(project, "components", "session-delete", "lib", "client.js"), "utf8");

let failed = 0;
function check(label, condition, detail) {
	if (condition) { console.log(`✔ ${label}`); return true; }
	failed += 1;
	console.error(`✘ ${label}${detail === undefined ? "" : `  → ${detail}`}`);
	return false;
}

/* ───────── 最小假 DOM ───────── */

class FakeElement {
	constructor(tag) {
		this.tagName = tag.toUpperCase();
		this.attrs = new Map();
		this.style = {};
		this.children = [];
		this.parentElement = null;
		this.textContent = "";
		this.listeners = new Map();
	}
	setAttribute(name, value) { this.attrs.set(name, String(value)); }
	getAttribute(name) { return this.attrs.has(name) ? this.attrs.get(name) : null; }
	appendChild(child) { child.parentElement = this; this.children.push(child); return child; }
	insertBefore(child, anchor) {
		const at = this.children.indexOf(anchor);
		child.parentElement = this;
		if (at < 0) this.children.push(child);
		else this.children.splice(at, 0, child);
		return child;
	}
	remove() {
		if (this.parentElement === null) return;
		const at = this.parentElement.children.indexOf(this);
		if (at >= 0) this.parentElement.children.splice(at, 1);
		this.parentElement = null;
	}
	addEventListener(type, fn) { this.listeners.set(type, fn); }
	querySelectorAll(selector) { return allChildren(this).filter((node) => matches(node, selector)); }
	querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
}

function allChildren(node) {
	const out = [];
	for (const child of node.children) { out.push(child, ...allChildren(child)); }
	return out;
}

function matches(node, selector) {
	if (selector === "button") return node.tagName === "BUTTON";
	if (selector === "[data-dsh-session-delete]") return node.attrs.has("data-dsh-session-delete");
	return false;
}

function makeRow(sessionId, withArchive) {
	const row = new FakeElement("div");
	row.setAttribute("data-row-key", `session:${sessionId}`);
	const actions = new FakeElement("span");     // 注意：真实 DOM 里这个 span 没有类名
	row.appendChild(actions);
	const more = new FakeElement("button");
	more.setAttribute("aria-label", "更多");
	actions.appendChild(more);
	if (withArchive) {
		const archive = new FakeElement("button");
		archive.setAttribute("aria-label", "归档会话");
		actions.appendChild(archive);
	}
	const star = new FakeElement("button");
	star.setAttribute("aria-label", "置顶");
	actions.appendChild(star);
	row.textContent = `标题 ${sessionId}`;
	return { row, actions };
}

/** 建一个沙箱：假的 window/document/MutationObserver，加载真实 client.js 并调用 apply。 */
function run({ hasBridge, rows }) {
	const created = [];
	const doc = {
		head: { appendChild: () => {} },
		body: { appendChild: () => {} },
		createElement: (tag) => { const element = new FakeElement(tag); created.push(element); return element; },
		createElementNS: (_ns, tag) => { const element = new FakeElement(tag); created.push(element); return element; },
		getElementById: () => null,
		querySelectorAll: (selector) => (selector === '[data-row-key^="session:"]' ? rows.map((item) => item.row) : []),
	};
	const win = {
		localStorage: { getItem: () => null, setItem: () => {} },
		setTimeout: () => 0,
		clearTimeout: () => {},
		document: doc,
	};
	if (hasBridge) win.__DSH_SESSION_DELETE__ = { remove: async () => ({ ok: 1, err: "" }) };
	win.MutationObserver = class { observe() {} disconnect() {} };

	const calls = [];
	win.__ModuleLoader__ = { load: (definition) => calls.push(definition) };
	const requireStub = new Proxy(function stub() {}, { get: () => requireStub, apply: () => requireStub });

	// client.js 里直接引用的是全局 window/document/MutationObserver，这里把它们临时装到 globalThis 上
	const saved = { window: globalThis.window, document: globalThis.document, MutationObserver: globalThis.MutationObserver, localStorage: globalThis.localStorage };
	globalThis.window = win;
	globalThis.document = doc;
	globalThis.MutationObserver = win.MutationObserver;
	globalThis.localStorage = win.localStorage;
	try {
		new Function("window", "document", "MutationObserver", "localStorage", source)(win, doc, win.MutationObserver, win.localStorage);
		const mod = calls[0].factory(requireStub);
		const ctx = { inject: (_deps, cb) => cb({ workspaces: undefined }) };
		mod.apply(ctx);
	} finally {
		globalThis.window = saved.window;
		globalThis.document = saved.document;
		globalThis.MutationObserver = saved.MutationObserver;
		globalThis.localStorage = saved.localStorage;
	}
	return { created };
}

/* ───────── 三种情形 ───────── */

{
	const withArchive = makeRow("session-11111111-1111-1111-1111-111111111111", true);
	run({ hasBridge: true, rows: [withArchive] });
	const archive = withArchive.actions.children.find((node) => node.getAttribute("aria-label") === "归档会话");
	const trash = withArchive.actions.children.find((node) => node.attrs.has("data-dsh-session-delete"));
	check("有归档的行：归档按钮被隐藏", archive !== undefined && archive.style.display === "none", JSON.stringify(archive && archive.style));
	check("有归档的行：垃圾桶插进了同一个父节点", trash !== undefined);
	check("有归档的行：垃圾桶排在归档**前面**",
		trash !== undefined && archive !== undefined && withArchive.actions.children.indexOf(trash) < withArchive.actions.children.indexOf(archive));
	check("有归档的行：垃圾桶带 aria-label 与会话 id",
		trash !== undefined && trash.getAttribute("aria-label") === "删除会话"
		&& trash.getAttribute("data-dsh-session-delete") === "session-11111111-1111-1111-1111-111111111111");
}

{
	const noArchive = makeRow("session-22222222-2222-2222-2222-222222222222", false);
	run({ hasBridge: true, rows: [noArchive] });
	const trash = noArchive.actions.children.find((node) => node.attrs.has("data-dsh-session-delete"));
	const hidden = noArchive.actions.children.filter((node) => node.style.display === "none");
	check("没有归档的行：不插垃圾桶", trash === undefined);
	check("没有归档的行：不隐藏任何按钮", hidden.length === 0, `隐藏了 ${hidden.length} 个`);
}

{
	const withArchive = makeRow("session-33333333-3333-3333-3333-333333333333", true);
	run({ hasBridge: false, rows: [withArchive] });
	const archive = withArchive.actions.children.find((node) => node.getAttribute("aria-label") === "归档会话");
	const trash = withArchive.actions.children.find((node) => node.attrs.has("data-dsh-session-delete"));
	check("没有桥：不插垃圾桶", trash === undefined);
	check("没有桥：归档按钮保持可见（不能白丢一个功能）", archive !== undefined && archive.style.display !== "none");
}

/* 热更新：旧实例留下的按钮绑着旧闭包，必须拆掉重装（3.11.3 的「回车仍取消」就是这个） */
{
	const rows = makeRow("session-44444444-4444-4444-4444-444444444444", true);
	const archive = rows.actions.children.find((node) => node.getAttribute("aria-label") === "归档会话");
	const stale = new FakeElement("button");
	stale.setAttribute("data-dsh-session-delete", "session-44444444-4444-4444-4444-444444444444");
	stale.setAttribute("aria-label", "删除会话");
	rows.actions.insertBefore(stale, archive);
	archive.style.display = "none";

	run({ hasBridge: true, rows: [rows] });
	const trash = rows.actions.children.filter((node) => node.attrs.has("data-dsh-session-delete"));
	check("热更新：旧按钮被拆掉，行里只剩一枚垃圾桶", trash.length === 1, `剩 ${trash.length} 枚`);
	check("热更新：重装的是新元素（旧闭包不再被点到）", trash[0] !== stale);
	check("热更新：新垃圾桶仍排在归档前面",
		trash[0] !== undefined && rows.actions.children.indexOf(trash[0]) < rows.actions.children.indexOf(archive));
	check("热更新：归档仍处于替换状态（不会露出两颗按钮）", archive.style.display === "none");
}

if (failed > 0) {
	console.error(`\n${failed} 项失败`);
	process.exit(1);
}
console.log("\n全部通过（三种情形）");
