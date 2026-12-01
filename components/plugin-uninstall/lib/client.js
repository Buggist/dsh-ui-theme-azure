/**
 * dsh-ui-theme-azure-plugin-uninstall —— 把「卸载」从插件详情页提到列表里（**非主题项 / 桌面增强**）。
 *
 * 要解决的事：卸载一个插件原本要点三次——点卡片进详情页、点「卸载」、在确认框里再点「卸载」。
 * 我们只省掉第一步：在「已安装」每张卡片的开关**左侧**补一枚和详情页**完全一样**的卸载按钮。
 *
 * 为什么是「完全一样」而不是「照着画一个」：
 * DSH 的客户端模块系统给每个插件包的 `require` 提供了一张静态表（web 前端里的 staticModules），
 * 里面本来就有 `react`、`react-dom/client` 和 `@deepseek-ai/dsh-client-ui-primitives`。
 * 所以这里直接 require 到真的 Button / Modal / IconTrashOutlineRegular，
 * 用详情页那套一模一样的 props 渲染出来 —— 外观、hover、焦点环、禁用态、深色主题全都自动跟随，
 * DSH 将来改按钮样式我们也跟着变，没有任何"抄来的"样式需要维护。
 * 确认框同理：详情页的确认本来就是 Modal({title, description, footer:[取消, 卸载]})，
 * 这里渲染同一个组件、同一套文案，只是执行卸载的是我们（调 remote.pluginManager.removeBundle）。
 *
 * 为什么在开关左侧（而不是开关右边）：
 *   · DSH 自己的详情页就是「卸载在左、开关在右」（detailActions 顺序是 [slot, 卸载, 开关]）；
 *   · 开关是一列必须贴右对齐的状态，塞东西到它右边会破坏"竖着扫一眼就知道谁开着"的扫描线；
 *   · 屏幕最右一列最容易命中、也最容易被误击，不该留给不可逆动作。
 * 卡片尾部槽 `.cardEnd` 本身就是 `inline-flex; gap:8px; z-index:1`，插在首位天然有间距，
 * 又刚好盖住标题按钮那个 `inset:0` 的 ::after 点击热区，不会点着点着跳进详情页。
 *
 * 三条边界：
 *   1) **只认真正装上的包**：宿主 `listBundles()` 里 `installed === true` 的才给按钮；
 *      `removable === false` 的（插件管理器自身等）渲染成禁用态，鼠标悬停给出原因；
 *   2) **不自己维护列表**：卸载成功只调宿主的 `removeBundle`，卡片消失交给宿主自己的
 *      `plugin-manager/changed` 广播去重读；万一广播没到，才补点一下页面自己的刷新按钮；
 *   3) **失败要说出来**：UI 组件库拿不到、卸载被拒、要重启才生效，都会弹提示条，
 *      并把诊断写进 localStorage（键 dsh:plugin-uninstall:diag），不静默吞掉。
 */
