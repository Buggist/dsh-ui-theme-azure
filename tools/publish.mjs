/**
 * 把发版产出的**自包含**组合包发布到 npm。
 *
 *   node tools/publish.mjs --dry-run     # 只自检，不真发
 *   node tools/publish.mjs               # 真发（需要先 npm login）
 *
 * 只需要发一个包：`release.mjs` 已经把全部组件装进产物的 `node_modules/` 里，
 * 依赖声明是版本号 + `bundledDependencies`，所以 npm 上不需要存在任何组件包，
 * pnpm 装的时候也只会用包内副本。这也是为什么不再需要「先发组件、再发组合包」。
 *
 * 产物路径默认 `<项目>/../dsh-ui-theme-azure-<版本>.tgz`，可用第一个参数指定别的路径。
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dryRun = process.argv.includes("--dry-run");
const npmCli = path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js");

const version = JSON.parse(fs.readFileSync(path.join(project, "package.json"), "utf8")).version;
const explicit = process.argv.slice(2).find(arg => !arg.startsWith("--"));
const tgz = explicit === undefined ? path.resolve(project, "..", `dsh-ui-theme-azure-${version}.tgz`) : path.resolve(explicit);

if (!fs.existsSync(tgz)) {
  console.error(`找不到发版产物: ${tgz}`);
  console.error(`先跑: node tools/release.mjs ${version}`);
  process.exit(2);
}

/** 产物里必须真的带着全部组件（与组合包 package.json 的依赖一一对应），否则发上去就是一个装不上的包。 */
function bundledComponents(file) {
  try {
    const listing = execFileSync("tar", ["-tzf", file], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    return [...new Set([...listing.matchAll(/package\/node_modules\/(dsh-ui-theme-azure-[a-z-]+)\//g)].map(match => match[1]))].sort();
  } catch {
    return undefined;
  }
}

const rootPackage = JSON.parse(fs.readFileSync(path.join(project, "package.json"), "utf8"));
const expected = Object.keys(rootPackage.dependencies ?? {})
  .filter(name => name.startsWith("dsh-ui-theme-azure-") && name !== rootPackage.name)
  .sort();
const components = bundledComponents(tgz);
if (components === undefined) {
  console.warn("（这台机器没有可用的 tar，跳过「组件是否随包携带」的自检）");
} else if (expected.length === 0 || JSON.stringify(components) !== JSON.stringify(expected)) {
  console.error(`产物里的组件与 package.json 依赖不一致：找到 ${components.length} 个，应有 ${expected.length} 个——先重跑 release.mjs`);
  process.exit(2);
} else {
  console.log(`自检通过：产物里带 ${components.length} 个组件`);
}
console.log(`产物: ${path.basename(tgz)}（${(fs.statSync(tgz).size / 1024).toFixed(1)} KB）`);

try {
  const out = execFileSync(process.execPath,
    [npmCli, "publish", tgz, "--access", "public", ...(dryRun ? ["--dry-run"] : [])],
    { cwd: project, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  console.log(out.trim());
  console.log(`\n完成${dryRun ? "（dry-run：什么都没真发）" : ""}`);
} catch (error) {
  console.error(`发布失败${dryRun ? "（dry-run）" : ""}`);
  console.error(String(error.stderr ?? error).split(/\r?\n/).slice(0, 12).join("\n"));
  process.exit(1);
}
