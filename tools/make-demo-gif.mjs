/**
 * 把一段屏幕录像（mp4/mkv/webm…）转成 README 用的动图。
 *
 *   node tools/make-demo-gif.mjs --in 拖入.mkv --out docs/screenshots/drop-in.gif \
 *        --start 3.2 --duration 7 --width 960 --fps 14
 *
 * 可选：
 *   --crop 1200:760:140:90   先裁一块（宽:高:左上 x:左上 y，单位是源视频像素）
 *   --max-mb 4               超过就自动降色/降帧重来（默认 4）
 *   --ffmpeg <path>          指定 ffmpeg（也可用环境变量 FFMPEG_BIN，默认走 PATH）
 *   --palette-colors 192     调色板颜色数上限（默认 192）
 *   --no-dither              关掉抖动，体积更小但渐变会有色带
 *
 * 为什么要两遍：GIF 最多 256 色，直接从视频压会脏；先 palettegen 采样出本片专用调色板，
 * 再用 paletteuse 上色，颜色和体积都明显好于一句 -vf scale 硬压。
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (!key.startsWith("--")) continue;
    const name = key.slice(2);
    if (name === "no-dither") { out.noDither = true; continue; }
    const value = argv[i + 1];
    if (value === undefined || value.startsWith("--")) {
      throw new Error(`参数 ${key} 缺少取值`);
    }
    out[name] = value;
    i += 1;
  }
  return out;
}

function usage(message) {
  if (message !== undefined) console.error(`✘ ${message}\n`);
  console.error("用法：node tools/make-demo-gif.mjs --in <录像> --out <gif> [--start 秒] [--duration 秒] [--width 960] [--fps 14] [--crop w:h:x:y] [--max-mb 4] [--ffmpeg <path>]");
  process.exit(2);
}

let args;
try {
  args = parseArgs(process.argv.slice(2));
} catch (error) {
  usage(error.message);
}

if (args.in === undefined) usage("缺少 --in");
if (args.out === undefined) usage("缺少 --out");

const input = path.resolve(args.in);
if (!fs.existsSync(input)) usage(`找不到输入文件 ${input}`);

const output = path.resolve(project, args.out);
const ffmpeg = args.ffmpeg ?? process.env.FFMPEG_BIN ?? "ffmpeg";
const width = Number(args.width ?? 960);
const fps = Number(args.fps ?? 14);
const start = args.start === undefined ? undefined : Number(args.start);
const duration = args.duration === undefined ? undefined : Number(args.duration);
const maxBytes = Number(args["max-mb"] ?? 4) * 1024 * 1024;
const baseColors = Number(args["palette-colors"] ?? 192);

if (!Number.isFinite(width) || width < 120) usage("--width 需要 >= 120");
if (!Number.isFinite(fps) || fps <= 0 || fps > 60) usage("--fps 需要 0 < fps <= 60");
if (start !== undefined && !Number.isFinite(start)) usage("--start 需要数字");
if (duration !== undefined && !Number.isFinite(duration)) usage("--duration 需要数字");

const crop = args.crop;
if (crop !== undefined && !/^\d+:\d+:\d+:\d+$/.test(crop)) usage("--crop 需要 宽:高:x:y 四个整数");

const probe = spawnSync(ffmpeg, ["-hide_banner", "-i", input], { encoding: "utf8" });
const probeText = `${probe.stdout ?? ""}${probe.stderr ?? ""}`;
if (!/Input #0/.test(probeText)) {
  usage(`读不了 ${input}：ffmpeg（${ffmpeg}）不可用或文件损坏`);
}
const videoLine = (probeText.split(/\r?\n/).find(line => /Stream #0:0/.test(line)) ?? "").trim();
const durationLine = (probeText.match(/Duration:\s*([\d:.]+)/) ?? [])[1] ?? "?";

/** 每轮尝试的（颜色数、帧率、宽度）。体积超标时按顺序降级。 */
const attempts = [
  { colors: baseColors, fps, width },
  { colors: Math.min(baseColors, 128), fps, width },
  { colors: Math.min(baseColors, 96), fps: Math.max(8, Math.round(fps * 0.75)), width },
  { colors: 64, fps: Math.max(8, Math.round(fps * 0.6)), width: Math.round(width * 0.85) },
  { colors: 48, fps: Math.max(6, Math.round(fps * 0.5)), width: Math.round(width * 0.7) },
];

