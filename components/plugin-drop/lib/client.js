/**
 * dsh-ui-theme-azure-plugin-drop —— 把 .tgz 插件包拖进「添加插件」对话框（**非主题项 / 桌面增强**）。
 *
 * 背景：DSH 的「添加插件」对话框只提供一个路径输入框，要求用户自己找到文件、
 * 复制完整路径再粘贴，对非技术用户很不友好。桌面壳的 preload 为此留了桥
 * `window.__DSH_HOST_PATHS__.pathFor(file)`（Electron 的 webUtils.getPathForFile），
 * 能把拖进来的文件还原成真实绝对路径——浏览器做不到这一步。
 *
 * 行为：
 *   · 安装对话框处于编辑态时，把 .tgz / .tar.gz 拖到窗口任意位置松手，
 *     路径自动填入输入框；用户仍然点「安装」确认（不自动执行安装）。
 *   · 拖动经过时显示「松开即可填入安装路径」的全屏提示。
 *   · 输入框右侧常驻一枚小字「可拖入 .tgz」，说明这个框还能收拖入的文件：
 *     它属于输入框本身，输入框一有内容就淡出，不与下方的「插件安装引导和示例」抢行。
 *   · 点「安装」时如果这个 tgz 对应的插件**已经装过**，先自动卸载旧版再交给原流程安装，
 *     于是新版本热生效、不用手动卸载、也不用重启（3.3.0）。
 *   · 点「安装」必须一点就有反馈（3.8.2）：宿主库存是在对话框打开时就预读好的，点下去
 *     **同步**判断"这个包装过没有"——没装过就完全不拦（点击原样落到 DSH 自己的处理函数上），
 *     装过才拦下，并在同一拍把按钮置灰换字，再去做真正耗时的卸载。
 *   · 对话框底部那句「暂不支持自动更新，请先卸载再安装新版」已经过时，
 *     只改这句里的升级说明，讲清「本地 tgz 拖进来点安装即可」（3.4.0）。
 *
 * 三条边界：
 *   1) **只接管安装弹窗**：找不到弹窗时绝不 preventDefault，不干扰其它拖放；
 *   2) **不自动安装、也不自动卸载**：卸载只发生在用户点「安装」之后，且只针对
 *      「文件名对得上、宿主确认已装过、且可卸载」的包；安装仍由 DSH 自己的流程执行；
 *   3) **失败可见**：拿不到路径桥、文件类型不对、卸载失败，都会在徽章或提示条里说明原因，
 *      并把诊断写进 localStorage（键 dsh:plugin-drop:diag），不再静默失败。
 */
