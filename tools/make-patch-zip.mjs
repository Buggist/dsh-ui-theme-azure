/**
 * 把「桌面壳补丁」打成一个可以单独下载的 zip：`../dsh-ui-theme-azure-<版本>-patch.zip`
 *
 *   node tools/make-patch-zip.mjs [输出目录]
 *
 * 为什么要有它：Release 页原来只挂 tgz，而 `file-drag`（拖出文件）和 `session-delete`（删会话）
 * 需要 `tools/` 里的补丁脚本 —— 不 clone 仓库的人就拿不到这两个功能。发布时把补丁单独挂一个附件，
 * 用户下载 → 解压 → 双击 `tools\patch-all.bat` 即可，不必装 git。
 *
 * 实现上不依赖任何外部命令（Windows 的 Compress-Archive / tar 行为不一致）：
 * 自己写一个**只存储不压缩**的最小 ZIP（local header + central directory + EOCD，UTF-8 文件名）。
 * 文件总共几十 KB，压不压缩无所谓，换来的是跨平台、可重复、零依赖。
 */
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const version = JSON.parse(fs.readFileSync(path.join(project, "package.json"), "utf8")).version;
const destination = process.argv[2] === undefined ? path.resolve(project, "..") : path.resolve(process.argv[2]);
const root = `dsh-ui-theme-azure-${version}-patch`;

/* ───────────── 清单 ───────────── */

/** 补丁运行需要的东西：两个入口 + 内核 + 只读排查工具。 */
const FILES = [
	"tools/patch-all.bat",
	"tools/restore-all.bat",
	"tools/azure-patch.ps1",
	"tools/patch-desktop.mjs",
	"tools/inspect-asar.mjs",
];

const README = `DSH azure 组合包 · 桌面壳补丁（${version}）
================================================

这个压缩包里没有插件本体。插件本体是同一页的
  dsh-ui-theme-azure-${version}.tgz
先装它，再回来跑这里的补丁。

打补丁能给两个组件补上「桌面壳」能力：
  · file-drag       把交付文件拖出 DSH
  · session-delete  会话行里真的删掉会话（连日志目录）

用法
----
1. 先【完全退出 DSH】：托盘菜单「退出」，只关窗口不算。
2. 双击 tools\\patch-all.bat。
   它检测到 DSH 还在跑时会停下等你 —— 退出 DSH 后回窗口按回车，它复查确认才动手。
   **它不会替你结束 DSH。**
3. 看到「自检通过：两条通道都在」就好了，然后自己打开 DSH。
   （想让它顺手打开：tools\\patch-all.bat -Restart）

撤销
----
双击 tools\\restore-all.bat，会把 app.asar 还原成打补丁之前的那份（逐字节校验）。

注意
----
· 需要一个 node.exe（脚本会自己找：PATH → DSH 自带运行时 → 常见安装位置）。
· 找不到 DSH 安装位置时：tools\\patch-all.bat -InstallDir "C:\\...\\DeepSeek Harness"
· DSH 升级会覆盖 app.asar，补丁随之失效 —— 升级后重跑一次 patch-all.bat。
· 日志写在 tools\\azure-patch.log。
`;

/* ───────────── 最小 ZIP 写入器（store） ───────────── */

const CRC_TABLE = (() => {
	const table = new Int32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) c = (c & 1) === 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		table[n] = c;
	}
	return table;
})();

function crc32(buffer) {
	let c = -1;
	for (let i = 0; i < buffer.length; i++) c = CRC_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8);
	return (c ^ -1) >>> 0;
}

function dosStamp(date) {
	const time = ((date.getHours() & 0x1f) << 11) | ((date.getMinutes() & 0x3f) << 5) | ((date.getSeconds() >> 1) & 0x1f);
	const day = (((date.getFullYear() - 1980) & 0x7f) << 9) | (((date.getMonth() + 1) & 0x0f) << 5) | (date.getDate() & 0x1f);
	return { time, day };
}

function buildZip(entries) {
	const stamp = dosStamp(new Date());
	const local = [];
	const central = [];
	let offset = 0;
	for (const entry of entries) {
		const name = Buffer.from(entry.name, "utf8");
		const data = entry.data;
		const crc = crc32(data);

		const head = Buffer.alloc(30);
		head.writeUInt32LE(0x04034b50, 0); // local file header
		head.writeUInt16LE(20, 4); // version needed
		head.writeUInt16LE(0x0800, 6); // UTF-8 文件名
		head.writeUInt16LE(0, 8); // 存储
		head.writeUInt16LE(stamp.time, 10);
		head.writeUInt16LE(stamp.day, 12);
		head.writeUInt32LE(crc, 14);
		head.writeUInt32LE(data.length, 18);
		head.writeUInt32LE(data.length, 22);
		head.writeUInt16LE(name.length, 26);
		head.writeUInt16LE(0, 28);
		local.push(head, name, data);

		const record = Buffer.alloc(46);
		record.writeUInt32LE(0x02014b50, 0); // central directory header
		record.writeUInt16LE(20, 4); // version made by
		record.writeUInt16LE(20, 6); // version needed
		record.writeUInt16LE(0x0800, 8);
		record.writeUInt16LE(0, 10);
		record.writeUInt16LE(stamp.time, 12);
		record.writeUInt16LE(stamp.day, 14);
		record.writeUInt32LE(crc, 16);
		record.writeUInt32LE(data.length, 20);
		record.writeUInt32LE(data.length, 24);
		record.writeUInt16LE(name.length, 28);
		record.writeUInt16LE(0, 30); // extra
		record.writeUInt16LE(0, 32); // comment
		record.writeUInt16LE(0, 34); // disk start
		record.writeUInt16LE(0, 36); // internal attrs
		record.writeUInt32LE(0, 38); // external attrs
		record.writeUInt32LE(offset, 42);
		central.push(record, name);

		offset += head.length + name.length + data.length;
	}
	const directory = Buffer.concat(central);
	const end = Buffer.alloc(22);
	end.writeUInt32LE(0x06054b50, 0); // EOCD
	end.writeUInt16LE(0, 4);
	end.writeUInt16LE(0, 6);
	end.writeUInt16LE(entries.length, 8);
	end.writeUInt16LE(entries.length, 10);
	end.writeUInt32LE(directory.length, 12);
	end.writeUInt32LE(offset, 16);
	end.writeUInt16LE(0, 20);
	return Buffer.concat([...local, directory, end]);
}

/* ───────────── 装配 ───────────── */

const entries = [];
for (const relative of FILES) {
	const full = path.join(project, relative);
	if (!fs.existsSync(full)) throw new Error(`少了文件：${relative}`);
	entries.push({ name: `${root}/${relative.split(path.sep).join("/")}`, data: fs.readFileSync(full) });
}
// 说明文件用 UTF-8 BOM：老版记事本打开不会乱码
entries.push({ name: `${root}/使用补丁.txt`, data: Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(README, "utf8")]) });

const zip = buildZip(entries);
fs.mkdirSync(destination, { recursive: true });
const output = path.join(destination, `dsh-ui-theme-azure-${version}-patch.zip`);
fs.writeFileSync(output, zip);

console.log(`补丁包: ${output}`);
console.log(`  大小 ${zip.length} 字节 · ${entries.length} 个条目 · SHA256 ${createHash("sha256").update(zip).digest("hex").toUpperCase()}`);
for (const entry of entries) console.log(`  · ${entry.name.slice(root.length + 1)} (${entry.data.length} B)`);
console.log(`\n（解压后双击 ${root}/tools/patch-all.bat；DSH 需完全退出）`);