function buildFilters(attempt, withPalette) {
  const parts = [];
  if (crop !== undefined) parts.push(`crop=${crop}`);
  parts.push(`fps=${attempt.fps}`);
  parts.push(`scale=${attempt.width}:-1:flags=lanczos`);
  if (withPalette) {
    parts.push("split[a][b]");
    parts.push(`[a]palettegen=max_colors=${attempt.colors}:stats_mode=diff[p]`);
    const dither = args.noDither ? "none" : "bayer:bayer_scale=3";
    parts.push(`[b][p]paletteuse=dither=${dither}:diff_mode=rectangle`);
  } else {
    parts.push(`palettegen=max_colors=${attempt.colors}:stats_mode=diff`);
  }
  return parts.join(",");
}

function seekArgs() {
  const list = [];
  if (start !== undefined) list.push("-ss", String(start));
  if (duration !== undefined) list.push("-t", String(duration));
  return list;
}

fs.mkdirSync(path.dirname(output), { recursive: true });
const palette = path.join(path.dirname(output), ".palette.png");

let produced = undefined;
for (let index = 0; index < attempts.length; index += 1) {
  const attempt = attempts[index];

  const pass1 = spawnSync(ffmpeg, [
    "-hide_banner", "-loglevel", "error", "-y",
    ...seekArgs(), "-i", input,
    "-vf", buildFilters(attempt, false),
    palette,
  ], { encoding: "utf8" });
  if (pass1.status !== 0) {
    console.error(pass1.stderr ?? "");
    console.error(`✘ 第一遍（采样调色板）失败，退出码 ${pass1.status}`);
    process.exit(3);
  }

  const pass2 = spawnSync(ffmpeg, [
    "-hide_banner", "-loglevel", "error", "-y",
    ...seekArgs(), "-i", input, "-i", palette,
    "-lavfi", buildFilters(attempt, true),
    "-loop", "0", output,
  ], { encoding: "utf8" });
  if (pass2.status !== 0) {
    console.error(pass2.stderr ?? "");
    console.error(`✘ 第二遍（上色成 GIF）失败，退出码 ${pass2.status}`);
    process.exit(3);
  }

  const size = fs.statSync(output).size;
  produced = { attempt, size };
  const tag = index === 0 ? "✔" : "↻";
  console.log(`${tag} ${path.relative(project, output)}  ${attempt.width}px · ${attempt.colors} 色 · ${attempt.fps} fps · ${(size / 1024).toFixed(0)} KB`);
  if (size <= maxBytes) break;
  if (index < attempts.length - 1) {
    console.log(`  超过 ${(maxBytes / 1024 / 1024).toFixed(1)} MB，降级重来`);
  }
}

fs.rmSync(palette, { force: true });

const gifProbe = spawnSync(ffmpeg, ["-hide_banner", "-i", output], { encoding: "utf8" });
const gifInfo = `${gifProbe.stdout ?? ""}${gifProbe.stderr ?? ""}`;
const gifDim = (gifInfo.match(/Video:\s*gif.*?,\s*(\d+x\d+)/) ?? [])[1] ?? "?";

console.log(`\n源文件  ${path.basename(input)}  ${durationLine} · ${videoLine.replace(/^Stream #0:0:\s*Video:\s*/, "")}`);
console.log(`成品    ${gifDim} · ${(produced.size / 1024).toFixed(0)} KB`);
if (produced.size > maxBytes) {
  console.error(`✘ 降到最低配置仍超过 ${(maxBytes / 1024 / 1024).toFixed(1)} MB，请缩短时长或减小 --width`);
  process.exit(4);
}
