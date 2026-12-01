/**
 * dsh-ui-theme-azure-session-delete —— 在会话行里直接删除会话（**桌面增强**）。
 *
 * 要解决的事：DSH 只有「归档」，归档既不释放磁盘、也要在「全部对话（显示已归档）」里继续躺着。
 * 这个组件在会话行的动作区补一枚红色垃圾桶，点它弹 DSH 自己的确认框，确认后**真的删掉**
 * `<DSH_HOME>/sessions/<项目>/<会话 id>/` 那个目录。
 *
 * 为什么删除要过桌面壳的补丁，而不是像别的组件那样纯前端：
 *   渲染进程没有文件系统权限，DSH 也没有 session 级的删除接口（`workspace/*` 里只有
 *   archiveSession / unarchiveSession；`workspace/delete` 删的是「工作区」不是会话）。
 *   真正的 rm 只能由主进程做，所以本组件依赖 `tools/patch-desktop.mjs` 打进去的
 *   `window.__DSH_SESSION_DELETE__`（主进程 handler 带三重校验：id 形状、目录名就是 id、
 *   目录里必须有 `session.v*.jsonl`；那段的单元测试在 `test/session-delete-patch.mjs`）。
 *
 * 为什么先归档再删：
 *   列表里的行来自「启动时扫到的会话头」，删掉文件之后那一行照样在，点它还会报错，
 *   要等 DSH 重启才消失。归档是即时生效的，所以顺序是「先归档让它立刻消失 → 再删文件」。
 *   归档同时会停掉它正在跑的工作（`stopActivity`），避免我们删一个还在写的日志。
 *
 * 三条边界：
 *   1) **替换而不是新增**：归档按钮被这一枚取代（归档本身还在 ··· 菜单里，Ctrl+Shift+A 也还在），
 *      行里不会多出一个图标位；
 *   2) **没有补丁就不给按**：拿不到 `__DSH_SESSION_DELETE__` 时按钮照常显示，但确认框里写清楚
 *      「需要先打桌面壳补丁」，确认按钮禁用——不做一个点了没反应的按钮；
 *   3) **失败要说出来**：归档失败、删除失败（会话还开着、文件被占用）、通道缺失，都会弹提示条
 *      并把诊断写进 localStorage 的 `dsh:session-delete:diag`。
 */
