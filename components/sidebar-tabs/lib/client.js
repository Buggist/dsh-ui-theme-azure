/**
 * dsh-ui-theme-azure-sidebar-tabs —— 右侧栏标签条：一键「关闭其它标签页」+ 空白处右键菜单。
 *
 * 要解决的事：右侧栏的文件 / 页面标签越积越多，想只留当前这一个时只能逐个去点 ✕。
 *
 * 做法（只碰 DOM，不依赖 React 内部结构、也不碰哈希类名）：
 *   1. 锚点全部用 DSH 的 dockkit 露出来的 `data-dockkit-*` 属性：
 *      `[data-dockkit-strip]`（标签条）→ `[data-dockkit-strip-tabs]`（标签容器）→
 *      `[data-dockkit-tab]`（每个标签）→ `[data-dockkit-tab-close]`（标签自己的 ✕）；
 *      「新标签页」是 `[data-dockkit-add-tab]`，占位是 `[data-dockkit-strip-fill]`。
 *   2. 在标签容器之后、右侧「＋ / 分屏 / 全屏 / 收起」按钮之前插一枚自己的小按钮
 *      （1px 分隔线 + 14px 的 ✕，和标签上的 ✕ 同一套视觉）；**只在 ≥2 个标签时出现**，
 *      静止半透明、鼠标移进标签条才完全显形。
 *   3. 关闭走 DSH **自己的**关闭路径：点每个标签自己的 `[data-dockkit-tab-close]`。
 *      不直接改布局，所以撤销 / 持久化 / 关标签时的清理（预览、终端等）都照常发生。
 *      React 每关一个都会重渲染，所以一步一步来：关一个 → 等 DOM 稳定 → 再看下一个。
 *   4. 标签条空白处（不是标签、不是按钮）右键 → 菜单：「关闭其它标签页 / 关闭全部标签页」。
 *      全部关闭埋在这里（两步更安全），且不做二次确认。
 *
 * 边界：
 *   · 按标签条的 `data-dockkit-strip` 逐个处理（分屏时每个面板各自一条）；
 *   · 找不到标签条、或者没有可点的关闭按钮 → 什么都不做；
 *   · 右键事件如果没真正弹出菜单（例如两个动作都不可用），就不 preventDefault，放行原生行为；
 *   · 关掉这一行 → 按钮、菜单、监听、样式全部撤掉。
 */
