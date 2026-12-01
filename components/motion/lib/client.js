/**
 * dsh-ui-theme-azure-motion —— 把「进行中」那个转圈动画找回来（**非主题项 / 显示修复**）。
 *
 * 现象：会话在处理中、任务在进行中时，旁边的小圆圈是**静止的**，看着像卡住了。
 *
 * 根因（已在这台机器上验证，不是 DSH 的 bug）：
 *   Windows 的「动画效果」被关掉了（设置 → 辅助功能 → 视觉效果 → 动画效果；
 *   底层是 SystemParametersInfo(SPI_GETCLIENTAREAANIMATION) 返回 false）。
 *   Chromium 据此报告 prefers-reduced-motion: reduce，而 DSH 的 StateDot 样式里
 *   明确写了：
 *
 *     @media (prefers-reduced-motion: reduce) {
 *       .spinnerMotion, .spinnerArc { animation: none }
 *       .spinnerArc { stroke-dasharray: 18 150; stroke-dashoffset: -3 }
 *     }
 *
 *   所以它是**主动**停掉的（无障碍规范：用户要求减少动效），不是坏了。
 *
 * 本组件做的事：只在 prefers-reduced-motion: reduce 这一个分支里，把那两个类名的
 * 动画重新挂上，其它一切照旧（别的动效仍然遵循系统设置）。关掉这一行即恢复原样。
 *
 * 两个实现细节：
 *   1) 不复用 DSH 的 @keyframes —— 它带 CSS module 的作用域后缀（`_dsh-state-dot-spin_1i3xo_1`），
 *      哈希每次构建都会变。这里自己定义 `az-state-dot-spin` / `az-state-dot-dash`，
 *      与 DSH 的类名解耦，只依赖 `_spinnerMotion` / `_spinnerArc` 这两个稳定的类名后缀。
 *   2) 用 `[class*="_spinnerMotion"]` 匹配（类名 = 构建哈希 + 后缀），并加 !important：
 *      我们的样式表晚于 shell 的 CSS 插入，同特异性下本来就赢，!important 只是多一层保险。
 *
 * StateDot 自己会用 `animation.startTime = 0` 对齐相位，我们的动画同样会被它对齐，
 * 所以多个转圈不会各转各的。
 */
window.__ModuleLoader__.load({
	id: "dsh-ui-theme-azure-motion",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

		/** 插件标识，与 package.json 的 name 一致。 */
		const PLUGIN_ID = "dsh-ui-theme-azure-motion";

		/** 诊断键：确认这一行到底生效没有。 */
		const DIAG_KEY = "dsh:theme-azure-motion:diag";

		const CSS = `
/* 只在"系统要求减少动效"这一个分支里动手；正常环境下本文件不产生任何效果。 */
@media (prefers-reduced-motion: reduce) {
	/* 整组旋转（含轨道与弧线） */
	[class*="_spinnerMotion"] {
		transform-origin: center;
		animation: az-state-dot-spin 1.5s linear infinite !important;
	}
	/* 弧线自己还有一段伸缩，两个动画同周期才不会显得乱 */
	[class*="_spinnerArc"] {
		stroke-dasharray: 12 150;
		animation: az-state-dot-dash 1.5s ease-in-out infinite !important;
	}
}
@keyframes az-state-dot-spin {
	to { transform: rotate(360deg); }
}
@keyframes az-state-dot-dash {
	0% { stroke-dasharray: 12 150; stroke-dashoffset: 0; }
	50% { stroke-dasharray: 24 150; stroke-dashoffset: -6; }
	100% { stroke-dasharray: 12 150; stroke-dashoffset: 0; }
}
`;

		function recordDiag(extra) {
			try {
				window.localStorage.setItem(DIAG_KEY, JSON.stringify({ at: Date.now(), ...extra }));
			} catch (_error) {
				// localStorage 不可用就算了
			}
		}

		function reducedMotion() {
			try {
				return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
			} catch (_error) {
				return false;
			}
		}

		function apply(ctx) {
			if (typeof document === "undefined") return;
			ctx.effect(() => {
				const tag = document.createElement("style");
				tag.id = "dsh-theme-azure-motion-style";
				tag.dataset.plugin = PLUGIN_ID;
				tag.dataset.pluginCss = `${PLUGIN_ID}/motion.css`;
				tag.textContent = CSS;
				document.head.appendChild(tag);

				// 只在"真的被系统关掉了动画"时提示一次，正常机器上不留痕迹
				const reduced = reducedMotion();
				recordDiag({ event: "install", reducedMotion: reduced });
				if (reduced) {
					if (typeof console !== "undefined") {
						console.info(`[${PLUGIN_ID}] 系统报告 prefers-reduced-motion: reduce，已为「进行中」的转圈恢复动画（关掉本行即恢复原样）`);
					}
				}

				return () => {
					tag.remove();
					recordDiag({ event: "dispose" });
				};
			}, `${PLUGIN_ID}: restore the running spinner`);
		}

		exports.apply = apply;
		return module.exports;
	}
});
