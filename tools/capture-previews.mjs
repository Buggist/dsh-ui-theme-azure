/**
 * 生成 README 用的预览图。
 *
 *   node tools/capture-previews.mjs            # 输出到 docs/screenshots/
 *   node tools/capture-previews.mjs --out tmp  # 输出到别的目录
 *
 * 依赖：本机有 Chromium 内核的浏览器（无头壳即可）。
 *   PowerShell: $env:CHROME_BIN="C:\path\to\chrome-headless-shell.exe"
 *   找不到时脚本会给出提示并退出 2。
 *
 * 做法：把 test/preview/ 里的隔离页面和对应组件的 client.js 起一个本地静态服务，
 * 再用无头浏览器截图。页面里的 DSH 骨架是仿的（不是真实会话），
 * 但样式来自组件本身，所以颜色/阴影/间距是真实输出。
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const preview = path.join(project, "test", "preview");
const outIndex = process.argv.indexOf("--out");
const out = path.resolve(project, outIndex > 0 && process.argv[outIndex + 1] !== undefined
  ? process.argv[outIndex + 1]
  : path.join("docs", "screenshots"));
const chrome = process.env.CHROME_BIN;
if (chrome === undefined || !fs.existsSync(chrome)) {
  console.error("没有找到浏览器：请设置 CHROME_BIN 指向 chrome-headless-shell.exe（或 chromium）");
  process.exit(2);
}

/** 每张图：页面、组件 client、窗口尺寸、查询串。 */
const SHOTS = [
  { name: "image-menu", page: "image-menu.html", client: "image-menu", size: "900,600", query: "" },
  { name: "image-menu-dark", page: "image-menu.html", client: "image-menu", size: "900,600", query: "?theme=dark" },
  { name: "lightbox-close", page: "lightbox.html", client: "image-menu", size: "900,600", query: "" },
];

const sample = fs.readFileSync(path.join(preview, "assets", "sample.png"));
const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  const shot = server.current;
  if (url.pathname === "/") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(fs.readFileSync(path.join(preview, shot.page)));
    return;
  }
  if (url.pathname === "/client.js") {
    if (shot.client === undefined) { res.writeHead(404); res.end("no client"); return; }
    const source = fs.readFileSync(path.join(project, "components", shot.client, "lib", "client.js"));
    res.writeHead(200, { "content-type": "text/javascript; charset=utf-8" });
    res.end(source);
    return;
  }
  if (url.pathname === "/api/file") {
    res.writeHead(200, { "content-type": "image/png", "content-length": String(sample.length) });
    res.end(sample);
    return;
  }
  res.writeHead(404);
  res.end("not found");
});

fs.mkdirSync(out, { recursive: true });
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-azure-preview-"));

let failed = 0;
try {
  for (const shot of SHOTS) {
    server.current = shot;
    const file = path.join(out, `${shot.name}.png`);
    fs.rmSync(file, { force: true });
    await new Promise(resolve => {
      const child = spawn(chrome, [
        "--headless",
        "--no-sandbox",
        "--disable-gpu",
        "--hide-scrollbars",
        `--force-device-scale-factor=${shot.scale ?? 1}`,
        `--window-size=${shot.size}`,
        `--user-data-dir=${profile}`,
        "--virtual-time-budget=3000",
        `--screenshot=${file}`,
        `http://127.0.0.1:${port}/${shot.query}`,
      ], { stdio: "ignore" });
      child.on("exit", resolve);
    });
    if (fs.existsSync(file)) {
      console.log(`✔ ${path.relative(project, file)}  ${(fs.statSync(file).size / 1024).toFixed(1)} KB`);
    } else {
      failed += 1;
      console.error(`✘ ${shot.name} 截图失败`);
    }
  }
} finally {
  server.close();
  fs.rmSync(profile, { recursive: true, force: true });
}

if (failed > 0) process.exit(1);
console.log(`\n${SHOTS.length} 张预览图已生成于 ${path.relative(project, out)}/`);
