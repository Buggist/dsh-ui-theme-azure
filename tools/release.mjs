/**
 * 一键发版：对齐版本 → 打组件 tarball → 产出一个**自包含**的组合包 tgz。
 *
 *   node tools/release.mjs 3.11.0
 *
 * ## 自包含是什么意思，为什么必须这样
 *
 * 组合包对各组件的依赖，在仓库里写的是相对 `file:./dists/<包>-<版本>.tgz`——
 * 这样「clone 下来、在插件页粘 `file:<clone 目录>` 安装」在任何机器上都成立
 * （pnpm 会把目录里声明的组件 tarball 一并装进 profile）。
 *
 * 但**单个 tgz 不能这么分发**：pnpm 解析依赖包内部的相对 `file:` 时，基准是
 * 「安装方」的目录（profile），不是被装的包，实测直接 `ENOENT ...\profile\dists\xxx.tgz`；
 * 走 `github:` / `git+https:` 安装同样在同一个地方失败。
 *
 * 所以这个脚本在发版时把「解包 + 把组件放进包里」这一步**替用户做了**：
 * 产出的 tgz 里带 `node_modules/dsh-ui-theme-azure-{各组件}`，依赖声明变成版本号，
 * 并加上 npm 的 `bundledDependencies`。pnpm 会直接使用包内副本，不联网、不查 registry，
 * 于是「拖进对话框点安装」在任意机器上都能成功。
 *
 * 装配能被解析，是因为 DSH 的 Loader 用**补丁文件所在目录**作为行名解析基准
 * （`vendor/include`: `ctx.baseUrl = new URL('.', 补丁文件)`）：八行从组合包目录出发，
 * 先命中 `组合包/node_modules/<包>`。浏览器半同理（`client/modules` 用同一个 baseUrl 调 resolveSync）。
 *
 * ## 做的事
 *
 *   1. 各组件 package.json 的 version 对齐；
 *   2. plugin-drop / plugin-uninstall / file-drag 里诊断用的版本字符串一起对齐；
 *   3. 每个组件 npm pack 到 <项目>/dists/（仓库里 file: 依赖要用）；
 *   4. 清掉旧版本的 tarball（仓库只保留当前一套）；
 *   5. 仓库 package.json 的依赖改写成相对 dists 路径（目录安装用）；
 *   6. 在临时目录里装配自包含包并 pack 到输出目录（默认上级目录）。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const project = path.resolve(here, "..");
const version = process.argv[2];
const destination = process.argv[3] ?? path.resolve(project, "..");
const COMPONENTS = ["sidebar", "composer", "compact", "image-menu", "plugin-drop", "plugin-uninstall", "motion", "file-drag", "session-delete", "send-keymap", "sidebar-tabs", "file-link-menu"];
/** 直接调 npm-cli.js：npm.cmd 在别的 cwd 里会按相对路径找自己，不可靠。 */
/**
 * npm CLI 的位置：优先用 `DSH_AZURE_NPM_CLI`，否则按运行本脚本那个 node 的同级目录找。
 *
 * 为什么要留这个口子：DSH 自带的那个 node 运行时旁边没有 npm（`<node>/node_modules/npm` 不存在），
 * 用它的 node 跑本脚本就会在这里报 MODULE_NOT_FOUND。这时把环境变量指到任意一份 npm-cli.js 即可。
 */
const npmCli = process.env.DSH_AZURE_NPM_CLI
	?? path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js");
if (!fs.existsSync(npmCli)) {
	throw new Error(`找不到 npm CLI：${npmCli}\n可以设环境变量 DSH_AZURE_NPM_CLI 指向 npm-cli.js`);
}

if (!/^\d+\.\d+\.\d+$/.test(version ?? "")) {
	console.error("用法: node tools/release.mjs <版本号，例如 3.4.1> [tgz 输出目录]");
	process.exit(2);
}

const dists = path.join(project, "dists");
fs.mkdirSync(dists, { recursive: true });

function readJson(file) {
	return JSON.parse(fs.readFileSync(file, "utf8"));
}

function writeJson(file, value) {
	fs.writeFileSync(file, `${JSON.stringify(value, undefined, 2)}\n`, "utf8");
}

function pack(cwd, into) {
	const output = execSync(`"${process.execPath}" "${npmCli}" pack --pack-destination "${into}"`, {
		cwd,
		encoding: "utf8",
		stdio: ["ignore", "pipe", "pipe"],
	});
	return output.trim().split(/\r?\n/).pop();
}

