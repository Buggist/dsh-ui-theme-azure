/**
 * 通用浏览器 harness 跑法（真浏览器 + 假宿主）。
 *
 *   node test/run-harness.mjs <harness html> <client.js> [额外的 chrome 参数...]
 *
 * 例：
 *   node test/run-harness.mjs harness-composer.html components/composer/lib/client.js
 *   node test/run-harness.mjs harness-motion.html components/motion/lib/client.js --force-prefers-reduced-motion
 *
 * 需要 CHROME_BIN 指向 chrome-headless-shell.exe（或任何 Chromium）。
 * 页面把断言结果 POST 到 /report；本脚本打印逐条结果并写入 test/last-report.json。
 * 退出码：0 全部通过、1 有失败项、2 用法/环境问题、4 浏览器提前退出、5 超时。
 */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import os from "node:os";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const project = path.resolve(here, "..");

const [harnessArg, clientArg, ...extraFlags] = process.argv.slice(2);
if (harnessArg === undefined || clientArg === undefined) {
  console.error("用法: node test/run-harness.mjs <harness html> <client.js> [额外的 chrome 参数...]");
  process.exit(2);
}
const harnessFile = path.isAbsolute(harnessArg) ? harnessArg : path.join(here, harnessArg);
const clientFile = path.isAbsolute(clientArg) ? clientArg : path.join(project, clientArg);
for (const file of [harnessFile, clientFile]) {
  if (!fs.existsSync(file)) {
    console.error(`找不到文件: ${file}`);
    process.exit(2);
  }
}
const chrome = process.env.CHROME_BIN;
if (chrome === undefined || !fs.existsSync(chrome)) {
  console.error("没有找到浏览器：请设置 CHROME_BIN 指向 chrome-headless-shell.exe（或 chromium）");
  process.exit(2);
}

const html = fs.readFileSync(harnessFile);
const client = fs.readFileSync(clientFile);
// 夹具：image-menu harness 断言 120×80 PNG 与 90×60 JPEG 的尺寸与格式，按请求的扩展名分派
const assets = path.join(here, "preview", "assets");
const fixturePng = fs.existsSync(path.join(assets, "fixture.png")) ? fs.readFileSync(path.join(assets, "fixture.png")) : Buffer.alloc(0);
const fixtureJpeg = fs.existsSync(path.join(assets, "fixture.jpg")) ? fs.readFileSync(path.join(assets, "fixture.jpg")) : Buffer.alloc(0);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-azure-harness-"));

let finished = false;
let child;
function finish(code) {
  if (finished) return;
  finished = true;
  try { child?.kill(); } catch { /* 已经退出 */ }
  // Windows 上浏览器进程可能还攥着 chrome_debug.log，删不掉就留给系统临时目录，不影响结果
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* 忽略 */ }
  setTimeout(() => process.exit(code), 120);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  if (url.pathname === "/") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(html);
    return;
  }
  if (url.pathname === "/client.js") {
    res.writeHead(200, { "content-type": "text/javascript; charset=utf-8" });
    res.end(client);
    return;
  }
  if (url.pathname === "/api/file") {
    const requested = url.searchParams.get("path") ?? "";
    const jpeg = /\.jpe?g$/i.test(requested);
    const body = jpeg ? fixtureJpeg : fixturePng;
    res.writeHead(200, {
      "content-type": jpeg ? "image/jpeg" : "image/png",
      "content-length": String(body.length),
    });
    res.end(body);
    return;
  }
  if (url.pathname === "/report" && req.method === "POST") {
    let body = "";
    for await (const chunk of req) body += chunk;
    res.writeHead(204);
    res.end();
    let summary;
    try {
      summary = JSON.parse(body);
    } catch {
      console.log(body);
      finish(1);
      return;
    }
    fs.writeFileSync(path.join(here, "last-report.json"), `${JSON.stringify(summary, undefined, 2)}\n`, "utf8");
    const steps = Array.isArray(summary.steps) ? summary.steps : [];
    const failed = steps.filter(step => step.ok === false);
    for (const step of steps) console.log(`${step.ok === false ? "✘" : "✔"} ${step.name}${step.extra ? `  ${step.extra}` : ""}`);
    console.log(`\n${steps.length - failed.length}/${steps.length} 通过${failed.length === 0 ? "" : `，${failed.length} 项失败`}`);
    finish(failed.length === 0 && summary.ok !== false ? 0 : 1);
    return;
  }
  res.writeHead(404);
  res.end("not found");
});

server.listen(0, "127.0.0.1", () => {
  const port = server.address().port;
  child = spawn(chrome, [
    "--headless",
    "--no-sandbox",
    "--disable-gpu",
    "--hide-scrollbars",
    "--disable-logging",
    "--log-level=3",
    "--window-size=900,700",
    `--user-data-dir=${profile}`,
    ...extraFlags,
    `http://127.0.0.1:${port}/`,
  ], { stdio: "ignore" });
  child.on("exit", code => {
    if (!finished) {
      console.error("浏览器提前退出，退出码", code);
      finish(4);
    }
  });
  setTimeout(() => {
    if (!finished) {
      console.error("超时：30 秒内没有收到页面报告");
      finish(5);
    }
  }, 30000);
});
