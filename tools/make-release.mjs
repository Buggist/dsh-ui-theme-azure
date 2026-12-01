/**
 * 发 GitHub Release：建 tag 对应的发布、上传自包含 tgz 附件。可重复执行（已存在就更新说明、替换同名附件）。
 *
 *   set GITHUB_TOKEN=ghp_xxx          # 或 --token-file <文件>
 *   node tools/make-release.mjs --body docs/releases/3.10.2.md
 *
 * 选项：
 *   --body <file>       Release 说明（markdown）。默认 docs/releases/<version>.md
 *   --asset <file>      附件。默认 ../dsh-ui-theme-azure-<version>.tgz（release.mjs 的产物）
 *   --tag <tag>         tag 名，默认 v<version>
 *   --title <text>      发布标题，默认就是版本号
 *   --dry-run           只打印解析结果，不联网
 *   --token-file <file> 从文件读 token（首行），优先级低于环境变量 GITHUB_TOKEN
 *   --repo <owner/name> 覆盖仓库，默认从 package.json 的 repository.url 解析
 *   --draft             存成草稿
 *
 * 需要 token 的权限：`repo`（建仓库/发 Release）+ `workflow`（仓库里带 .github/workflows 时推送要它）。
 * 脚本不会打印 token，也不会写进任何文件。
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (!key.startsWith("--")) { out._.push(key); continue; }
    const name = key.slice(2);
    if (name === "draft") { out.draft = true; continue; }
    if (name === "dry-run") { out.dryRun = true; continue; }
    const value = argv[i + 1];
    if (value === undefined) throw new Error(`参数 ${key} 缺少取值`);
    // --asset 可以给多次：一个 release 挂多个附件（插件 tgz + 补丁 zip）
    if (name === "asset") { out.asset = [...(out.asset ?? []), value]; continue; }
    out[name] = value;
    i += 1;
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const pkg = JSON.parse(fs.readFileSync(path.join(project, "package.json"), "utf8"));
const version = pkg.version;

const repo = args.repo ?? (() => {
  const url = typeof pkg.repository === "string" ? pkg.repository : pkg.repository?.url ?? "";
  const hit = url.match(/github\.com[/:]([^/]+)\/([^/.]+)/);
  if (hit === null) throw new Error("package.json 里找不到 GitHub 仓库地址，请用 --repo owner/name 指定");
  return `${hit[1]}/${hit[2]}`;
})();

const tag = args.tag ?? `v${version}`;
const title = args.title ?? version;
const bodyPath = path.resolve(project, args.body ?? path.join("docs", "releases", `${version}.md`));

/**
 * 附件：默认两个 —— 插件本体 tgz + 桌面壳补丁 zip。
 *
 * 为什么要挂补丁 zip：`file-drag`（拖出文件）和 `session-delete`（删会话）靠 `tools/` 里的脚本把桥打进
 * `app.asar`；只下 tgz 的人不 clone 仓库就拿不到这两个功能。挂一个几十 KB 的 zip，用户解压双击即用。
 */
const tgzPath = path.resolve(project, path.join("..", `dsh-ui-theme-azure-${version}.tgz`));
const patchZipPath = path.resolve(project, path.join("..", `dsh-ui-theme-azure-${version}-patch.zip`));
const assetPaths = args.asset !== undefined && args.asset.length > 0
	? args.asset.map((file) => path.resolve(project, file))
	: [tgzPath, patchZipPath];

if (args.asset === undefined && args.dryRun !== true && !fs.existsSync(patchZipPath)) {
	console.log("补丁 zip 还没有，先生成一次");
	execFileSync(process.execPath, [path.join(project, "tools", "make-patch-zip.mjs")], { stdio: "inherit" });
}

for (const file of assetPaths) {
	if (!fs.existsSync(file)) {
		console.error(`✘ 找不到附件：${file}`);
		process.exit(2);
	}
}
if (!fs.existsSync(bodyPath)) {
	console.error(`✘ 找不到说明文件：${bodyPath}`);
	process.exit(2);
}