// 1 + 2：版本对齐
const touched = [];
for (const name of COMPONENTS) {
	const file = path.join(project, "components", name, "package.json");
	const pkg = readJson(file);
	pkg.version = version;
	writeJson(file, pkg);
	touched.push(`${pkg.name}@${version}`);
}

// 诊断里也写着自己的版本号，一起对齐，避免两处漂移
for (const name of ["plugin-drop", "plugin-uninstall", "file-drag", "session-delete", "send-keymap", "sidebar-tabs", "file-link-menu"]) {
	const clientFile = path.join(project, "components", name, "lib", "client.js");
	if (!fs.existsSync(clientFile)) continue;
	const clientSource = fs.readFileSync(clientFile, "utf8");
	// 两种写法都认：recordDiag 里的 `version: "x.y.z",`，以及文件顶部的 `const VERSION = "x.y.z";`
	const patched = clientSource
		.replace(/version:\s*"\d+\.\d+\.\d+",/, `version: "${version}",`)
		.replace(/const VERSION = "\d+\.\d+\.\d+";/, `const VERSION = "${version}";`);
	if (patched !== clientSource) fs.writeFileSync(clientFile, patched, "utf8");
}

// 3：组件 tarball
const packed = [];
for (const name of COMPONENTS) {
	packed.push(pack(path.join(project, "components", name), dists));
}

// 4：清掉旧版本的 tarball —— 仓库里只保留当前版本这一套（dists 是要提交的，别越滚越大）
const current = new Set(COMPONENTS.map(name => `dsh-ui-theme-azure-${name}-${version}.tgz`));
const pruned = [];
for (const entry of fs.readdirSync(dists)) {
	if (!/^dsh-ui-theme-azure-.+-\d+\.\d+\.\d+\.tgz$/.test(entry)) continue;
	if (current.has(entry)) continue;
	fs.rmSync(path.join(dists, entry), { force: true });
	pruned.push(entry);
}

// 5：仓库内的依赖（相对路径，供「目录安装」用）
const rootFile = path.join(project, "package.json");
const root = readJson(rootFile);
root.version = version;
root.dependencies ??= {};
for (const name of COMPONENTS) {
	const packageName = `dsh-ui-theme-azure-${name}`;
	root.dependencies[packageName] = `file:./dists/${packageName}-${version}.tgz`;
}
writeJson(rootFile, root);

// 6：自包含包（用户拖进「添加插件」的那个 tgz）
const stage = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-azure-stage-"));
try {
	for (const entry of ["lib", "cordis.patch.yml", "README.md", "LICENSE"]) {
		const from = path.join(project, entry);
		if (!fs.existsSync(from)) continue;
		fs.cpSync(from, path.join(stage, entry), { recursive: true });
	}
	const stageModules = path.join(stage, "node_modules");
	fs.mkdirSync(stageModules, { recursive: true });
	for (const name of COMPONENTS) {
		const packageName = `dsh-ui-theme-azure-${name}`;
		fs.cpSync(path.join(project, "components", name), path.join(stageModules, packageName), { recursive: true });
	}
	const staged = {
		...root,
		// 组件随包携带：依赖写成版本号（npm 要求 bundledDependencies 出现在 dependencies 里），
		// pnpm 会直接用包内副本，不会去 registry 查这些名字
		dependencies: Object.fromEntries(COMPONENTS.map(name => [`dsh-ui-theme-azure-${name}`, version])),
		bundledDependencies: COMPONENTS.map(name => `dsh-ui-theme-azure-${name}`),
		files: ["lib/index.js", "cordis.patch.yml", "README.md", "LICENSE"],
	};
	writeJson(path.join(stage, "package.json"), staged);
	const artifact = pack(stage, destination);
	const artifactPath = path.join(destination, artifact);
	const size = fs.statSync(artifactPath).size;
	console.log(`版本: ${version}`);
	console.log(`组件: ${touched.join(", ")}`);
	console.log(`组件包: ${packed.join(", ")}`);
	if (pruned.length > 0) console.log(`清理旧 tarball: ${pruned.join(", ")}`);
	console.log(`自包含组合包: ${artifactPath}（${(size / 1024).toFixed(1)} KB，内含 ${COMPONENTS.length} 个组件）`);
} finally {
	fs.rmSync(stage, { recursive: true, force: true });
}
