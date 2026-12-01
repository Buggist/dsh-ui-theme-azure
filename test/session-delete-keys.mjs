/**
 * 确认框键盘行为的单元测试（假 target，不需要浏览器）。
 *
 *   node test/session-delete-keys.mjs
 *
 * 为什么要有它：删除是**不可恢复**的动作，键位错了代价很大。
 * 3.11.3 之前，确认框沿用 Modal 的默认动作 —— 焦点落在第一个按钮（取消）上，
 * 于是「回车」等于取消，和人的预期正好相反。
 * 现在改成 Enter = 删除、Esc = 取消，并把这条规则锁进测试。
 *
 * 断言的是 `wireKeys` 这个纯函数（capture 阶段拦 keydown），不是真实键盘：
 *   1. Enter → confirm，且 preventDefault / stopPropagation 都调了（不留给 Modal 的默认动作）；
 *   2. Esc   → cancel；
 *   3. 带修饰键的 Enter（Ctrl/Cmd/Alt/Shift）不触发（不抢宿主快捷键）；
 *   4. 焦点在 INPUT/TEXTAREA/SELECT 里时 Enter 不触发（将来确认框加了输入框也不会误删）；
 *   5. 按住不放（repeat=true）不重复触发；
 *   6. 返回的 detach 之后，事件不再有任何反应（Modal 关闭时不留监听）。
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

/* ───────── 假 target / 假事件 ───────── */

class FakeTarget {
	constructor() {
		this.listeners = new Map();
		this.capture = [];
	}
	addEventListener(type, fn, useCapture) {
		this.listeners.set(type, fn);
		this.capture.push(useCapture === true);
	}
	removeEventListener(type, fn) {
		if (this.listeners.get(type) === fn) this.listeners.delete(type);
	}
	dispatch(event) {
		const fn = this.listeners.get("keydown");
		if (fn !== undefined) fn(event);
	}
}

function keyEvent(key, extra) {
	const event = {
		key,
		repeat: false,
		ctrlKey: false,
		metaKey: false,
		altKey: false,
		shiftKey: false,
		target: { tagName: "BUTTON" },
		defaultPrevented: false,
		propagationStopped: false,
		preventDefault() { this.defaultPrevented = true; },
		stopPropagation() { this.propagationStopped = true; },
		...extra,
	};
	return event;
}

/* ───────── 取出被测函数 ───────── */

function loadWireKeys() {
	const win = {
		localStorage: { getItem: () => null, setItem: () => {} },
		setTimeout: () => 0,
		clearTimeout: () => {},
		addEventListener() {},
		removeEventListener() {},
	};
	const calls = [];
	win.__ModuleLoader__ = { load: (definition) => calls.push(definition) };
	const requireStub = new Proxy(function stub() {}, { get: () => requireStub, apply: () => requireStub });

	const doc = {
		head: { appendChild: () => {} },
		body: { appendChild: () => {} },
		createElement: () => ({ style: {}, setAttribute() {}, appendChild() {} }),
		getElementById: () => null,
		querySelectorAll: () => [],
	};

	const saved = { window: globalThis.window, document: globalThis.document, localStorage: globalThis.localStorage };
	globalThis.window = win;
	globalThis.document = doc;
	globalThis.localStorage = win.localStorage;
	try {
		new Function("window", "document", "localStorage", source)(win, doc, win.localStorage);
		const mod = calls[0].factory(requireStub);
		if (mod === null || mod === undefined || mod.__test === undefined || typeof mod.__test.wireKeys !== "function") {
			throw new Error("client.js 没有导出 __test.wireKeys（工厂里是不是抛错了？看 exports.__test）");
		}
		return mod.__test.wireKeys;
	} finally {
		globalThis.window = saved.window;
		globalThis.document = saved.document;
		globalThis.localStorage = saved.localStorage;
	}
}

const wireKeys = loadWireKeys();

/* ───────── 断言 ───────── */

{
	const target = new FakeTarget();
	let confirmed = 0;
	let cancelled = 0;
	const detach = wireKeys(target, { confirm: () => { confirmed += 1; }, cancel: () => { cancelled += 1; } });

	const enter = keyEvent("Enter");
	target.dispatch(enter);
	check("Enter 触发删除", confirmed === 1 && cancelled === 0, `confirm=${confirmed} cancel=${cancelled}`);
	check("Enter 阻止了 Modal 的默认动作（preventDefault）", enter.defaultPrevented === true);
	check("Enter 没有继续冒泡（stopPropagation）", enter.propagationStopped === true);
	check("监听挂在捕获阶段（capture=true）", target.capture.length === 1 && target.capture[0] === true);

	const esc = keyEvent("Escape");
	target.dispatch(esc);
	check("Esc 触发取消", cancelled === 1 && confirmed === 1, `confirm=${confirmed} cancel=${cancelled}`);
	check("Esc 也阻止默认动作", esc.defaultPrevented === true);

	// 修饰键：一律不抢
	for (const modifier of ["ctrlKey", "metaKey", "altKey", "shiftKey"]) {
		const before = confirmed;
		const event = keyEvent("Enter", { [modifier]: true });
		target.dispatch(event);
		check(`带 ${modifier} 的 Enter 不触发删除`, confirmed === before && event.defaultPrevented === false);
	}

	// 焦点在输入控件里：不抢回车
	for (const tagName of ["INPUT", "TEXTAREA", "SELECT"]) {
		const before = confirmed;
		const event = keyEvent("Enter", { target: { tagName } });
		target.dispatch(event);
		check(`焦点在 ${tagName} 里时 Enter 不触发删除`, confirmed === before);
	}

	// 按住不放
	{
		const before = confirmed;
		const event = keyEvent("Enter", { repeat: true });
		target.dispatch(event);
		check("按住 Enter（repeat）不重复触发", confirmed === before);
	}

	// 别的键都不管
	{
		const before = confirmed + cancelled;
		for (const key of ["a", " ", "ArrowDown", "Tab"]) target.dispatch(keyEvent(key));
		check("其它按键不触发任何动作", confirmed + cancelled === before);
	}

	detach();
	check("detach 之后监听被摘掉", target.listeners.has("keydown") === false);
	{
		const before = confirmed;
		target.dispatch(keyEvent("Enter"));
		check("detach 之后 Enter 不再触发删除", confirmed === before);
	}
}

/* 按不了的时候（正在删 / 没桥）：回车必须落回 Modal 的默认动作，而不是被吞掉 */
{
	const target = new FakeTarget();
	let confirmed = 0;
	let cancelled = 0;
	let allowed = false;
	wireKeys(target, {
		confirm: () => { confirmed += 1; },
		cancel: () => { cancelled += 1; },
		canConfirm: () => allowed,
	});

	const blocked = keyEvent("Enter");
	target.dispatch(blocked);
	check("canConfirm=false 时 Enter 不删除", confirmed === 0);
	check("canConfirm=false 时 Enter 不拦默认动作（落回取消）", blocked.defaultPrevented === false && blocked.propagationStopped === false);

	allowed = true;
	target.dispatch(keyEvent("Enter"));
	check("canConfirm=true 后 Enter 立刻可用", confirmed === 1);
	check("取消一次都没被误触发", cancelled === 0);
}

if (failed > 0) {
	console.error(`\n${failed} 项失败`);
	process.exit(1);
}
console.log("\n全部通过（Enter=删除，Esc=取消）");