window.__ModuleLoader__.load({
	id: "dsh-ui-theme-azure-plugin-uninstall",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

		/** 插件标识，与 package.json 的 name 一致。 */
		const PLUGIN_ID = "dsh-ui-theme-azure-plugin-uninstall";

		/** 诊断里记的版本号（tools/release.mjs 会跟着发版一起改）。 */
		const VERSION = "3.10.2";

		/** 承载原生按钮的容器（每个卡片一个）。 */
		const SLOT_ATTR = "data-dsh-uninstall";
		const TOAST_ID = "dsh-plugin-uninstall-toast";
		const STYLE_ID = "dsh-plugin-uninstall-style";
		const DIAG_KEY = "dsh:plugin-uninstall:diag";

		/** 详情页那颗卸载按钮上的两个覆盖类（原文见 ui-plugin-manager 的 CSS 模块）。 */
		const DANGER_CLASS = "dsh-uninstall-danger";
		const CONFIRM_CLASS = "dsh-uninstall-confirm";

		/** 插件页根节点（整个面板）。 */
		const PANEL_SELECTOR = "[data-plugin-panel]";
		/** 一个 bundle 的卡片；包名就写在 data-plugin-package 上，不用去抠标题文字。 */
		const CARD_SELECTOR = "li[data-plugin-package]";
		/** 卡片尾部槽：开关待的地方（类名带构建哈希，用后缀匹配）。 */
		const END_SELECTOR = '[class*="cardEnd"]';
		/** 「已安装」分组；分组本身就等于"宿主认为它装着"。 */
		const GROUP_SELECTOR = 'section[data-plugin-group="bundles"]';
		/** 页面自带的刷新按钮：整个 header 里只有它带 aria-busy（与语言无关）。 */
		const REFRESH_SELECTOR = "header button[aria-busy]";

		/** 库存缓存的保鲜期；宿主广播变更时会立即作废。 */
		const INVENTORY_TTL_MS = 3000;
		/** 卸载成功后等宿主重读列表的时间，过了还在才补点刷新。 */
		const REFRESH_FALLBACK_MS = 900;

		const LABEL_UNINSTALL = "卸载";
		const HINT_LOCKED = "插件管理所需，不能卸载";
		const HINT_NO_UI = "这个 DSH 版本的组件接口不匹配，列表内卸载暂不可用，请在插件详情页卸载";
		const HINT_NO_REMOTE = "插件管理器不可用，暂时不能从这里卸载";

		const CSS = `
[${SLOT_ATTR}] {
	display: inline-flex;
	flex: none;
}
/* 与 ui-plugin-manager 详情页给卸载按钮加的 danger 覆盖逐字一致（双写类名压在 Button 自带的 .outline 边框色之上） */
.${DANGER_CLASS}.${DANGER_CLASS} {
	color: var(--dsw-alias-state-error-primary);
	border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 30%, transparent);
	--dsw-alias-interactive-bg-hover: color-mix(in srgb, var(--dsw-alias-state-error-primary) 8%, transparent);
}
/* 确认框里那颗主按钮：详情页的 dangerButton 覆盖 */
.${CONFIRM_CLASS}.${CONFIRM_CLASS} {
	--dsw-alias-button-primary-fill: var(--dsw-alias-state-error-primary);
	--dsw-alias-button-primary-hover: var(--dsw-alias-state-error-primary);
}
#${TOAST_ID} {
	position: fixed;
	left: 50%;
	bottom: 28px;
	transform: translateX(-50%);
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
	pointer-events: none;
}
#${TOAST_ID}[data-error] {
	color: var(--dsw-alias-state-error-primary, #c0392b);
}
`;

		let installed = false;
		let ctxRef = null;
		let remoteCtx = null;
		let observer = null;
		let rafHandle = 0;
		let toastTimer = 0;
		let toastShown = false;
		/** 宿主库存：Map<包名, { installed, removable }>；null 表示还没读到。 */
		let inventory = null;
		let inventoryAt = 0;
		let inventoryPending = false;
		/** 读失败过就先别反复重试，等宿主广播或下一轮再补。 */
		let inventoryFailed = false;
		/** 正在卸载的包（按钮在这期间置灰，和详情页的 busy 行为一致）。 */
		const busy = new Set();
		/** 容器 → { root, name } */
		const rowRoots = new Map();
		let dialogHost = null;
		let dialogRoot = null;
		/** 确认框当前对着谁；open 为 false 时整个对话框不渲染。 */
		const dialog = { open: false, name: "" };

		/* ───────────── 诊断 ───────────── */

		function recordDiag(extra) {
			try {
				window.localStorage.setItem(DIAG_KEY, JSON.stringify({
					at: Date.now(),
					version: VERSION,
					...loadError === "" ? {} : { loadError },
					...extra
				}));
			} catch (_error) {
				// localStorage 不可用就算了
			}
		}

		/* ───────────── 宿主 UI 组件库（真的 Button / Modal，不是仿的） ───────────── */

		/**
		 * 取 DSH 的 UI 组件库。这几个模块键是**平台静态表**里的种子词
		 * （staticModules），任何插件包都能 require 到；取不到就退化成"不提供按钮"，
		 * 绝不会出现一个点了没用、或者长得不像 DSH 的按钮。
		 */
		let ui = null;
		let uiFailed = false;
		/** 加载失败的原因。后面的每次诊断都会带上它，免得被后续事件覆盖掉。 */
		let loadError = "";

		function loadUi() {
			if (ui !== null) return ui;
			if (uiFailed) return null;
			try {
				const React = require("react");
				const client = require("react-dom/client");
				const primitives = require("@deepseek-ai/dsh-client-ui-primitives");
				const createRoot = client === null || client === undefined ? undefined : client.createRoot;
				if (React === null || React === undefined || typeof React.createElement !== "function") throw new Error("react 不可用");
				if (typeof createRoot !== "function") throw new Error("react-dom/client.createRoot 不可用");
				// 注意：Button 是 React.forwardRef 包出来的，typeof 是 "object" 而不是 "function"。
				// 3.8.0 在这里用 typeof 判函数，把好好的 Button 误判成"不可用"，整个功能退化成一条报错。
				if (primitives === null || primitives === undefined || primitives.Button === null || primitives.Button === undefined) throw new Error("primitives.Button 不可用");
				if (primitives.Modal === null || primitives.Modal === undefined) throw new Error("primitives.Modal 不可用");
				ui = { React, createRoot, Button: primitives.Button, Modal: primitives.Modal, IconTrash: primitives.IconTrashOutlineRegular };
			} catch (error) {
				uiFailed = true;
				loadError = String((error && error.message) || error);
				recordDiag({ event: "no-ui", message: loadError });
				return null;
			}
			return ui;
		}

		/* ───────────── 提示条 ───────────── */

		function showToast(text, options) {
			const isError = options !== undefined && options.error === true;
			let node = document.getElementById(TOAST_ID);
			if (node === null) {
				node = document.createElement("div");
				node.id = TOAST_ID;
				node.dataset.plugin = PLUGIN_ID;
				node.setAttribute("role", "status");
				document.body.appendChild(node);
			}
			if (isError) node.setAttribute("data-error", "");
			else node.removeAttribute("data-error");
			node.textContent = text;
			window.clearTimeout(toastTimer);
			toastTimer = window.setTimeout(() => node.remove(), 6000);
		}

		/* ───────────── 宿主的插件管理 Remote ───────────── */

		/**
		 * cordis 按 `inject` 声明放行服务：`ctx.remote` 没声明就是抛错或 undefined。
		 * 模块级 exports.inject（见文件末尾）声明了 `remote` 与 `remote.pluginManager`，
		 * 这里的 ctx.inject(...) 只是运行期兜底，与 plugin-drop 用的是同一套写法。
		 */
		function bindRemote() {
			if (typeof ctxRef?.inject !== "function") return;
			try {
				ctxRef.inject(["remote", "remote.pluginManager"], (ctx) => {
					remoteCtx = ctx;
					recordDiag({ event: "remote-ready" });
					// 宿主换掉库存（安装 / 卸载 / 启停）时立刻作废缓存，别拿旧数据判断「装没装」
					let off = null;
					try {
						if (typeof ctx.remote?.$on === "function") {
							off = ctx.remote.$on("plugin-manager/changed", () => {
								invalidateInventory();
								schedule();
							});
						}
					} catch (_error) {
						off = null;
					}
					schedule();
					return () => {
						if (typeof off === "function") off();
						remoteCtx = null;
					};
				});
			} catch (error) {
				recordDiag({ event: "inject-failed", message: String((error && error.message) || error) });
			}
		}

		function pluginManager() {
			try {
				const manager = (remoteCtx ?? ctxRef)?.remote?.pluginManager;
				if (manager === null || manager === undefined) return null;
				if (typeof manager.listBundles !== "function") return null;
				if (typeof manager.removeBundle !== "function") return null;
				return manager;
			} catch (_error) {
				return null;
			}
		}

		/* ───────────── 库存（哪些包是真装上的、哪些卸得掉） ───────────── */

		async function readInventory(force) {
			const now = Date.now();
			if (!force && inventory !== null && now - inventoryAt < INVENTORY_TTL_MS) return inventory;
			if (inventoryPending) return inventory;
			const manager = pluginManager();
			if (manager === null) {
				recordDiag({ event: "no-remote" });
				return inventory;
			}
			inventoryPending = true;
			try {
				const answer = await manager.listBundles();
				if (answer === null || answer.ok !== true || !Array.isArray(answer.value)) {
					inventoryFailed = true;
					recordDiag({ event: "inventory-failed", code: answer?.error?.code ?? "unknown" });
					return inventory;
				}
				const map = new Map();
				for (const bundle of answer.value) {
					if (bundle === null || typeof bundle !== "object") continue;
					if (typeof bundle.name !== "string") continue;
					map.set(bundle.name, {
						installed: bundle.installed === true,
						removable: bundle.removable === true
					});
				}
				inventory = map;
				inventoryAt = Date.now();
				inventoryFailed = false;
				return map;
			} catch (error) {
				inventoryFailed = true;
				recordDiag({ event: "inventory-error", message: String((error && error.message) || error) });
				return inventory;
			} finally {
				inventoryPending = false;
			}
		}

		function invalidateInventory() {
			inventory = null;
			inventoryAt = 0;
			inventoryFailed = false;
		}

		/* ───────────── 装饰卡片 ───────────── */

		function schedule() {
			if (rafHandle !== 0) return;
			rafHandle = window.requestAnimationFrame(() => {
				rafHandle = 0;
				decorate();
			});
		}

		/**
		 * 这张卡该不该有卸载按钮。
		 *
		 * 「已安装」分组本身就等于「宿主认为它装着」（页面里那句 filter 是 installed || !optional），
		 * 所以分组内的卡片一律给按钮，只是**能不能点**再按库存的 removable 决定——
		 * 这样库存慢半拍到达时按钮不会先出现再消失，只从可用变禁用。
		 * 分组之外（理论上没有）才要求库存明确说 installed === true。
		 */
		function shouldOffer(name, card) {
			if (card.closest(GROUP_SELECTOR) !== null) return true;
			const entry = inventory === null ? undefined : inventory.get(name);
			return entry !== undefined && entry.installed === true;
		}

		/** 这个包能不能卸：库存说 removable === false 时只渲染禁用态，把原因写进 title。 */
		function isRemovable(name) {
			const entry = inventory === null ? undefined : inventory.get(name);
			if (entry === undefined) return true;
			return entry.removable === true;
		}

		function renderRowButton(container, name) {
			const parts = loadUi();
			if (parts === null) return false;
			const { React, Button, IconTrash } = parts;
			const removable = isRemovable(name);
			const isBusy = busy.has(name);
			// 文档里任何一处变动都会把 decorate 叫一次；签名没变就别惊动 React
			const signature = `${name}|${removable}|${isBusy}`;
			let entry = rowRoots.get(container);
			if (entry !== undefined && entry.signature === signature) return true;
			if (entry === undefined) {
				entry = { root: parts.createRoot(container), name, signature };
				rowRoots.set(container, entry);
			}
			entry.name = name;
			entry.signature = signature;
			// 与 ui-plugin-manager 详情页 PackageDetail 里那颗按钮的 props 逐项对齐
			entry.root.render(React.createElement(Button, {
				variant: "outline",
				size: "sm",
				className: DANGER_CLASS,
				icon: IconTrash === null || IconTrash === undefined ? undefined : React.createElement(IconTrash, { size: 13 }),
				"aria-label": removable ? `卸载 ${name}` : `${HINT_LOCKED}：${name}`,
				title: removable ? `卸载 ${name}` : HINT_LOCKED,
				disabled: !removable || isBusy,
				onClick: (event) => {
					// 卡片整张被标题按钮的 ::after 热区覆盖着，别让这一下冒到外面去
					if (typeof event?.stopPropagation === "function") event.stopPropagation();
					if (isRemovable(name) && !busy.has(name)) openConfirm(name);
				}
			}, LABEL_UNINSTALL));
			return true;
		}

		function decorate() {
			if (!installed) return;
			const panel = document.querySelector(PANEL_SELECTOR);
			if (panel === null) return;
			const parts = loadUi();
			if (parts === null) {
				// UI 组件库拿不到：说一次就够，别每帧刷
				if (!toastShown) {
					toastShown = true;
					showToast(HINT_NO_UI, { error: true });
				}
				recordDiag({ event: "decorate-no-ui" });
				return;
			}
			// 库存没读到就先读一次，读回来再补装饰（读失败也不会反复重试）
			if (inventory === null && !inventoryPending && !inventoryFailed) {
				void readInventory(true).finally(schedule);
			}
			for (const card of panel.querySelectorAll(CARD_SELECTOR)) {
				const name = card.getAttribute("data-plugin-package");
				if (typeof name !== "string" || name === "") continue;
				const end = card.querySelector(END_SELECTOR);
				if (end === null) continue;
				let container = card.querySelector(`[${SLOT_ATTR}]`);
				if (container === null) {
					if (!shouldOffer(name, card)) continue;
					container = document.createElement("span");
					container.setAttribute(SLOT_ATTR, "");
					container.dataset.plugin = PLUGIN_ID;
					// 插在尾部槽的第一个位置 —— 开关左边
					end.insertBefore(container, end.firstElementChild);
				}
				renderRowButton(container, name);
			}
			// 已经被 React 摘掉（或整页切走）的容器：卸载掉它的根，别留内存
			for (const [container, entry] of [...rowRoots]) {
				if (container.isConnected) continue;
				try {
					entry.root.unmount();
				} catch (_error) {
					// 已经卸过了就算了
				}
				rowRoots.delete(container);
			}
		}

		function unmountRows() {
			for (const [container, entry] of rowRoots) {
				try {
					entry.root.unmount();
				} catch (_error) {
					// 同上
				}
				container.remove();
			}
			rowRoots.clear();
		}

		/* ───────────── 确认框（就是详情页那个 Modal） ───────────── */

		function renderDialog() {
			const parts = loadUi();
			if (parts === null) return;
			const { React, Modal, Button } = parts;
			if (dialogHost === null) {
				dialogHost = document.createElement("div");
				dialogHost.dataset.plugin = PLUGIN_ID;
				document.body.appendChild(dialogHost);
			}
			if (dialogRoot === null) dialogRoot = parts.createRoot(dialogHost);
			if (!dialog.open) {
				dialogRoot.render(null);
				return;
			}
			const name = dialog.name;
			dialogRoot.render(React.createElement(Modal, {
				open: true,
				onClose: closeConfirm,
				title: `卸载「${name}」？`,
				closeLabel: "关闭",
				description: "卸载后它提供的功能会消失。",
				footer: [
					React.createElement(Button, { key: "cancel", variant: "outline", onClick: closeConfirm }, "取消"),
					React.createElement(Button, { key: "confirm", variant: "primary", className: CONFIRM_CLASS, onClick: () => void confirmUninstall() }, LABEL_UNINSTALL)
				]
			}));
		}

		function openConfirm(name) {
			dialog.open = true;
			dialog.name = name;
			recordDiag({ event: "confirm-open", name });
			renderDialog();
		}

		function closeConfirm() {
			if (!dialog.open) return;
			dialog.open = false;
			renderDialog();
		}

		async function confirmUninstall() {
			const name = dialog.name;
			closeConfirm();
			await uninstall(name);
		}

		/* ───────────── 卸载 ───────────── */

		async function uninstall(name) {
			const manager = pluginManager();
			if (manager === null) {
				recordDiag({ event: "uninstall-no-remote", name });
				showToast(HINT_NO_REMOTE, { error: true });
				return;
			}
			busy.add(name);
			schedule();
			recordDiag({ event: "uninstalling", name });
			let answer = null;
			try {
				answer = await manager.removeBundle(name);
			} catch (error) {
				answer = { ok: false, error: { code: String((error && error.message) || error) } };
			}
			busy.delete(name);
			schedule();
			if (answer === null || answer.ok !== true) {
				const code = answer?.error?.code ?? "unknown";
				recordDiag({ event: "uninstall-failed", name, code });
				showToast(`卸载「${name}」失败（${code}）`, { error: true });
				return;
			}
			const application = typeof answer.value?.application === "string" ? answer.value.application : "";
			recordDiag({ event: "uninstalled", name, application });
			invalidateInventory();
			if (application === "restart-required") {
				showToast(`已卸载「${name}」，重启 DSH 后彻底移除`);
			} else if (application === "cancelled") {
				showToast(`已取消卸载「${name}」`, { error: true });
			} else {
				showToast(`已卸载「${name}」`);
			}
			// 卡片消失交给宿主的 plugin-manager/changed 广播；没到就替用户点一下它自己的刷新
			if (application !== "restart-required") window.setTimeout(() => ensureGone(name), REFRESH_FALLBACK_MS);
		}

		/**
		 * 兜底：卸载成功了、卡片却还在，说明宿主的列表没重读。
		 * 不自己摘 DOM（那是 React 的树，硬摘会在下次渲染时炸），而是点它自己的刷新按钮。
		 */
		function ensureGone(name) {
			const card = document.querySelector(`li[data-plugin-package="${name}"]`);
			if (card === null) return;
			const refresh = document.querySelector(REFRESH_SELECTOR);
			recordDiag({ event: "refresh-fallback", name, found: refresh !== null });
			if (!(refresh instanceof HTMLElement) || refresh.disabled === true) return;
			refresh.click();
		}

		/* ───────────── 生命周期 ───────────── */

		function onMutations() {
			schedule();
		}

		function install() {
			const style = document.createElement("style");
			style.id = STYLE_ID;
			style.dataset.plugin = PLUGIN_ID;
			style.dataset.pluginCss = `${PLUGIN_ID}/plugin-uninstall.css`;
			style.textContent = CSS;
			document.head.appendChild(style);

			loadUi();
			bindRemote();

			observer = new MutationObserver(onMutations);
			observer.observe(document.documentElement, { childList: true, subtree: true });

			decorate();
			recordDiag({ event: "install", ui: ui !== null });

			return () => {
				if (observer !== null) {
					observer.disconnect();
					observer = null;
				}
				if (rafHandle !== 0) {
					window.cancelAnimationFrame(rafHandle);
					rafHandle = 0;
				}
				closeConfirm();
				unmountRows();
				if (dialogRoot !== null) {
					try {
						dialogRoot.unmount();
					} catch (_error) {
						// 已经卸过了就算了
					}
					dialogRoot = null;
				}
				dialogHost?.remove();
				dialogHost = null;
				window.clearTimeout(toastTimer);
				document.getElementById(TOAST_ID)?.remove();
				style.remove();
				busy.clear();
				invalidateInventory();
				recordDiag({ event: "dispose" });
			};
		}

		function apply(ctx) {
			if (typeof document === "undefined") return;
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
			}, `${PLUGIN_ID}: uninstall from the installed list`);
		}

		exports.apply = apply;
		/**
		 * 依赖声明：cordis 只放行这里列出的服务，`remote` 与 `remote.pluginManager`
		 * 是两个独立的键，必须都写（3.4.0 就是漏了这里才静默失效）。
		 */
		exports.inject = ["remote", "remote.pluginManager"];
		return module.exports;
	}
});