window.__ModuleLoader__.load({
	id: "dsh-ui-theme-azure-session-delete",
	factory: (require) => {
		// 整个模块包在 try/catch 里：只要还返回一个带 apply 的对象，最坏情况就是「没有垃圾桶」，
		// 绝不会再像 3.11.0 那样把 DSH 挡在启动之外。
		try {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

		/** 插件标识，与 package.json 的 name 一致。 */
		const PLUGIN_ID = "dsh-ui-theme-azure-session-delete";

		/** 诊断里记的版本号（tools/release.mjs 会跟着发版一起改）。 */
		const VERSION = "3.11.6";

		const STYLE_ID = "dsh-session-delete-style";
		const BTN_ATTR = "data-dsh-session-delete";
		const TOAST_ID = "dsh-session-delete-toast";
		const DIALOG_ID = "dsh-session-delete-dialog";
		const DIAG_KEY = "dsh:session-delete:diag";

		/** 会话行：ui-workspace 把 id 写在 data-row-key="session:<id>" 上。 */
		const ROW_SELECTOR = '[data-row-key^="session:"]';
		/** DSH 自己那颗归档按钮的 aria-label；四种写法（归档/取消 × 中英）。 */
		const ARCHIVE_LABELS = ["归档会话", "取消归档", "Archive session", "Unarchive session"];

		const HINT_NO_BRIDGE = "桌面壳还没打删除补丁：完全退出 DSH，运行 node tools\\patch-desktop.mjs apply，再打开";
		const HINT_STOPPED = "已删除（归档 + 日志目录）";
		const HINT_ARCHIVED_ONLY = "已归档，但日志目录没删掉";

		const CSS = `
[${BTN_ATTR}] {
	display: inline-flex;
	flex: none;
	align-items: center;
	justify-content: center;
	width: 24px;
	height: 24px;
	padding: 0;
	border: 0;
	border-radius: 6px;
	background: transparent;
	color: #d64541;
	cursor: pointer;
}
[${BTN_ATTR}]:hover { background: rgba(214, 69, 65, 0.12); }
[${BTN_ATTR}]:focus-visible { outline: 2px solid #d64541; outline-offset: 1px; }
[${BTN_ATTR}][disabled] { color: #b0b6c1; cursor: not-allowed; background: transparent; }
html[data-theme="dark"] [${BTN_ATTR}], [data-theme="dark"] [${BTN_ATTR}] { color: #ff7b74; }
#${TOAST_ID} {
	position: fixed;
	left: 50%;
	bottom: 28px;
	transform: translateX(-50%);
	z-index: 9999;
	max-width: min(560px, 82vw);
	padding: 10px 14px;
	border-radius: 10px;
	font-size: 13px;
	line-height: 1.5;
	color: #f5f7fb;
	background: rgba(32, 38, 51, 0.94);
	box-shadow: 0 8px 28px rgba(15, 22, 36, 0.28);
}
#${TOAST_ID}[data-error] { background: rgba(150, 40, 38, 0.95); }
/* 确认框里的「删除」按钮：实心红，和「取消」拉开层级。
   选 #c62828（红 700）而不是图标用的 #d64541：白字对比度约 5.3:1，#d64541 只有 3.6:1，实心填充后字发虚。
   深色主题下这个红也够亮，两套主题共用一个色。 */
.dsh-session-delete-danger {
	color: #fff !important;
	background: #c62828 !important;
	border-color: #c62828 !important;
}
.dsh-session-delete-danger:hover:not([disabled]) { background: #b71c1c !important; border-color: #b71c1c !important; }
.dsh-session-delete-danger[disabled] { opacity: 0.55; }
.dsh-session-delete-danger:focus-visible { outline: 2px solid rgba(198, 40, 40, 0.55); outline-offset: 2px; }
`;

		/* ───────────── 诊断 ───────────── */

		let loadError = "";

		function recordDiag(extra) {
			try {
				window.localStorage.setItem(DIAG_KEY, JSON.stringify({
					at: Date.now(),
					version: VERSION,
					hasBridge: bridgeAvailable(),
					...(loadError === "" ? {} : { loadError }),
					...extra
				}));
			} catch (_error) {
				// localStorage 不可用就算了
			}
		}

		/** 桌面壳补丁是否在位。 */
		function bridgeAvailable() {
			const bridge = window.__DSH_SESSION_DELETE__;
			return bridge !== null && bridge !== undefined && typeof bridge.remove === "function";
		}

		/* ───────────── 宿主 UI 组件库 ───────────── */

		let ui = null;
		let uiFailed = false;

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
				// Button 是 forwardRef 出来的，typeof 是 "object"：只能判空，不能判函数（3.8.0 的坑）。
				if (primitives === null || primitives === undefined || primitives.Modal === null || primitives.Modal === undefined) {
					throw new Error("primitives.Modal 不可用");
				}
				ui = {
					React,
					createRoot,
					Modal: primitives.Modal,
					Button: primitives.Button,
					IconTrash: primitives.IconTrashOutlineRegular
				};
			} catch (error) {
				uiFailed = true;
				loadError = String((error && error.message) || error);
				recordDiag({ event: "no-ui" });
				return null;
			}
			return ui;
		}

		/* ───────────── 提示条 ───────────── */

		let toastTimer = 0;

		function showToast(text, options) {
			const isError = options !== undefined && options.error === true;
			let node = document.getElementById(TOAST_ID);
			if (node === null) {
				node = document.createElement("div");
				node.id = TOAST_ID;
				node.setAttribute("role", "status");
				document.body.appendChild(node);
			}
			if (isError) node.setAttribute("data-error", "");
			else node.removeAttribute("data-error");
			node.textContent = text;
			window.clearTimeout(toastTimer);
			toastTimer = window.setTimeout(() => node.remove(), 7000);
		}

		/* ───────────── 宿主服务 ───────────── */

		let ctxRef = null;
		let workspaceCtx = null;

		/**
		 * `workspaces` 是 workspace-controller 客户端半注册的服务（`super(ctx, 'workspaces')`）。
		 * 拿不到就退化成「不归档、只删文件」，并在诊断里记一笔。
		 */
		function bindWorkspaces() {
			if (typeof ctxRef?.inject !== "function") return;
			try {
				ctxRef.inject(["workspaces"], (ctx) => {
					workspaceCtx = ctx;
					recordDiag({ event: "workspaces-ready" });
				});
			} catch (error) {
				recordDiag({ event: "workspaces-failed", message: String((error && error.message) || error) });
			}
		}

		/** 归档一个会话（让它立刻从列表消失，并停掉正在跑的工作）。 */
		async function archiveSession(sessionId) {
			const service = workspaceCtx?.workspaces;
			if (service === null || service === undefined || typeof service.archiveSession !== "function") {
				recordDiag({ event: "archive-unavailable" });
				return false;
			}
			await service.archiveSession(sessionId, { stopActivity: true });
			return true;
		}

		/* ───────────── 确认框 ───────────── */

		/**
		 * 给确认框挂键盘：**Enter = 删除，Esc = 取消**。
		 *
		 * 为什么不用「自动聚焦删除按钮」：Modal 自己的默认动作是聚焦第一个按钮（取消），
		 * 靠聚焦改默认键位很容易被 DSH 的 Modal 实现变化推翻；这里直接在**捕获阶段**拦 keydown，
		 * 和 Modal 内部怎么排版无关。
		 *
		 * 三条约束：
		 *   - 只认**单独的** Enter：带修饰键（Ctrl/Cmd/Alt/Shift）的一律放过，避免抢宿主快捷键；
		 *   - 焦点在输入框/多行文本里时不抢（现在确认框里没有输入控件，将来加了也不会误删）；
		 *   - `event.repeat` 为真（按住不放）不重复触发。
		 *
		 * 抽成独立函数是为了能在 node 里直接测（`test/session-delete-keys.mjs`），不需要 React。
		 */
		function makeKeyHandler(handlers) {
			return (event) => {
				const key = event.key;
				if (key === "Escape") {
					event.preventDefault();
					handlers.cancel();
					return;
				}
				if (key !== "Enter" || event.repeat === true) return;
				if (event.ctrlKey === true || event.metaKey === true || event.altKey === true || event.shiftKey === true) return;
				const tag = event.target === null || event.target === undefined ? "" : String(event.target.tagName ?? "").toUpperCase();
				if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
				// 现在按不了（正在删 / 没桥 / 按钮禁用）就让回车落回 Modal 的默认动作（取消），
				// 别把回车吞成「什么都不发生」。
				if (typeof handlers.canConfirm === "function" && handlers.canConfirm() === false) return;
				event.preventDefault();
				event.stopPropagation();
				handlers.confirm();
			};
		}

		/** 把键位挂到任意 event target 上（window），返回摘除函数。 */
		function wireKeys(target, handlers) {
			const onKeyDown = makeKeyHandler(handlers);
			target.addEventListener("keydown", onKeyDown, true);
			return () => target.removeEventListener("keydown", onKeyDown, true);
		}

		let dialogRoot = null;
		let dialogHost = null;
		let closeDialog = null;

		/**
		 * 打开「删除会话」确认框。用 DSH 自己的 Modal，跟归档确认框长得一模一样。
		 * @param row - 会话行元素（确认成功后直接从 DOM 里摘掉，等下次渲染自己消失）。
		 * @param sessionId - 要删的会话。
		 * @param title - 行标题，写进确认框。
		 */
		function openDialog(row, sessionId, title) {
			const parts = loadUi();
			if (parts === null) {
				showToast("DSH 的组件接口不可用，暂时不能删除会话", { error: true });
				return;
			}
			closeDialog?.();
			if (dialogRoot === null) {
				dialogHost = document.createElement("div");
				dialogHost.id = DIALOG_ID;
				document.body.appendChild(dialogHost);
				dialogRoot = parts.createRoot(dialogHost);
			}

			const { React, Modal, Button, IconTrash } = parts;
			const hasBridge = bridgeAvailable();

			const destroy = () => {
				closeDialog = null;
				dialogRoot?.render(null);
			};

			const Form = () => {
				const [busy, setBusy] = React.useState(false);
				const [error, setError] = React.useState(null);
				/**
				 * 「这一轮删除已经开始」的同步闸门。
				 *
				 * 为什么不用 busy：`setBusy(true)` 要等下一次渲染才生效，而同一个回车可能被
				 * 两条路径同时接住（window 捕获监听 + Modal 的 onKeyDownCapture），
				 * 也可以被「按住回车反复触发」重复触发。用 ref 才是同帧内可靠的去重。
				 */
				const started = React.useRef(false);
				const close = () => {
					if (busy) return;
					destroy();
				};
				const confirm = () => {
					if (started.current) return;
					started.current = true;
					setBusy(true);
					setError(null);
					(async () => {
						let archived = false;
						try {
							archived = await archiveSession(sessionId);
						} catch (reason) {
							started.current = false;
							setBusy(false);
							setError(`归档失败：${String((reason && reason.message) || reason)}`);
							recordDiag({ event: "archive-rejected", sessionId, message: String((reason && reason.message) || reason) });
							return;
						}
						try {
							const result = await window.__DSH_SESSION_DELETE__.remove(sessionId);
							if (result !== null && result !== undefined && result.ok > 0) {
								row.remove();
								destroy();
								showToast(HINT_STOPPED);
								recordDiag({ event: "deleted", sessionId, removed: result.ok, archived });
								return;
							}
							started.current = false;
							setBusy(false);
							const why = result?.err !== undefined && result.err !== "" ? String(result.err) : "没找到这个会话的日志目录";
							setError(why);
							showToast(archived ? `${HINT_ARCHIVED_ONLY}：${why}` : why, { error: true });
							recordDiag({ event: "delete-failed", sessionId, why, archived });
						} catch (reason) {
							started.current = false;
							setBusy(false);
							const why = String((reason && reason.message) || reason);
							setError(why);
							recordDiag({ event: "delete-rejected", sessionId, why, archived });
						}
					})();
				};

				const keyHandlers = {
					confirm,
					cancel: close,
					canConfirm: () => busy !== true && hasBridge === true
				};
				/**
				 * 键位有**两条**独立通路，任意一条活着就够：
				 *   1. Modal 自己的 `onKeyDownCapture`（DSH 支持的钩子，事件路径一定经过它）；
				 *   2. window 捕获监听（3.11.3 用的那条）。
				 * 3.11.3 实测回车仍然落到「取消」，说明其中一条没生效；与其猜是哪条，不如两条都挂，
				 * 再加 `started` 闸门保证「删一次」。Enter/Escape 还会记一条诊断（`event: "key"`），
				 * 下次有问题能直接看出事件到底有没有到。
				 */
				const traceKey = (event) => {
					if (event.key === "Enter" || event.key === "Escape") {
						recordDiag({ event: "key", key: event.key, seenBy: "modal" });
					}
					return makeKeyHandler(keyHandlers)(event);
				};
				React.useEffect(() => {
					const onKeyDown = makeKeyHandler(keyHandlers);
					const traced = (event) => {
						if (event.key === "Enter" || event.key === "Escape") {
							recordDiag({ event: "key", key: event.key, seenBy: "window" });
						}
						return onKeyDown(event);
					};
					window.addEventListener("keydown", traced, true);
					return () => window.removeEventListener("keydown", traced, true);
				}, [busy]);
				return React.createElement(
					Modal,
					{
						open: true,
						onClose: close,
						onKeyDownCapture: traceKey,
						title: "删除会话？",
						description: `「${title}」的会话日志会从磁盘上删除，不可恢复。正在运行的工作会先被停止（会话会先归档，所以列表里这一行立刻消失）。`,
						footer: React.createElement(
							React.Fragment,
							null,
							React.createElement(Button, { variant: "outline", disabled: busy, onClick: close }, "取消"),
							React.createElement(
								Button,
								{
									variant: "outline",
									className: "dsh-session-delete-danger",
									disabled: busy || !hasBridge,
									onClick: confirm,
									// DSH 的 Modal 会把焦点给 `[data-modal-autofocus]`（没有才退到第一个可聚焦元素）。
									// 把焦点放在「删除」上，回车就是原生激活这颗按钮 —— 不依赖任何键盘监听。
									"data-modal-autofocus": "true"
								},
								busy ? "正在删除…" : "删除"
							)
						)
					},
					React.createElement(
						"div",
						{ className: "dsh-session-delete-body" },
						React.createElement(
							"p",
							{ className: "dsh-session-delete-path" },
							React.createElement("code", null, `<DSH_HOME>\\sessions\\<项目>\\${sessionId}`)
						),
						hasBridge ? null : React.createElement("p", { className: "dsh-session-delete-warn" }, HINT_NO_BRIDGE),
						error === null ? null : React.createElement("p", { className: "dsh-session-delete-error", role: "alert" }, error)
					)
				);
			};

			dialogRoot.render(React.createElement(Form));
			closeDialog = destroy;
		}

		/* ───────────── 行内按钮 ───────────── */

		/** 造一枚垃圾桶按钮（纯 DOM，不用 React，免得每行挂一个 root）。 */
		function makeButton(row, sessionId, title) {
			const svgNs = "http://www.w3.org/2000/svg";
			const button = document.createElement("button");
			button.type = "button";
			button.setAttribute(BTN_ATTR, sessionId);
			button.setAttribute("aria-label", "删除会话");
			button.title = "删除会话";
			if (!bridgeAvailable()) button.disabled = true;
			const svg = document.createElementNS(svgNs, "svg");
			svg.setAttribute("width", "14");
			svg.setAttribute("height", "14");
			svg.setAttribute("viewBox", "0 0 16 16");
			svg.setAttribute("fill", "none");
			svg.setAttribute("aria-hidden", "true");
			const trash = document.createElementNS(svgNs, "path");
			trash.setAttribute("d", "M5.5 2h5M2.5 4.5h11M4.5 4.5l.6 8.2a1.3 1.3 0 0 0 1.3 1.2h3.2a1.3 1.3 0 0 0 1.3-1.2l.6-8.2M6.5 7v4M9.5 7v4");
			trash.setAttribute("stroke", "currentColor");
			trash.setAttribute("stroke-width", "1.3");
			trash.setAttribute("stroke-linecap", "round");
			trash.setAttribute("stroke-linejoin", "round");
			svg.appendChild(trash);
			button.appendChild(svg);
			button.addEventListener("click", (event) => {
				event.preventDefault();
				event.stopPropagation();
				openDialog(row, sessionId, title);
			});
			mine.add(button);
			return button;
		}

		/**
		 * 本模块自己造的按钮（WeakSet，随 DOM 元素回收）。
		 *
		 * 为什么需要它：**热更新时旧实例的按钮会留在 DOM 里**，而按钮的闭包绑的是**旧代码**。
		 * 3.11.3 装上去以后按钮变红（新实例的 CSS 生效了），可点开确认框走的还是 3.11.2 的
		 * `openDialog`——里面没有键位接管，于是回车照旧等于取消。这就是「样式更新了、行为没更新」的成因。
		 * 所以扫描时一旦发现行里的按钮**不是自己造的**，就拆掉它、把归档恢复显示，再按当前代码重装一遍。
		 */
		const mine = new WeakSet();

		/** 把旧实例留下的按钮拆掉（顺带恢复被它藏起来的归档按钮）。 */
		function replaceStale(row, existing) {
			const container = existing.parentElement;
			if (container !== null) {
				for (const candidate of container.querySelectorAll("button")) {
					if (candidate === existing) continue;
					if (!ARCHIVE_LABELS.includes(candidate.getAttribute("aria-label") ?? "")) continue;
					if (candidate.style.display === "none") candidate.style.display = "";
				}
			}
			existing.remove();
			recordDiag({ event: "replaced-stale" });
		}

		/**
		 * 把某一行的归档按钮换成垃圾桶。
		 *
		 * **不靠类名找容器**：3.11.1 失败的原因就在这里 —— 前端 CSS 里根本没有 `rowActions` 这个类
		 * （实测只有 `_iconButton_6nhg2_511` 这类名字），所以 `[class*="_rowActions"]` 匹配不到，
		 * 整个函数在第一道判断就返回了：既没插按钮、也没藏归档，表现就是「删除没生效」。
		 * 现在的做法是**拿归档按钮本身当锚点**：找到了就顶替它，找不到（例如某些行不提供归档）就不动这一行。
		 */
		function decorate(row) {
			// 没有桌面壳补丁就**什么都不做**：不插按钮、也不藏归档。
			// 否则等于把「归档」这颗能用的按钮换成一颗灰的，净损失一个功能。
			if (!bridgeAvailable()) return;
			const key = row.getAttribute("data-row-key");
			if (key === null || !key.startsWith("session:")) return;
			const sessionId = key.slice("session:".length);
			if (sessionId === "") return;
			const existing = row.querySelector(`[${BTN_ATTR}]`);
			if (existing !== null) {
				// 自己装的：这一行已经处理过，跳过。
				if (mine.has(existing)) return;
				// 旧实例（热更新前）装的：拆掉重装，否则用户点到的是旧闭包。
				replaceStale(row, existing);
			}

			const archiveButton = Array.from(row.querySelectorAll("button"))
				.find((candidate) => ARCHIVE_LABELS.includes(candidate.getAttribute("aria-label") ?? ""));
			// 这一行没有归档按钮（例如当前打开的会话行、或 DSH 将来改了行为）：保持原样，别乱塞图标。
			if (archiveButton === null || archiveButton === undefined) return;
			const container = archiveButton.parentElement;
			if (container === null) return;

			// 标题：把整行文本压成一行截断（DSH 没把标题写进 data 属性）
			const title = (row.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 48) || sessionId;
			const button = makeButton(row, sessionId, title);

			archiveButton.style.display = "none";
			container.insertBefore(button, archiveButton);
			decorated += 1;
		}

		function scan() {
			for (const row of document.querySelectorAll(ROW_SELECTOR)) decorate(row);
			// 诊断：把「看到几行、装饰了几行」记下来，下次有问题一眼能看出是哪一步没走通
			if (decorated !== lastDecorated) {
				lastDecorated = decorated;
				recordDiag({ event: "scan", rows: document.querySelectorAll(ROW_SELECTOR).length, decorated });
			}
		}

		/* ───────────── 装配 ───────────── */

		let observer = null;
		let scanTimer = 0;
		/** 已装饰的行数（只增不减），用于诊断「看到几行 / 装了几行」。 */
		let decorated = 0;
		let lastDecorated = -1;

		function scheduleScan() {
			window.clearTimeout(scanTimer);
			scanTimer = window.setTimeout(scan, 120);
		}

		/**
		 * 装配入口。整段包在 try/catch 里：这是**启动期**代码，抛出去会让整行失败，
		 * 严重时（比如再犯 3.11.0 那个「没返回 exports」的错）会把 DSH 直接挡在启动之外。
		 * 装饰失败最多是没有垃圾桶，绝不能连累应用打开。
		 */
		function apply(ctx) {
			try {
				ctxRef = ctx;
				loadUi();
				bindWorkspaces();

				if (document.getElementById(STYLE_ID) === null) {
					const style = document.createElement("style");
					style.id = STYLE_ID;
					style.textContent = CSS;
					document.head.appendChild(style);
				}

				scan();
				observer = new MutationObserver(scheduleScan);
				observer.observe(document.body, { childList: true, subtree: true });
				recordDiag({ event: "applied" });
			} catch (error) {
				loadError = String((error && error.message) || error);
				recordDiag({ event: "apply-failed" });
			}
		}

		exports.apply = apply;
		exports.inject = ["workspaces"];
		/**
		 * 只给测试用的钩子（`test/session-delete-keys.mjs`）。键盘拦截是纯函数，
		 * 单独测比在假 React 里渲染整个 Modal 可靠得多。
		 */
		exports.__test = { wireKeys };
		/**
		 * **必须返回 module.exports**（3.11.0 的致命 bug 就是漏了这一行）。
		 *
		 * `window.__ModuleLoader__.load({ id, factory })` 把 factory 的**返回值**当模块；
		 * 返回 undefined 时 cordis 会在 `plugin(undefined)` 处抛
		 * `invalid plugin, expect function or object with an "apply" method, received undefined`，
		 * 而那是**启动期致命错误**——整个 DSH 打不开。`node --check` 看不出这种错。
		 * `test/client-modules.mjs` 现在专门守这条：九个组件的 factory 都必须返回带 apply 的对象。
		 */
		return module.exports;
		} catch (error) {
			// 兜底：模块自身出错也不许把应用带崩，只把自己降级成空插件。
			try {
				window.localStorage.setItem("dsh:session-delete:diag", JSON.stringify({
					at: Date.now(),
					event: "module-load-failed",
					message: String((error && error.message) || error)
				}));
			} catch (_ignored) {
				// localStorage 不可用就算了
			}
			return { apply: function () {}, inject: [], __loadError: String((error && error.message) || error) };
		}
	},
});