window.__ModuleLoader__.load({
	id: "dsh-ui-theme-azure-sidebar-tabs",
	factory: (require) => {
		// 整个模块包 try/catch：最坏情况是功能没生效，绝不能挡住 DSH 启动（3.11.0 的教训）。
		try {
			var module = { exports: {} };
			var exports = module.exports;
			Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

			const PLUGIN_ID = "dsh-ui-theme-azure-sidebar-tabs";
			/** 诊断里记的版本号（tools/release.mjs 会跟着发版一起改）。 */
			const VERSION = "3.13.0";
			const DIAG_KEY = "dsh:sidebar-tabs:diag";

			/** 自己的 DOM 标识（HMR 重载时清掉上一份残留）。 */
			const STYLE_ID = "dsh-azure-sidebar-tabs-style";
			const MENU_ID = "dsh-azure-sidebar-tabs-menu";
			const TOOL_ATTR = "data-dsh-azure-sidebar-tabs";
			const INSTANCE_KEY = "__DSH_AZURE_SIDEBAR_TABS__";
			const INSTANCE_ID = `${PLUGIN_ID}:${Math.random().toString(36).slice(2)}`;

			/** DSH dockkit 的稳定锚点（2026-12 的 0.2.0-rc.2 核对过）。 */
			const STRIP = "[data-dockkit-strip]";
			const TABS_BOX = "[data-dockkit-strip-tabs]";
			const TAB = "[data-dockkit-tab]";
			const TAB_CLOSE = "[data-dockkit-tab-close]";
			const ADD_TAB = "[data-dockkit-add-tab]";
			const FILL = "[data-dockkit-strip-fill]";

			const LABEL_OTHERS = "关闭其它标签页";
			const LABEL_ALL = "关闭全部标签页";
			const LABEL_MENU = "标签页操作";

			/** 每关一个等一小会儿，让 React 把 DOM 更新完再找下一个。 */
			const STEP_MS = 40;
			/** 兜底上限，避免某天 DSH 改行为时陷入死循环。 */
			const MAX_STEPS = 64;
			/** 连续两次标签数没减少就认为关不动了，停手。 */
			const MAX_STALLS = 2;

			let installed = false;
			let observer = null;
			let openState = null;
			/** 正在关的标签条（避免连点两下同时跑两套关闭循环）。 */
			const busy = new WeakSet();

			const CSS = `
.dsh-azure-tabtools {
	display: flex;
	flex: none;
	align-items: center;
	gap: 4px;
	height: 28px;
	margin-left: 2px;
	-webkit-app-region: no-drag;
}
.dsh-azure-tabtools[hidden] {
	display: none;
}
.dsh-azure-tabtools__sep {
	flex: none;
	width: 1px;
	height: 14px;
	border-radius: 1px;
	background: var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.24));
	pointer-events: none;
}
.dsh-azure-tabtools__btn {
	display: flex;
	flex: none;
	align-items: center;
	justify-content: center;
	width: 20px;
	height: 20px;
	padding: 0;
	border: 0;
	border-radius: var(--dsw-radius-sm, 6px);
	background: transparent;
	color: var(--dsw-alias-label-tertiary, #6b7280);
	line-height: 1;
	cursor: pointer;
	opacity: 0.45;
	transition: opacity 0.12s ease, background-color 0.12s ease, color 0.12s ease;
}
[data-dockkit-strip]:hover .dsh-azure-tabtools__btn,
.dsh-azure-tabtools__btn:hover,
.dsh-azure-tabtools__btn:focus-visible {
	opacity: 1;
}
.dsh-azure-tabtools__btn:hover {
	background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.12));
	color: var(--dsw-alias-label-primary, #111827);
}
.dsh-azure-tabtools__btn:focus-visible {
	outline: none;
	box-shadow: 0 0 0 2px var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary, #3b82f6));
}
#${MENU_ID} {
	position: fixed;
	z-index: 1100;
	box-sizing: border-box;
	min-width: 160px;
	max-width: 320px;
	padding: 4px;
	display: flex;
	flex-direction: column;
	border: 0;
	border-radius: var(--dsw-radius-lg, 10px);
	--dsh-tabsmenu-fill: var(--dsw-menu-surface-fill, var(--dsw-specific-menu, rgba(127, 127, 127, 0.12)));
	background-color: var(--dsw-alias-bg-base, #ffffff);
	background-image: linear-gradient(var(--dsh-tabsmenu-fill), var(--dsh-tabsmenu-fill));
	box-shadow: var(--dsw-elevation-prominent, 0 8px 24px rgba(0, 0, 0, 0.18));
	color: var(--dsw-alias-label-primary, #111827);
	font-family: inherit;
	font-size: 13px;
	line-height: 20px;
	user-select: none;
	-webkit-user-select: none;
}
#${MENU_ID} .dsh-azure-tabsmenu__item {
	display: flex;
	align-items: center;
	width: 100%;
	min-height: 32px;
	padding: 6px 8px;
	border: 0;
	border-radius: var(--dsw-radius-md, 8px);
	background: transparent;
	color: inherit;
	font: inherit;
	text-align: left;
	cursor: pointer;
}
#${MENU_ID} .dsh-azure-tabsmenu__item:hover:not(:disabled),
#${MENU_ID} .dsh-azure-tabsmenu__item:focus-visible:not(:disabled) {
	background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.12));
	outline: none;
}
#${MENU_ID} .dsh-azure-tabsmenu__item:disabled {
	opacity: 0.4;
	cursor: default;
}`;

			const CLOSE_ICON =
				'<svg width="14" height="14" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">'
				+ '<path d="M3.5 3.5L12.5 12.5" stroke="currentColor" stroke-width="1"/>'
				+ '<path d="M12.5 3.5L3.5 12.5" stroke="currentColor" stroke-width="1"/>'
				+ "</svg>";

			function recordDiag(extra) {
				try {
					window.localStorage.setItem(DIAG_KEY, JSON.stringify({
						at: Date.now(),
						version: VERSION,
						...extra
					}));
				} catch (_error) {
					// localStorage 不可用就算了
				}
			}

			function sleep(ms) {
				return new Promise((resolve) => window.setTimeout(resolve, ms));
			}

			/* ───────────── 标签条里的元素 ───────────── */

			/** 只看直接子元素（`:scope` 在某些测试环境 / 老引擎里不可用）。 */
			function directChild(parent, selector) {
				for (const child of Array.from(parent.children)) {
					if (child instanceof Element && child.matches(selector)) return child;
				}
				return null;
			}

			function tabsIn(strip) {
				return Array.from(strip.querySelectorAll(TAB));
			}

			function tabIdOf(tab) {
				return tab.getAttribute("data-dockkit-tab");
			}

			function activeTabId(strip) {
				for (const tab of tabsIn(strip)) {
					if (tab.getAttribute("aria-selected") === "true") return tabIdOf(tab);
				}
				return null;
			}

			function closeButtonOf(tab) {
				return tab.querySelector(TAB_CLOSE);
			}

			function hasClosable(tabs) {
				return tabs.some((tab) => closeButtonOf(tab) !== null);
			}

			function hasOtherClosable(strip) {
				const active = activeTabId(strip);
				if (active === null) return false;
				return tabsIn(strip).some((tab) => tabIdOf(tab) !== active && closeButtonOf(tab) !== null);
			}

			/* ───────────── 标签条右端的小按钮 ───────────── */

			function onToolClick(event) {
				const button = event.currentTarget;
				if (!(button instanceof Element)) return;
				const strip = button.closest(STRIP);
				if (strip === null) return;
				event.preventDefault();
				event.stopPropagation();
				closeOthers(strip);
			}

			function createTool() {
				const tool = document.createElement("div");
				tool.className = "dsh-azure-tabtools";
				tool.setAttribute(TOOL_ATTR, "");

				const sep = document.createElement("span");
				sep.className = "dsh-azure-tabtools__sep";
				sep.setAttribute("aria-hidden", "true");

				const button = document.createElement("button");
				button.type = "button";
				button.className = "dsh-azure-tabtools__btn";
				button.setAttribute("data-dsh-azure-sidebar-tabs-close", "");
				button.setAttribute("aria-label", LABEL_OTHERS);
				button.setAttribute("title", LABEL_OTHERS);
				button.innerHTML = CLOSE_ICON;
				button.addEventListener("click", onToolClick);

				tool.appendChild(sep);
				tool.appendChild(button);
				return tool;
			}

			/**
			 * 让每个标签条都有自己的按钮：≥2 个标签就插好并显示；否则拆掉。
			 * React 重渲染可能把外来节点冲掉，MutationObserver 会再调用这里补回来。
			 */
			function decorateStrip(strip) {
				const count = tabsIn(strip).length;
				let tool = directChild(strip, `[${TOOL_ATTR}]`);
				if (count < 2) {
					if (tool !== null) tool.remove();
					return;
				}
				if (tool !== null) return;
				tool = createTool();
				const box = directChild(strip, TABS_BOX);
				if (box !== null) {
					// 紧跟在标签容器之后、右侧那排按钮之前
					strip.insertBefore(tool, box.nextSibling);
					return;
				}
				const anchor = directChild(strip, ADD_TAB) ?? directChild(strip, FILL);
				if (anchor !== null) strip.insertBefore(tool, anchor);
				else strip.appendChild(tool);
			}

			function sync() {
				for (const strip of document.querySelectorAll(STRIP)) decorateStrip(strip);
				// 清理已经不挂在任何标签条上的按钮（面板被移除时）
				for (const tool of document.querySelectorAll(`[${TOOL_ATTR}]`)) {
					if (tool.closest(STRIP) === null) tool.remove();
				}
			}

			/* ───────────── 关闭动作（走 DSH 自己的关闭按钮） ───────────── */

			/**
			 * 一步一步点掉其它标签的 ✕。
			 * 每点一次 React 会重渲染，所以每一步都重新查询、重新数；标签数连续两次不降就停手。
			 */
			async function closeOthers(strip) {
				if (busy.has(strip)) return;
				busy.add(strip);
				try {
					const keepId = activeTabId(strip);
					if (keepId === null) return;
					let stalls = 0;
					for (let step = 0; step < MAX_STEPS; step += 1) {
						if (!strip.isConnected) break;
						const tabs = tabsIn(strip);
						const keep = tabs.find((tab) => tabIdOf(tab) === keepId);
						if (keep === undefined) break; // 当前标签已经不在了，停手
						const other = tabs.find((tab) => tab !== keep && closeButtonOf(tab) !== null);
						if (other === undefined) break; // 剩下都关不掉（例如唯一的「开始」页）
						const before = tabs.length;
						const button = closeButtonOf(other);
						if (button === null) break;
						button.click();
						recordDiag({ event: "close-others-step", before, keep: keepId });
						await sleep(STEP_MS);
						const after = tabsIn(strip).length;
						if (after >= before) {
							stalls += 1;
							if (stalls >= MAX_STALLS) break;
						} else {
							stalls = 0;
						}
					}
					recordDiag({ event: "close-others", keep: keepId, remaining: strip.isConnected ? tabsIn(strip).length : -1 });
				} finally {
					busy.delete(strip);
				}
			}

			/** 一个一个点掉标签条里所有能关的标签。 */
			async function closeAll(strip) {
				if (busy.has(strip)) return;
				busy.add(strip);
				try {
					let stalls = 0;
					for (let step = 0; step < MAX_STEPS; step += 1) {
						if (!strip.isConnected) break;
						const tabs = tabsIn(strip);
						const target = tabs.find((tab) => closeButtonOf(tab) !== null);
						if (target === undefined) break; // 没有可关的了（例如唯一的「开始」页关不掉）
						const before = tabs.length;
						const button = closeButtonOf(target);
						if (button === null) break;
						button.click();
						recordDiag({ event: "close-all-step", before });
						await sleep(STEP_MS);
						const after = tabsIn(strip).length;
						if (after >= before) {
							stalls += 1;
							if (stalls >= MAX_STALLS) break;
						} else {
							stalls = 0;
						}
					}
					recordDiag({ event: "close-all", remaining: strip.isConnected ? tabsIn(strip).length : -1 });
				} finally {
					busy.delete(strip);
				}
			}

			/* ───────────── 空白处右键菜单 ───────────── */

			function buildMenu(strip) {
				const element = document.createElement("div");
				element.id = MENU_ID;
				element.className = "dsh-azure-tabsmenu";
				element.setAttribute("role", "menu");
				element.setAttribute("aria-label", LABEL_MENU);
				element.dataset.plugin = PLUGIN_ID;

				const tabs = tabsIn(strip);
				const specs = [
					{ action: "others", label: LABEL_OTHERS, disabled: !hasOtherClosable(strip) },
					{ action: "all", label: LABEL_ALL, disabled: !hasClosable(tabs) }
				];

				const items = [];
				for (const spec of specs) {
					const button = document.createElement("button");
					button.type = "button";
					button.className = "dsh-azure-tabsmenu__item";
					button.setAttribute("role", "menuitem");
					button.dataset.action = spec.action;
					button.disabled = spec.disabled;
					button.textContent = spec.label;
					element.appendChild(button);
					if (!spec.disabled) items.push(button);
				}

				return { element, items, strip };
			}

			function place(element, x, y) {
				const margin = 8;
				element.style.left = `${Math.round(x)}px`;
				element.style.top = `${Math.round(y)}px`;
				element.style.visibility = "hidden";
				const rect = element.getBoundingClientRect();
				let left = x;
				let top = y;
				if (left + rect.width + margin > window.innerWidth) left = window.innerWidth - rect.width - margin;
				if (top + rect.height + margin > window.innerHeight) top = window.innerHeight - rect.height - margin;
				element.style.left = `${Math.round(Math.max(margin, left))}px`;
				element.style.top = `${Math.round(Math.max(margin, top))}px`;
				element.style.visibility = "";
			}

			function closeMenu() {
				if (openState === null) return;
				const state = openState;
				openState = null;
				state.element.remove();
				if (window[INSTANCE_KEY]?.instance === INSTANCE_ID) delete window[INSTANCE_KEY];
			}

			function openMenu(strip, event) {
				const owner = window[INSTANCE_KEY];
				if (owner !== undefined && owner.instance !== INSTANCE_ID) {
					try {
						owner.close();
					} catch (_error) {
						// 另一个实例已经失效也无需处理
					}
				}
				closeMenu();
				const built = buildMenu(strip);
				if (built.items.length === 0) return false; // 两个动作都做不了，不弹空气菜单
				window[INSTANCE_KEY] = { instance: INSTANCE_ID, close: closeMenu };
				document.body.appendChild(built.element);
				const keyboard = event.clientX === 0 && event.clientY === 0;
				if (keyboard) {
					const rect = strip.getBoundingClientRect();
					place(built.element, rect.left + 8, rect.bottom + 2);
				} else {
					place(built.element, event.clientX, event.clientY);
				}
				openState = built;
				built.element.addEventListener("click", onMenuClick);
				built.items[0]?.focus();
				recordDiag({ event: "menu-open", tabs: tabsIn(strip).length, enabled: built.items.length });
				return true;
			}

			function onMenuClick(event) {
				if (openState === null) return;
				const target = event.target;
				if (!(target instanceof Element)) return;
				const button = target.closest("button[data-action]");
				if (button === null || button.disabled) return;
				const state = openState;
				const action = button.dataset.action;
				closeMenu();
				if (action === "others") closeOthers(state.strip);
				else if (action === "all") closeAll(state.strip);
			}

			function moveFocus(delta) {
				if (openState === null) return;
				const items = openState.items;
				if (items.length === 0) return;
				const current = items.indexOf(document.activeElement);
				const next = current === -1 ? 0 : (current + delta + items.length) % items.length;
				items[next]?.focus();
			}

			/* ───────────── 全局监听 ───────────── */

			/** 标签条上空白处 = 在 strip 里，但不在标签 / 按钮 / 内容里。 */
			function isBlankStripArea(target) {
				if (!(target instanceof Element)) return null;
				const strip = target.closest(STRIP);
				if (strip === null) return null;
				if (target.closest(`${TAB}, button, a, input, textarea, select, [contenteditable="true"]`) !== null) return null;
				if (target.closest("[data-dockkit-strip-chrome]") !== null) return null;
				return strip;
			}

			function onContextMenu(event) {
				closeMenu();
				const strip = isBlankStripArea(event.target);
				if (strip === null) return;
				if (tabsIn(strip).length === 0) return;
				let opened = false;
				try {
					opened = openMenu(strip, event);
				} catch (error) {
					console.error(`[${PLUGIN_ID}] 无法打开标签页菜单`, error);
					opened = false;
				}
				// 关键：只有菜单真的挂上了才吃掉原生右键；异常时放行。
				if (opened) {
					event.preventDefault();
					event.stopPropagation();
				}
			}

			function onPointerDown(event) {
				if (openState === null) return;
				const target = event.target;
				if (target instanceof Node && openState.element.contains(target)) return;
				closeMenu();
			}

			function onKeyDown(event) {
				if (openState === null) return;
				if (event.key === "Escape") {
					event.preventDefault();
					// 必须 stopImmediatePropagation：右侧栏 / 文档预览层也监听 Escape
					event.stopImmediatePropagation();
					closeMenu();
					return;
				}
				if (event.key === "Tab") {
					event.preventDefault();
					event.stopImmediatePropagation();
					moveFocus(event.shiftKey ? -1 : 1);
					return;
				}
				if (event.key === "ArrowDown" || event.key === "ArrowUp") {
					event.preventDefault();
					event.stopImmediatePropagation();
					moveFocus(event.key === "ArrowDown" ? 1 : -1);
				}
			}

			function onViewportChange() {
				closeMenu();
			}

			/* ───────────── 生命周期 ───────────── */

			function install() {
				const style = document.createElement("style");
				style.id = STYLE_ID;
				style.dataset.plugin = PLUGIN_ID;
				style.dataset.pluginCss = `${PLUGIN_ID}/sidebar-tabs.css`;
				style.textContent = CSS;
				document.head.appendChild(style);

				window.addEventListener("contextmenu", onContextMenu, true);
				window.addEventListener("pointerdown", onPointerDown, true);
				window.addEventListener("keydown", onKeyDown, true);
				window.addEventListener("scroll", onViewportChange, true);
				window.addEventListener("resize", onViewportChange);
				window.addEventListener("blur", onViewportChange);

				observer = new MutationObserver(sync);
				observer.observe(document.body, { childList: true, subtree: true });
				sync();
				recordDiag({ event: "install" });

				return () => {
					window.removeEventListener("contextmenu", onContextMenu, true);
					window.removeEventListener("pointerdown", onPointerDown, true);
					window.removeEventListener("keydown", onKeyDown, true);
					window.removeEventListener("scroll", onViewportChange, true);
					window.removeEventListener("resize", onViewportChange);
					window.removeEventListener("blur", onViewportChange);
					if (observer !== null) {
						observer.disconnect();
						observer = null;
					}
					closeMenu();
					document.querySelectorAll(`[${TOOL_ATTR}]`).forEach((tool) => tool.remove());
					style.remove();
					recordDiag({ event: "dispose" });
				};
			}

			function apply(ctx) {
				try {
					if (typeof document === "undefined") return;
					if (installed) return;
					installed = true;
					document.getElementById(STYLE_ID)?.remove();
					document.getElementById(MENU_ID)?.remove();
					ctx.effect(() => {
						const cleanup = install();
						return () => {
							cleanup();
							installed = false;
						};
					}, `${PLUGIN_ID}: close other sidebar tabs`);
				} catch (error) {
					try {
						window.localStorage.setItem(DIAG_KEY, JSON.stringify({
							at: Date.now(),
							event: "apply-failed",
							version: VERSION,
							message: String((error && error.message) || error)
						}));
					} catch (_ignored) {
						// 忽略
					}
				}
			}

			exports.apply = apply;
			exports.inject = [];

			/** 必须返回 module.exports（3.11.0 的致命 bug 就是漏了这一行）。 */
			return module.exports;
		} catch (error) {
			try {
				window.localStorage.setItem("dsh:sidebar-tabs:diag", JSON.stringify({
					at: Date.now(),
					event: "module-load-failed",
					message: String((error && error.message) || error)
				}));
			} catch (_ignored) {
				// 忽略
			}
			return { apply: function () {}, inject: [], __loadError: String((error && error.message) || error) };
		}
	},
});