let token = process.env.GITHUB_TOKEN;
if ((token === undefined || token.trim() === "") && args["token-file"] !== undefined) {
  token = fs.readFileSync(path.resolve(project, args["token-file"]), "utf8").split(/\r?\n/)[0];
}

if (args.dryRun === true) {
  console.log("（dry-run：不联网、不写任何东西）");
  console.log(`  仓库      ${repo}`);
  console.log(`  tag       ${tag}`);
  console.log(`  标题      ${title}`);
  console.log(`  说明      ${path.relative(project, bodyPath)}`);
  for (const file of assetPaths) console.log(`  附件      ${path.relative(project, file)}（${fs.statSync(file).size} B）`);
  console.log(`  token     ${token === undefined || token.trim() === "" ? "（未提供，真跑会报错）" : "已找到"}`);
  console.log(`  草稿      ${args.draft === true}`);
  process.exit(0);
}

if (token === undefined || token.trim() === "") {
  console.error("✘ 没有 token：设环境变量 GITHUB_TOKEN，或用 --token-file 指向存着 token 的文件");
  process.exit(2);
}
token = token.trim();

const H = {
  authorization: `token ${token}`,
  accept: "application/vnd.github+json",
  "user-agent": "dsh-azure-release",
};

async function call(url, init, label) {
  const res = await fetch(url, init);
  const text = await res.text();
  if (!res.ok) throw new Error(`${label} 失败 HTTP ${res.status}：${text.slice(0, 400)}`);
  return text === "" ? null : JSON.parse(text);
}

const body = fs.readFileSync(bodyPath, "utf8");

console.log(`仓库 ${repo} · tag ${tag} · ${version}`);
console.log(`说明 ${path.relative(project, bodyPath)}（${body.length} 字）`);
for (const file of assetPaths) console.log(`附件 ${path.basename(file)}（${(fs.statSync(file).size / 1024).toFixed(1)} KB）`);

const list = await call(`https://api.github.com/repos/${repo}/releases?per_page=50`, { headers: H }, "列 Release");
let release = list.find(item => item.tag_name === tag);

if (release !== undefined) {
  console.log(`Release ${tag} 已存在，更新说明`);
  release = await call(`https://api.github.com/repos/${repo}/releases/${release.id}`, {
    method: "PATCH",
    headers: { ...H, "content-type": "application/json; charset=utf-8" },
    body: JSON.stringify({ name: title, body, draft: args.draft === true, prerelease: false }),
  }, "更新 Release");
} else {
  console.log(`创建 Release ${tag}`);
  release = await call(`https://api.github.com/repos/${repo}/releases`, {
    method: "POST",
    headers: { ...H, "content-type": "application/json; charset=utf-8" },
    body: JSON.stringify({
      tag_name: tag,
      target_commitish: "main",
      name: title,
      body,
      draft: args.draft === true,
      prerelease: false,
      make_latest: "true",
    }),
  }, "创建 Release");
}

console.log(`→ ${release.html_url}`);

for (const file of assetPaths) {
  const name = path.basename(file);
  const data = fs.readFileSync(file);
  const old = (release.assets ?? []).find(asset => asset.name === name);
  if (old !== undefined) {
    await call(`https://api.github.com/repos/${repo}/releases/assets/${old.id}`, { method: "DELETE", headers: H }, "删除同名旧附件");
    console.log(`已删除同名旧附件 ${name}（id=${old.id}）`);
  }
  const asset = await call(
    `https://uploads.github.com/repos/${repo}/releases/${release.id}/assets?name=${encodeURIComponent(name)}`,
    {
      method: "POST",
      headers: { ...H, "content-type": "application/octet-stream", "content-length": String(data.length) },
      body: data,
    },
    "上传附件",
  );
  console.log(`附件已上传：${asset.name} ${asset.size} B`);
  console.log(`  ${asset.browser_download_url}`);
  if (asset.digest) console.log(`  digest ${asset.digest}`);
}
console.log("\n提醒：说明里要写清「tgz 是插件本体、patch.zip 是可选补丁」，别让用户以为要装两个插件。");
