// 只读：摸清 app.asar 的头结构、文件顺序与 offset 规律，为打补丁做准备
//
//   node tools/inspect-asar.mjs [app.asar 路径]
//
// 不写死路径：没给参数时用 DSH_ASAR；再没有就报错（定位逻辑与 patch-desktop.mjs 相同，
// 这里刻意不复制那套探测——调试工具宁可要你显式给路径，也不要猜错文件）。
import fs from "node:fs";

const asar = process.argv[2] ?? process.env.DSH_ASAR;
if (asar === undefined || asar === "") {
	console.error("用法: node tools/inspect-asar.mjs <...\\resources\\app.asar>（或设 DSH_ASAR）");
	process.exit(2);
}
const buf = fs.readFileSync(asar);
const headerSize = buf.readUInt32LE(4);
const jsonLen = buf.readUInt32LE(12);
const jsonStart = 16;
const jsonText = buf.subarray(jsonStart, jsonStart + jsonLen).toString("utf8");
const header = JSON.parse(jsonText);

console.log("文件大小:", buf.length);
console.log("u32:", buf.readUInt32LE(0), headerSize, buf.readUInt32LE(8), jsonLen);
console.log("json 末尾是否有填充:", JSON.stringify(jsonText.slice(-8)));
console.log("数据起点 16+headerSize =", 16 + headerSize, "| json 结束 =", jsonStart + jsonLen);

const entries = [];
(function walk(node, prefix) {
	if (node.files === undefined) {
		entries.push({ path: prefix, size: node.size, offset: Number(node.offset) });
		return;
	}
	for (const [name, child] of Object.entries(node.files)) walk(child, prefix === "" ? name : `${prefix}/${name}`);
})(header, "");

console.log("文件数:", entries.length);
let sequential = true;
let expected = entries[0].offset;
for (const entry of entries) {
	if (entry.offset !== expected) sequential = false;
	expected = entry.offset + entry.size;
}
console.log("offset 是否紧密顺序排列:", sequential);
console.log("首个文件:", JSON.stringify(entries[0]));
console.log("末个文件尾:", entries.at(-1).offset + entries.at(-1).size, "| 文件总长:", buf.length);