window.__ModuleLoader__.load({
	id: "dsh-ui-theme-azure-plugin-drop",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

		/** 插件标识，与 package.json 的 name 一致。 */
		const PLUGIN_ID = "dsh-ui-theme-azure-plugin-drop";

		const BADGE_CLASS = "dsh-plugin-drop-badge";
		const OVERLAY_ID = "dsh-plugin-drop-overlay";
		const TOAST_ID = "dsh-plugin-drop-toast";
		const DIAG_KEY = "dsh:plugin-drop:diag";

		/** 组件级总开关。 */
		const FEATURES = { dropToFill: true, autoUpgrade: true, rewriteUpgradeNotice: true };

		/**
		 * DSH 插件管理器的安装对话框：
		 *   [data-install-phase="idle"] 是编辑态（可以填路径）；
		 *   [class*="installDialog"] 是弹窗卡片本身（版本变化时的兜底入口）；
		 *   [class*="installField"] 是输入框所在的字段容器（类名带构建哈希前缀，用后缀匹配）。
		 */
		const WIZARD_SELECTOR = '[data-install-phase="idle"]';
		const DIALOG_SELECTOR = '[class*="installDialog"]';
		const FIELD_SELECTOR = '[class*="installField"]';

		/**
		 * 字段容器上的两个标记（attribute 名由 dataset 生成）：
		 *   data-dsh-drop-field  —— 给徽章提供定位上下文；
		 *   data-dsh-drop-filled —— 输入框已有内容时挂上，让徽章淡出、右侧留白收回去。
		 */
		/** 只接受 npm 安装包；目录拖入暂不支持（getPathForFile 对文件夹的行为未实测）。 */
		const ACCEPT = /\.(tgz|tar\.gz)$/i;

		/** 输入框右侧常驻徽章；失败时替换成短原因（长解释留在诊断里）。 */
		const BADGE_TEXT = "可拖入 .tgz";
		const BADGE_REJECT = "只支持 .tgz";
		const BADGE_NO_BRIDGE = "拖入不可用";

		let installed = false;
		let observer = null;
		let overlay = null;
		let dragDepth = 0;
		let flashTimer = 0;
		let toastTimer = 0;
		/** 路径桥是否可用（桌面壳 preload 注入）。false 时仍然安装，只降级并给出原因。 */
		let bridgeAvailable = false;
		/** apply 收到的 ctx：升级流程要从它的 remote 上拿 pluginManager。 */
		let ctxRef = null;
		/** 正在跑升级流程时，后续点击一律挡掉，避免重复卸载。 */
		let upgrading = false;
		/** 我们自己补发的那一次点击要放行。 */
		let bypassNextClick = false;

		/**
		 * 宿主库存缓存（3.8.2）。
		 *
		 * 点「安装」是一次同步的用户动作：DSH 自己的处理函数会在**同一拍**把按钮切成「检查中…」。
		 * 而我们为了判断"这个包是不是已经装过"要去问宿主——`listBundles()` 是一趟要读 profile、
		 * 逐个读 manifest、再算兼容性的 IPC。等它回来才放行点击，按钮就会僵住几百毫秒，
		 * 用户会怀疑自己到底点没点到（3.3.0 ~ 3.8.1 期间就是这样）。
		 *
		 * 所以：对话框一出现、输入框一有动静就在后台预读一份库存；点下去时用缓存**同步**判断。
		 * 缓存说"没装过"（绝大多数情况）→ 完全放行，一次 preventDefault 都不做，
		 * 反馈速度和没有本功能时一模一样。
		 */
		let bundleCache = { at: 0, map: null };
		let cachePending = false;
		let cacheTimer = 0;
		/** 缓存多久算过期。宿主一有事就会广播 plugin-manager/changed，那时会立刻作废，所以这里只是兜底。 */
		const CACHE_TTL_MS = 10000;
		const CACHE_REFRESH_DELAY_MS = 120;

		const CSS = `
[data-dsh-drop-field] {
	position: relative;
}
/* 双写属性选择器，专为在优先级上与 DSH 的 .xxx_installField input[type=text] 打平（我们的样式后插入，平局即胜） */
[data-dsh-drop-field][data-dsh-drop-field] > input[type="text"] {
	padding-right: 100px;
}
[data-dsh-drop-field][data-dsh-drop-field][data-dsh-drop-filled] > input[type="text"] {
	padding-right: 14px;
}
.${BADGE_CLASS} {
	position: absolute;
	top: 0;
	right: 14px;
	height: 40px;
	display: flex;
	align-items: center;
	font-size: 11px;
	line-height: 16px;
	color: var(--dsw-alias-label-tertiary, #81858c);
	pointer-events: none;
	white-space: nowrap;
	user-select: none;
}
[data-dsh-drop-filled] > .${BADGE_CLASS}:not([data-flash]):not([data-note]) {
	display: none;
}
.${BADGE_CLASS}[data-note] {
	color: var(--dsw-alias-label-secondary, #61666b);
}
.${BADGE_CLASS}[data-warning] {
	color: var(--dsw-alias-state-error-primary, #c0392b);
}
.${BADGE_CLASS}[data-flash] {
	color: var(--dsw-alias-state-error-primary, #c0392b);
}
#${TOAST_ID} {
	position: fixed;
	left: 50%;
	bottom: 28px;
	transform: translateX(-50%) translateY(8px);
	z-index: 1250;
	max-width: min(520px, calc(100vw - 48px));
	padding: 9px 14px;
	border: 0.5px solid var(--dsw-alias-border-l4, rgba(0, 0, 0, 0.16));
	border-radius: var(--dsw-radius-md, 8px);
	background: var(--dsw-alias-bg-base, #ffffff);
	color: var(--dsw-alias-label-secondary, #61666b);
	font-family: inherit;
	font-size: 12.5px;
	line-height: 18px;
	box-shadow: var(--dsw-elevation-prominent, 0 8px 24px rgba(0, 0, 0, 0.18));
	opacity: 0;
	visibility: hidden;
	transition: opacity 0.16s ease, transform 0.16s ease;
	pointer-events: none;
}
#${TOAST_ID}[data-visible] {
	opacity: 1;
	visibility: visible;
	transform: translateX(-50%) translateY(0);
}
#${TOAST_ID}[data-error] {
	color: var(--dsw-alias-state-error-primary, #c0392b);
}
#${OVERLAY_ID} {
	position: fixed;
	inset: 0;
	z-index: 1200;
	display: none;
	align-items: center;
	justify-content: center;
	background: rgba(10, 12, 16, 0.28);
	pointer-events: none;
	font-family: inherit;
}
#${OVERLAY_ID}[data-visible] {
	display: flex;
}
#${OVERLAY_ID} .dsh-plugin-drop-overlay__card {
	padding: 18px 26px;
	border: 2px dashed var(--dsw-alias-state-business-primary, #4176e6);
	border-radius: var(--dsw-radius-lg, 12px);
	background: var(--dsw-alias-bg-base, #ffffff);
	color: var(--dsw-alias-label-primary, #0f1115);
	font-size: 14px;
	line-height: 22px;
	box-shadow: var(--dsw-elevation-prominent, 0 8px 24px rgba(0, 0, 0, 0.18));
}`;

		/* ───────────── 基础查找 ───────────── */

		/** 桌面壳的路径桥；浏览器里不存在（浏览器拿不到拖入文件的真实路径）。 */
		function pathBridge() {
			const bridge = window.__DSH_HOST_PATHS__;
			return bridge !== undefined && bridge !== null && typeof bridge.pathFor === "function" ? bridge : null;
		}

		/** 是否运行在桌面壳里（preload 会在 <html data-platform> 上写平台名）。 */
		function isDesktopPlatform() {
			const platform = document.documentElement?.dataset?.platform;
			return typeof platform === "string" && platform !== "";
		}

		/** 安装对话框的根：优先编辑态向导，其次退回弹窗卡片。 */
		function dialogRoot() {
			return document.querySelector(WIZARD_SELECTOR) ?? document.querySelector(DIALOG_SELECTOR);
		}

		/** 当前可填写的路径输入框；对话框没开、阶段不对、输入框不可用都返回 null。 */
		function specInput() {
			const root = dialogRoot();
			if (root === null) return null;
			const field = root.querySelector(FIELD_SELECTOR);
			if (field === null) return null;
			const input = field.querySelector('input[type="text"]');
			if (!(input instanceof HTMLInputElement)) return null;
			if (input.disabled || input.readOnly) return null;
			return input;
		}

		/** 输入框所在的字段容器（徽章挂在这里，位置跟着输入框走）。 */
		function fieldOf(input) {
			const field = input.closest(FIELD_SELECTOR);
			return field instanceof HTMLElement ? field : null;
		}

		/* ───────────── 诊断（可离线读取） ───────────── */

		/**
		 * 把运行时状态写进 localStorage。DSH 出问题时可以直接从
		 * Local Storage/leveldb 里读出这个键，不用让用户开 DevTools。
		 */
		function recordDiag(extra) {
			try {
				const wizard = document.querySelector("[data-install-phase]");
				const payload = {
					at: Date.now(),
					version: "3.11.1",
					bridge: pathBridge() !== null,
					remote: pluginManager() !== null,
					desktop: isDesktopPlatform(),
					protocol: location.protocol,
					platform: document.documentElement?.dataset?.platform ?? null,
					body: document.body !== null,
					badge: document.querySelector(`.${BADGE_CLASS}`) !== null,
					input: specInput() !== null,
					phase: wizard === null ? null : wizard.dataset.installPhase,
					...extra
				};
				window.localStorage.setItem(DIAG_KEY, JSON.stringify(payload));
			} catch (_error) {
				// localStorage 不可用就算了
			}
		}

		/* ───────────── 输入框右侧徽章 ───────────── */

		function badgeIdleText() {
			return bridgeAvailable ? BADGE_TEXT : BADGE_NO_BRIDGE;
		}

		/** 把徽章摆到输入框右侧、垂直居中对齐输入框本体（高度实时量，不写死）。 */
		function placeBadge(badge, input) {
			if (input.offsetHeight <= 0) return;
			badge.style.top = `${input.offsetTop}px`;
			badge.style.height = `${input.offsetHeight}px`;
		}

		/** 清掉徽章与字段标记。 */
		function removeBadge() {
			for (const badge of document.querySelectorAll(`.${BADGE_CLASS}`)) badge.remove();
			for (const field of document.querySelectorAll("[data-dsh-drop-field]")) {
				delete field.dataset.dshDropField;
				delete field.dataset.dshDropFilled;
			}
		}

		/**
		 * 确保输入框右侧有徽章，并同步「已填写」状态（填了内容就淡出，让位给路径本身）。
		 * React 重渲染把它冲掉时会由观察器补回。
		 */
		function refreshBadge() {
			const input = specInput();
			if (input === null) {
				removeBadge();
				return;
			}
			const field = fieldOf(input);
			if (field === null) return;

			field.dataset.dshDropField = "";
			if (input.value === "") delete field.dataset.dshDropFilled;
			else field.dataset.dshDropFilled = "";

			let badge = field.querySelector(`:scope > .${BADGE_CLASS}`);
			if (badge === null) {
				badge = document.createElement("div");
				badge.className = BADGE_CLASS;
				field.appendChild(badge);
				recordDiag({ event: "badge" });
			}
			badge.dataset.plugin = PLUGIN_ID;
			placeBadge(badge, input);

			// 正在闪示原因或显示升级状态时不要覆盖文案，定时器 / 流程结束时负责还原
			if (badge.dataset.flash === undefined && badge.dataset.note === undefined) {
				badge.textContent = badgeIdleText();
				if (bridgeAvailable) delete badge.dataset.warning;
				else badge.dataset.warning = "";
			}
			// 对话框开着就在后台把库存预读一份，点「安装」时才可能同步决策
			scheduleCacheRefresh();
		}

		/** 临时把徽章改成一句原因，2.4 秒后还原。 */
		function flashBadge(text) {			const input = specInput();
			if (input === null) return;
			const field = fieldOf(input);
			if (field === null) return;
			const badge = field.querySelector(`:scope > .${BADGE_CLASS}`);
			if (badge === null) return;
			// 输入框已有内容时徽章是隐藏的：先摘掉 filled 标记，让它显形
			delete field.dataset.dshDropFilled;
			badge.textContent = text;
			badge.dataset.flash = "";
			window.clearTimeout(flashTimer);
			flashTimer = window.setTimeout(() => {
				if (!badge.isConnected) return;
				delete badge.dataset.flash;
				refreshBadge();
			}, 2400);
		}

		/* ───────────── 流程状态：先写在徽章上，出错才用提示条 ───────────── */

		/**
		 * 把徽章改成一条「进行中」状态（不自动还原）。
		 * 卸载阶段对话框还停在编辑态，徽章就在输入框右侧，说明「正在干什么」最不打扰；
		 * 一进入安装，DSH 自己的进度界面接管，徽章也会随输入框一起消失。
		 */
		function setBadgeNote(text) {
			const input = specInput();
			if (input === null) return;
			const field = fieldOf(input);
			if (field === null) return;
			const badge = field.querySelector(`:scope > .${BADGE_CLASS}`);
			if (badge === null) return;
			delete field.dataset.dshDropFilled;
			badge.textContent = text;
			delete badge.dataset.flash;
			badge.dataset.note = "";
		}

		function clearBadgeNote() {
			const badge = document.querySelector(`.${BADGE_CLASS}`);
			if (badge === null) return;
			delete badge.dataset.flash;
			delete badge.dataset.note;
			refreshBadge();
		}

		/* ───────────── 改写内置的安全提示（升级那句已经过时） ───────────── */

		/**
		 * DSH 安装对话框底部那段安全提示有两句，第二句原本是
		 * 「插件安装后，暂不支持自动更新。若需升级，请先卸载再安装新版……」。
		 * 装上本组件后这句已经不成立（本地 tgz 点一次「安装」就会先卸载再装），
		 * 留着会让用户白跑一遍卸载。这里只改第二句，第一句原文照旧。
		 */
		const NOTICE_ZH = "升级本地 .tgz：把新版拖进这里点「安装」，会自动卸载旧版再装，不需要重启；用包名或 GitHub 地址安装时，仍需先卸载旧版。";
		const NOTICE_EN = "To upgrade from a local .tgz, drop the new version here and press Install: the old version is uninstalled first and no restart is needed. Registry and GitHub specs still require uninstalling first.";
		/** 只在这两句原文上动手；文案变了就不猜，宁可不动。 */
		const NOTICE_ORIGINAL = [/暂不支持自动更新/, /automatic(?:ally)? update|uninstall [^.]{0,20}first and install/i];

		/** 被我们改过的节点 → 原文，卸载时还原。 */
		const noticeOriginals = new WeakMap();
		let noticeObserver = null;
		let noticeRoot = null;
		let noticeRecorded = false;

		function rewriteUpgradeNotice() {
			if (!FEATURES.rewriteUpgradeNotice) return;
			const root = dialogRoot();
			if (root === null) return;
			const box = root.querySelector('[class*="installSafetyText"]');
			if (box === null || box.children.length < 2) return;
			const sentence = box.children[1];
			if (!(sentence instanceof HTMLElement)) return;
			const current = sentence.textContent ?? "";
			const isOriginal = NOTICE_ORIGINAL.some((pattern) => pattern.test(current));
			const target = /[\u4e00-\u9fa5]/.test(current) ? NOTICE_ZH : NOTICE_EN;
			if (!isOriginal && current !== target) return;   // 不是我们认识的文案，不碰
			if (isOriginal && !noticeOriginals.has(sentence)) noticeOriginals.set(sentence, current);
			if (current === target) {
				sentence.dataset.dshDropNotice = "";
				return;
			}
			sentence.textContent = target;
			sentence.dataset.dshDropNotice = "";
			if (!noticeRecorded) {
				noticeRecorded = true;
				recordDiag({ event: "notice-rewritten" });
			}
		}

		/** 对话框可能在任意时刻出现/重建：把「只盯对话框」的观察器跟着换。 */
		function syncNoticeObserver() {
			if (!FEATURES.rewriteUpgradeNotice) return;
			const root = dialogRoot();
			if (root !== null && root === noticeRoot && noticeObserver !== null) {
				rewriteUpgradeNotice();
				return;
			}
			if (noticeObserver !== null) {
				noticeObserver.disconnect();
				noticeObserver = null;
			}
			noticeRoot = root;
			if (root === null) return;
			rewriteUpgradeNotice();
			// 只观察对话框子树：正文里的字符变化（流式输出）不走这个观察器
			noticeObserver = new MutationObserver(() => rewriteUpgradeNotice());
			noticeObserver.observe(root, { childList: true, subtree: true, characterData: true });
		}

		function restoreUpgradeNotice() {
			if (noticeObserver !== null) {
				noticeObserver.disconnect();
				noticeObserver = null;
			}
			noticeRoot = null;
			for (const sentence of document.querySelectorAll("[data-dsh-drop-notice]")) {
				const original = noticeOriginals.get(sentence);
				if (typeof original === "string") sentence.textContent = original;
				delete sentence.dataset.dshDropNotice;
			}
		}

		/* ───────────── 底部流程提示条（错误与兜底结果） ───────────── */

		function toastNode() {
			let node = document.getElementById(TOAST_ID);
			if (node !== null) return node;
			node = document.createElement("div");
			node.id = TOAST_ID;
			node.dataset.plugin = PLUGIN_ID;
			node.setAttribute("role", "status");
			document.body.appendChild(node);
			return node;
		}

		function showToast(text, options) {
			const node = toastNode();
			node.textContent = text;
			node.dataset.visible = "";
			if (options !== undefined && options.error === true) node.dataset.error = "";
			else delete node.dataset.error;
			window.clearTimeout(toastTimer);
			toastTimer = window.setTimeout(() => hideToast(), 20000);
		}

		function hideToast() {
			window.clearTimeout(toastTimer);
			const node = document.getElementById(TOAST_ID);
			if (node !== null) delete node.dataset.visible;
		}

		/* ───────────── 安装即升级：先卸载旧版，再让原流程装新版 ───────────── */

		/**
		 * 拿宿主的插件管理 Remote。
		 *
		 * cordis 是**按 inject 声明**放行服务的：没声明的服务，属性访问（`ctx.remote`）会抛错，
		 * `ctx.get("remote")` 也取不到。3.3.0 / 3.4.0 的自动升级就是这样静默失效的：
		 * 诊断里一直是 `remote: false`，事件 `upgrade-no-remote`。
		 *
		 * 正解是模块级 `exports.inject`（见文件末尾），与 shipped 的 ui-plugin-manager /
		 * ui-commands 同一套写法；`remote` 与 `remote.pluginManager` 是两个独立的服务键，
		 * 必须都列出来。下面的 `ctx.inject(...)` 只是运行期兜底，两条路都留着。
		 */
		let remoteCtx = null;

		function bindUpgradeRemote() {
			if (FEATURES.autoUpgrade !== true) return;
			if (typeof ctxRef?.inject !== "function") {
				recordDiag({ event: "upgrade-no-ctx-inject" });
				return;
			}
			try {
				ctxRef.inject(["remote", "remote.pluginManager"], (ctx) => {
					remoteCtx = ctx;
					recordDiag({ event: "upgrade-remote-ready" });
					// 宿主库存一变（装/卸/启停）就作废预读缓存，别拿旧数据决定"要不要先卸载"
					let off = null;
					try {
						if (typeof ctx.remote?.$on === "function") off = ctx.remote.$on("plugin-manager/changed", invalidateBundleCache);
					} catch (_error) {
						off = null;
					}
					return () => {
						if (typeof off === "function") off();
						remoteCtx = null;
					};
				});
			} catch (error) {
				recordDiag({ event: "upgrade-inject-failed", message: String((error && error.message) || error) });
			}
		}

		function pluginManager() {
			try {
				const manager = (remoteCtx ?? ctxRef)?.remote?.pluginManager;
				if (manager === null || manager === undefined) return null;
				if (typeof manager.listBundles !== "function") return null;
				if (typeof manager.removeBundle !== "function") return null;
				if (typeof manager.installBundle !== "function") return null;
				return manager;
			} catch (_error) {
				return null;
			}
		}

		/**
		 * 从 spec 猜包名：npm pack 产出的文件名固定是 `<name>-<version>.tgz`，
		 * 所以 `dsh-ui-theme-azure-3.2.2.tgz` → `dsh-ui-theme-azure`。
		 * 猜不出（作用域名、任意文件名）就返回 null，退回 DSH 原流程。
		 */
		function bundleNameFromSpec(spec) {
			const base = spec.split(/[\\/]/).pop() ?? "";
			const matched = base.match(/^(.+?)-\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.]+)*\.(?:tgz|tar\.gz)$/);
			return matched === null ? null : matched[1];
		}

		/* ───────────── 库存预读（让「安装」按钮一点就有反馈） ───────────── */

		/** 预读一份宿主库存；失败就保持原样，退回"点下去再查"。 */
		async function refreshBundleCache() {
			if (cachePending) return;
			const manager = pluginManager();
			if (manager === null) return;
			cachePending = true;
			try {
				const answer = await manager.listBundles();
				if (answer === null || answer.ok !== true || !Array.isArray(answer.value)) return;
				const map = new Map();
				for (const bundle of answer.value) {
					if (bundle === null || typeof bundle !== "object") continue;
					if (typeof bundle.name !== "string") continue;
					map.set(bundle.name, bundle);
				}
				bundleCache = { at: Date.now(), map };
			} catch (_error) {
				// 预读失败不影响主流程
			} finally {
				cachePending = false;
			}
		}

		function scheduleCacheRefresh() {
			if (bundleCache.map !== null && Date.now() - bundleCache.at < CACHE_TTL_MS) return;
			window.clearTimeout(cacheTimer);
			cacheTimer = window.setTimeout(() => { void refreshBundleCache(); }, CACHE_REFRESH_DELAY_MS);
		}

		function invalidateBundleCache() {
			window.clearTimeout(cacheTimer);
			bundleCache = { at: 0, map: null };
		}

		function cacheReady() {
			return bundleCache.map !== null && Date.now() - bundleCache.at < CACHE_TTL_MS;
		}

		/** 安装对话框里那个通栏主按钮（类名带构建哈希，用 `_wide` 后缀匹配）。 */
		function installButton() {
			const root = dialogRoot();
			return root === null ? null : root.querySelector('button[class*="wide"]');
		}

		/** 点下去的是不是「安装」那个按钮。 */
		function clickedInstallButton(target) {
			if (!(target instanceof Element)) return null;
			const button = target.closest("button");
			if (button === null || button === undefined) return null;
			return button === installButton() ? button : null;
		}

		/**
		 * 立刻把「安装」按钮按住并换成一句过渡文案——全部在**同步**上下文里完成，不等任何 await。
		 *
		 * 这不是"接管按钮外观"，只是一个几百毫秒的过渡态：等我们把点击还给 DSH 自己的流程，
		 * React 会按它自己的状态把文字和 disabled 重新渲染回去（「检查中…」）。
		 * 所以这里只改一个文本节点的 nodeValue（React 拿着同一个节点，下次渲染会覆盖它，不会错乱）。
		 */
		function holdInstallButton(button, text) {
			const inert = { setLabel() {}, release() {} };
			if (!(button instanceof HTMLButtonElement)) return inert;
			let label = null;
			for (let index = button.childNodes.length - 1; index >= 0; index--) {
				const node = button.childNodes[index];
				if (node.nodeType === Node.TEXT_NODE && (node.nodeValue ?? "").trim() !== "") {
					label = node;
					break;
				}
			}
			const original = label === null ? null : label.nodeValue;
			const setLabel = (next) => {
				if (label !== null && label.isConnected) label.nodeValue = next;
			};
			setLabel(text);
			button.disabled = true;
			button.setAttribute("aria-busy", "true");
			return {
				setLabel,
				release() {
					if (label !== null && label.isConnected && original !== null) label.nodeValue = original;
					button.disabled = false;
					button.removeAttribute("aria-busy");
				}
			};
		}

		/**
		 * 拦下一次「安装」：只处理本地 .tgz 路径。
		 *
		 * 关键在于**同步**决定要不要拦：
		 *   · 缓存说这个包没装过 → 直接 return false，不 preventDefault、不 stopPropagation，
		 *     点击原样落到 DSH 自己的处理函数上，「检查中…」在同一拍出现；
		 *   · 缓存说装过 → 拦住，同时立刻按住按钮给出反馈，再去做卸载。
		 * 只有缓存还没就绪（对话框刚出现就点）才会走到"先拦再查"，而且那时按钮也已经立刻有反馈。
		 */
		function interceptInstall(event) {
			const input = specInput();
			if (input === null) return false;
			const spec = input.value.trim();
			const name = bundleNameFromSpec(spec);
			if (name === null) return false;
			const manager = pluginManager();
			if (manager === null) {
				recordDiag({ event: "upgrade-no-remote", spec });
				return false;
			}
			if (cacheReady()) {
				const existing = bundleCache.map.get(name);
				if (existing === undefined || existing.installed !== true) {
					recordDiag({ event: "upgrade-pass-through", name });
					return false;
				}
				// 装着但卸不掉：也别拦，免得按钮闪一下"正在卸载旧版"；只提一句
				if (existing.removable !== true) {
					recordDiag({ event: "upgrade-not-removable", name });
					showToast(`「${name}」不能卸载，已按原流程安装`, { error: true });
					return false;
				}
				event.preventDefault();
				event.stopImmediatePropagation();
				void runUpgrade(manager, spec, name, installButton(), existing);
				return true;
			}
			event.preventDefault();
			event.stopImmediatePropagation();
			void runUpgrade(manager, spec, name, installButton(), null);
			return true;
		}

		function onInstallClick(event) {
			if (!FEATURES.autoUpgrade) return;
			if (bypassNextClick) {
				bypassNextClick = false;
				return;
			}
			if (clickedInstallButton(event.target) === null) return;
			interceptInstall(event);
		}

		function onInstallKeydown(event) {
			if (!FEATURES.autoUpgrade || event.key !== "Enter") return;
			if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
			const target = event.target;
			const input = specInput();
			if (input === null || target !== input) return;
			interceptInstall(event);
		}

		/**
		 * 升级流程：查是否已装 → 卸载 → 把点击还给原流程（DSH 自己跑 inspect/installBundle，
		 * 进度、构建批准、失败提示都还是它那一套）。
		 * 卸载后 `before` 里没有这个包，宿主就不会再报 `restart-required`，新版本热生效。
		 *
		 * @param known 缓存里已经确认「装着」的那条记录；同步判定命中时传进来，省掉一趟 IPC。
		 */
		async function runUpgrade(manager, spec, name, button, known) {
			if (upgrading) return;
			upgrading = true;
			// 点击已经被我们挡下了：先让用户立刻看到"点到了"，再去做真正耗时的事
			const hold = holdInstallButton(button, known === null ? "正在准备…" : "正在卸载旧版…");
			try {
				let existing = known === null ? undefined : known;
				if (existing === undefined) {
					let inventory = null;
					try {
						inventory = await manager.listBundles();
					} catch (_error) {
						inventory = null;
					}
					const bundles = inventory !== null && inventory.ok === true && Array.isArray(inventory.value) ? inventory.value : null;
					existing = bundles === null
						? undefined
						: bundles.find((item) => item !== null && typeof item === "object" && item.name === name);
					invalidateBundleCache();
				}
				if (existing === undefined || existing === null) {
					recordDiag({ event: "upgrade-none", name, spec });
					hold.release();
					resumeInstall(manager, spec, button);
					return;
				}
				if (existing.removable !== true) {
					recordDiag({ event: "upgrade-not-removable", name });
					hold.release();
					showToast(`「${name}」不能卸载，已按原流程安装`, { error: true });
					resumeInstall(manager, spec, button);
					return;
				}
				const version = typeof existing.version === "string" ? existing.version : "";
				recordDiag({ event: "upgrade-uninstalling", name, version });
				hold.setLabel(version === "" ? "正在卸载旧版…" : `正在卸载 ${version}…`);
				setBadgeNote(`正在卸载${version === "" ? "旧版" : ` ${version}`}…`);
				let removed = null;
				try {
					removed = await manager.removeBundle(name);
				} catch (error) {
					removed = { ok: false, error: { code: String((error && error.message) || error) } };
				}
				invalidateBundleCache();
				if (removed === null || removed.ok !== true) {
					const code = removed?.error?.code ?? "unknown";
					recordDiag({ event: "upgrade-uninstall-failed", name, code });
					clearBadgeNote();
					hold.release();
					showToast(`卸载旧版失败（${code}）：已停下，请在插件页手动处理后再安装`, { error: true });
					return;
				}
				recordDiag({ event: "upgrade-uninstalled", name, version });
				setBadgeNote("旧版已卸载，正在安装新版…");
				hold.release();
				resumeInstall(manager, spec, button);
			} finally {
				upgrading = false;
			}
		}

		/** 把「安装」这一下还给原流程；按钮已经不在就直接走 Remote 装。 */
		function resumeInstall(manager, spec, button) {
			window.setTimeout(() => {
				if (button !== null && button.isConnected) {
					bypassNextClick = true;
					button.click();
					bypassNextClick = false;
					return;
				}
				void directInstall(manager, spec);
			}, 0);
		}

		/** 兜底：对话框已经不在了，用同一套 Remote 直接装，并把结果说清楚。 */
		async function directInstall(manager, spec) {
			showToast("对话框已关闭，正在直接安装新版…");
			try {
				const result = await manager.installBundle(spec, { enabled: true });
				if (result === null || result.ok !== true) {
					const code = result?.error?.code ?? "unknown";
					recordDiag({ event: "upgrade-direct-failed", spec, code });
					showToast(`安装失败（${code}）`, { error: true });
					return;
				}
				const application = typeof result.value?.application === "string" ? result.value.application : "";
				recordDiag({ event: "upgrade-direct-installed", spec, application });
				showToast(application === "restart-required" ? "已安装新版，需要重启 DSH 生效" : "新版已安装");
			} catch (error) {
				recordDiag({ event: "upgrade-direct-error", spec, message: String((error && error.message) || error) });
				showToast(`安装失败：${String((error && error.message) || error)}`, { error: true });
			}
		}

		/* ───────────── 拖动提示层 ───────────── */

		function ensureOverlay() {
			if (overlay !== null && overlay.isConnected) return overlay;
			overlay = document.createElement("div");
			overlay.id = OVERLAY_ID;
			overlay.dataset.plugin = PLUGIN_ID;
			const card = document.createElement("div");
			card.className = "dsh-plugin-drop-overlay__card";
			card.textContent = "松开即可填入安装路径";
			overlay.appendChild(card);
			document.body.appendChild(overlay);
			return overlay;
		}

		function showOverlay() {
			ensureOverlay().dataset.visible = "";
		}

		function hideOverlay() {
			if (overlay !== null) delete overlay.dataset.visible;
		}

		/* ───────────── 取路径 / 填入 ───────────── */

		/** 从拖入的文件取真实绝对路径：优先 preload 桥，老版 Electron 退回 file.path。 */
		function pathOf(file) {
			const bridge = pathBridge();
			if (bridge !== null) {
				const path = bridge.pathFor(file);
				if (typeof path === "string" && path !== "") return path;
			}
			const legacy = file.path;
			return typeof legacy === "string" && legacy !== "" ? legacy : null;
		}

		/**
		 * 把路径写进受控 React 输入框。
		 * 直接赋值不会被 React 识别，必须用原生 setter 改值再派发 input 事件；
		 * 若下一拍发现值被 React 回滚，改用真实输入法（focus + select + insertText）兜底。
		 */
		function fillSpec(input, path) {
			input.focus();
			const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
			if (descriptor === undefined || descriptor.set === undefined) return false;
			descriptor.set.call(input, path);
			input.dispatchEvent(new Event("input", { bubbles: true }));
			window.setTimeout(() => {
				const current = specInput();
				if (current === null || current.value === path) return;
				current.focus();
				current.select();
				try {
					document.execCommand("insertText", false, path);
				} catch (_error) {
					// 两种方式都失败就放弃，用户仍可手动输入
				}
			}, 60);
			return true;
		}

		/* ───────────── 拖放 ───────────── */

		function hasFiles(event) {
			const types = event.dataTransfer === null ? null : event.dataTransfer.types;
			if (types === null || types === undefined) return false;
			for (const type of types) {
				if (type === "Files") return true;
			}
			return false;
		}

		function onDragEnter(event) {
			if (specInput() === null || !hasFiles(event)) return;
			dragDepth += 1;
			showOverlay();
		}

		function onDragOver(event) {
			if (specInput() === null) {
				dragDepth = 0;
				hideOverlay();
				return;
			}
			if (!hasFiles(event)) return;
			// 必须 preventDefault，否则浏览器不允许 drop
			event.preventDefault();
			if (event.dataTransfer !== null) event.dataTransfer.dropEffect = "copy";
			showOverlay();
		}

		function onDragLeave() {
			if (dragDepth === 0) return;
			dragDepth = Math.max(0, dragDepth - 1);
			if (dragDepth === 0) hideOverlay();
		}

		function onDrop(event) {
			dragDepth = 0;
			hideOverlay();
			const input = specInput();
			if (input === null) {
				recordDiag({ event: "drop-no-input", drop: true });
				return;
			}
			// 弹窗开着时，任何文件都不该触发浏览器打开文件
			event.preventDefault();
			event.stopPropagation();
			const files = event.dataTransfer === null ? null : event.dataTransfer.files;
			const file = files === null || files === undefined ? undefined : files[0];
			if (file === undefined) return;
			if (!ACCEPT.test(file.name)) {
				flashBadge(BADGE_REJECT);
				recordDiag({ event: "drop-reject", name: file.name });
				return;
			}
			const path = pathOf(file);
			if (path === null) {
				flashBadge(BADGE_NO_BRIDGE);
				recordDiag({ event: "drop-no-bridge", name: file.name });
				return;
			}
			fillSpec(input, path);
			recordDiag({ event: "drop-filled", name: file.name, path });
		}

		/* ───────────── 观察对话框出现 ───────────── */

		function couldContainDialog(node) {
			if (!(node instanceof Element)) return false;
			return node.matches(DIALOG_SELECTOR) || node.querySelector(DIALOG_SELECTOR) !== null
				|| node.matches(WIZARD_SELECTOR) || node.querySelector(WIZARD_SELECTOR) !== null;
		}

		function onMutations(records) {
			syncNoticeObserver();
			for (const record of records) {
				if (record.type === "attributes") {
					refreshBadge();
					return;
				}
				for (const node of record.addedNodes) {
					if (couldContainDialog(node)) {
						refreshBadge();
						return;
					}
				}
				// React 重渲染可能把我们的徽章节点删掉：有删除、且弹窗还在，就补回
				if (record.removedNodes.length > 0 && dialogRoot() !== null && document.querySelector(`.${BADGE_CLASS}`) === null) {
					refreshBadge();
				}
			}
		}

		/** 输入框内容变化（手输、粘贴、我们填入）时同步徽章的显隐与让位。 */
		function onInputChange(event) {
			const target = event.target;
			if (!(target instanceof HTMLInputElement) || target.type !== "text") return;
			if (target.closest(FIELD_SELECTOR) === null) return;
			refreshBadge();
		}

		/* ───────────── 生命周期 ───────────── */

		function install() {
			bridgeAvailable = pathBridge() !== null;

			const style = document.createElement("style");
			style.id = `${OVERLAY_ID}-style`;
			style.dataset.plugin = PLUGIN_ID;
			style.dataset.pluginCss = `${PLUGIN_ID}/plugin-drop.css`;
			style.textContent = CSS;
			document.head.appendChild(style);

			ensureOverlay();
			refreshBadge();
			syncNoticeObserver();
			bindUpgradeRemote();

			window.addEventListener("dragenter", onDragEnter, true);
			window.addEventListener("dragover", onDragOver, true);
			window.addEventListener("dragleave", onDragLeave, true);
			window.addEventListener("drop", onDrop, true);
			document.addEventListener("input", onInputChange, true);
			document.addEventListener("change", onInputChange, true);
			document.addEventListener("click", onInstallClick, true);
			document.addEventListener("keydown", onInstallKeydown, true);

			observer = new MutationObserver(onMutations);
			observer.observe(document.documentElement, {
				childList: true,
				subtree: true,
				attributes: true,
				attributeFilter: ["data-install-phase"]
			});

			recordDiag({ event: "install" });

			return () => {
				window.removeEventListener("dragenter", onDragEnter, true);
				window.removeEventListener("dragover", onDragOver, true);
				window.removeEventListener("dragleave", onDragLeave, true);
				window.removeEventListener("drop", onDrop, true);
				document.removeEventListener("input", onInputChange, true);
				document.removeEventListener("change", onInputChange, true);
				document.removeEventListener("click", onInstallClick, true);
				document.removeEventListener("keydown", onInstallKeydown, true);
				if (observer !== null) {
					observer.disconnect();
					observer = null;
				}
				window.clearTimeout(flashTimer);
				window.clearTimeout(toastTimer);
				invalidateBundleCache();
				hideToast();
				document.getElementById(TOAST_ID)?.remove();
				hideOverlay();
				overlay?.remove();
				overlay = null;
				removeBadge();
				restoreUpgradeNotice();
				style.remove();
				recordDiag({ event: "dispose" });
			};
		}

		function apply(ctx) {
			if (typeof document === "undefined") return;
			if (!FEATURES.dropToFill && !FEATURES.autoUpgrade) return;
			// 纯浏览器里既没有桌面标记、也没有路径桥：不要装（装了也只能提示不可用）
			if (!isDesktopPlatform() && pathBridge() === null) return;
			if (installed) return;
			installed = true;
			ctxRef = ctx;
			ctx.effect(() => {
				const cleanup = install();
				return () => {
					cleanup();
					installed = false;
					ctxRef = null;
				};
			}, `${PLUGIN_ID}: drop plugin package`);
		}

		exports.apply = apply;
		/**
		 * 依赖声明：cordis 只放行这里列出的服务。`remote` 与 `remote.pluginManager`
		 * 是两个独立的键（前者是通道，后者是命名空间），必须都写。
		 * 这两个服务由桌面壳的插件管理器提供——本组件本来就是围着它的安装对话框做的，
		 * 没有插件管理器时它也没有存在意义，所以整体声明依赖是合适的。
		 */
		exports.inject = ["remote", "remote.pluginManager"];
		return module.exports;
	}
});
