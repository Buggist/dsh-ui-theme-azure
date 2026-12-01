# 参与贡献

欢迎 issue 和 PR。这个插件依赖 DSH 的内部类名与 `data-*` 属性，所以「为什么这么写」往往比「写成什么样」更重要——
请把原因写进 commit 与 PR 描述里。

## 报问题前

请带上这三样，能省掉一半来回：

1. 插件版本（组合包详情页或 `package.json`）与 DSH 版本；
2. 哪个开关出问题（行 id，例如 `ui-theme-azure-plugin-drop`）；
3. 对应的诊断 JSON（见 [DEVELOPMENT.md](DEVELOPMENT.md) 第 9 节），没有诊断就说清「点了什么、看到什么、期望什么」。

## 改代码

- **一个功能一个组件包**：DSH 的 `client-modules` 只把包根行认作客户端行，所以「一个开关 = 一个包」是硬约束，
  不要试图把多个功能塞进同一个包；
- host 半保持空实现（`lib/index.js` 只导出空 `apply`），它存在的意义只是占一行 Loader；
- 浏览器半不引第三方依赖，也不引别的组件；只用 DSH 的平台种子模块与全局 `--dsw-*` 设计令牌；
- 所有监听必须挂在 `ctx.effect` 的清理函数里，关掉开关要能彻底消失；
- 匹配类名用后缀（`[class*="_后缀"]`），不要用完整类名；不要引用 DSH 的 `@keyframes`。

## 提交前自检

```powershell
node --check components\<name>\lib\client.js
$env:CHROME_BIN="...\chrome-headless-shell.exe"
node test\run-harness.mjs harness-<name>.html components\<name>\lib\client.js
```

两条硬性要求：

1. **反向验证**：说明你是怎么把断言改红过一次的。没红过的断言不算验证。
2. **打包后复跑**：解开 `dists/` 里的 tgz，对包里的 `client.js` 再跑一遍。

## 许可

提交即表示同意以 [MIT](LICENSE) 许可发布你的贡献。
