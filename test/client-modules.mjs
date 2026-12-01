/**
 * 逐个加载九个组件的客户端半，检查「是不是一个能用的插件模块」。
 *
 *   node test/client-modules.mjs
 *
 * 为什么需要这个测试（血的教训，3.11.0）：
 * 客户端模块的写法是 `window.__ModuleLoader__.load({ id, factory })`，**factory 的返回值就是模块**。
 * 我新增 session-delete 时漏了最后一行的 `return module.exports;`，于是模块是 undefined，
 * cordis 在 `plugin(undefined)` 处抛 `invalid plugin, expect function or object with an "apply" method`
 * ——那是**启动期致命错误，整个 DSH 打不开**。而 `node --check` 只查语法，完全看不出这种错，
 * 当时也没有测试覆盖「factory 返回什么」。
 *
 * 这里在 Node 里用假的 `window.__ModuleLoader__` 把每个 client.js 真跑一遍，断言：
 *   1. 每个文件恰好调用一次 load()；
 *   2. 声明的 id 与 package.json 的包名一致（id 对不上，loader 就找不到这个模块）；
 *   3. **factory 返回对象**（这一条就是 3.11.0 的崩因）；
 *   4. 返回值的 apply 是可调用的函数；
 *   5. 如果声明了 inject，必须是字符串数组。
 *
 * 退出码：0 全过，1 有失败。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const componentsDir = path.join(project, "components");
const names = fs.readdirSync(componentsDir).filter((name) => fs.existsSync(path.join(componentsDir, name, "lib", "client.js")));

let failed = 0;
function check(label, condition, detail) {
	if (condition) return true;
	failed += 1;
	console.error(`✘ ${label}${detail === undefined ? "" : `  → ${detail}`}`);
	return false;
}

/** 平台种子模块的假身：只要不在模块作用域被调用，形状不重要。 */
function makeRequire(name) {
	const any = new Proxy(function stub() {}, {
		get: () => any,
		apply: () => any,
	});
	return any;
}

for (const name of names) {
	const dir = path.join(componentsDir, name);
	const clientFile = path.join(dir, "lib", "client.js");
	const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
	const source = fs.readFileSync(clientFile, "utf8");

	const calls = [];
	const fakeWindow = {
		__ModuleLoader__: { load: (definition) => { calls.push(definition); } },
		localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
		setTimeout: () => 0,
		clearTimeout: () => {},
	};

	let threw = null;
	try {
		// 用 Function 而不是 import：client.js 是脚本（依赖 window 与 CommonJS 的 module/exports）
		new Function("window", source)(fakeWindow);
	} catch (error) {
		threw = error;
	}

	if (!check(`${name}: 加载时不抛异常`, threw === null, threw && threw.message)) continue;
	if (!check(`${name}: 恰好声明一个模块`, calls.length === 1, `实际 ${calls.length} 个`)) continue;

	const definition = calls[0];
	check(`${name}: 模块 id 与包名一致`, definition.id === pkg.name, `id=${definition.id} 包名=${pkg.name}`);
	check(`${name}: 声明了 factory`, typeof definition.factory === "function");

	let exported = null;
	let factoryError = null;
	if (typeof definition.factory === "function") {
		try {
			exported = definition.factory(makeRequire);
		} catch (error) {
			factoryError = error;
		}
	}

	if (factoryError !== null) {
		check(`${name}: factory 执行不抛异常`, false, factoryError.message);
		continue;
	}

	// ★ 3.11.0 的崩因就是这一条
	if (!check(`${name}: factory 返回了模块对象（漏写 return module.exports 会让 DSH 起不来）`, exported !== null && typeof exported === "object")) continue;
	check(`${name}: 模块带可调用的 apply`, typeof exported.apply === "function", `apply 是 ${typeof exported.apply}`);
	if (exported.inject !== undefined) {
		check(`${name}: inject 是字符串数组`,
			Array.isArray(exported.inject) && exported.inject.every((item) => typeof item === "string"),
			JSON.stringify(exported.inject));
	}
}

if (failed > 0) {
	console.error(`\n${failed} 项失败（共检查 ${names.length} 个组件的客户端半）`);
	process.exit(1);
}
console.log(`全部通过：${names.length} 个组件的客户端半都能作为插件加载`);
