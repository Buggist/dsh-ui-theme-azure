/**
 * dsh-ui-theme-azure-file-link-menu —— Agent 发来的文件链接：右键 →「在资源管理器中打开」。
 *
 * 要解决的事：对话里 Agent 呈上的文件（正文里的文件链接、内联文件提及、交付文件卡片）只能左键点开在
 * DSH 里预览 / 或走按钮；想直接在资源管理器里定位到那个文件，没有右键入口。
 *
 * 做法（纯浏览器半，**不需要给 app.asar 再打补丁**）：
 *   DSH 的宿主本来就有一条「在本机打开 / 显示位置」的远程调用：
 *   `ctx.remote.session.openWorkspacePath({ path, action: "reveal" })`。
 *   交付文件卡片的「显示文件位置」、文档预览标题栏的同名动作都走它（`dsh-client-ui-open-in-app`）。
 *   它由 DSH 宿主的 `revealNativePath` 执行（Windows 上是 `explorer /select,<路径>`，macOS 是 `open -R`）。
 *   这里只负责：截住文件链接上的 contextmenu、弹一个小菜单、把解析出的**绝对路径**交给它。
 *
 * 认得的「文件链接」：
 *   1. 正文里的文件链接：`MarkdownFileLink` 渲染的 `<button class="…fileLink …fileMention" title="<路径>">`；
 *   2. 内联文件提及：Agent 把产出的文件名写在行内代码里时，DSH 渲染的
 *      `<code><button class="…fileMention" title="<路径>">……</button></code>`；
 *   3. 交付文件卡片：`[data-presented-file]`（路径在卡片里带绝对路径的 `title` 上，和 file-drag 同一个来源）；
 *   4. 已修改文件行：`[data-review-file]`；
 *   5. 普通 `<a href>`：`file:///…`、`/api/file?path=…`、`dsh-resource://file/session/<sid>/<路径>`、绝对路径；
 *   6. 兜底：长得像文件名、且 `title` 是绝对路径的按钮（与 file-drag 的标记规则一致）。
 *   `title` 里是相对路径时，用当前会话的 cwd（`ctx.sessions`）拼成绝对路径 —— 宿主只认绝对路径。
 *
 * 边界：
 *   · 输入区（contenteditable）里的 `@` 文件引用不接管，不打断编辑；
 *   · 路径解析不出来（或宿主不支持 reveal）就不弹菜单、不 preventDefault，放行原生右键；
 *   · 菜单真正挂上 DOM 之后才吃掉事件；任何异常都放行；
 *   · 关掉这一行 → 菜单、监听、样式全部撤掉。
 */
window.__ModuleLoader__.load({
	id: "dsh-ui-theme-azure-file-link-menu",
	factory: (require) => {
		// 整个模块包 try/catch：最坏情况是「右键没反应」，绝不能把 DSH 挡在启动之外。
		try {
			var module = { exports: {} };
			var exports = module.exports;
			Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

			const PLUGIN_ID = "dsh-ui-theme-azure-file-link-menu";
			/** 诊断里记的版本号（tools/release.mjs 会跟着发版一起改）。 */
			const VERSION = "3.13.0";
			const DIAG_KEY = "dsh:file-link-menu:diag";

			/** 自己的 DOM 标识（HMR 重载时清掉上一份残留）。 */
			const STYLE_ID = "dsh-azure-filelink-menu-style";
			const MENU_ID = "dsh-azure-filelink-menu";
			const INSTANCE_KEY = "__DSH_AZURE_FILE_LINK_MENU__";
			const INSTANCE_ID = `${PLUGIN_ID}:${Math.random().toString(36).slice(2)}`;

			const LABEL_REVEAL = "在资源管理器中打开";
			const LABEL_MENU = "文件操作";
			const LABEL_FAILED = "打开失败，请重试";
			const LABEL_DONE = "已打开";

			/** Windows 盘符路径、UNC 路径、POSIX 绝对路径。 */
			const ABSOLUTE = /^(?:[A-Za-z]:[\\/]|\\\\[^\\/]|\/)/;
			/** 只由「文件名」构成的文案（用来认"这看起来是个文件"）。 */
			const FILE_TEXT = /^[^\n\r]{1,100}\.[A-Za-z0-9]{1,8}$/;

			/** 由 apply(ctx) 注入的服务（inject 保证了它们在 apply 时已就绪）。 */
			let remoteSession = null;
			let sessions = null;

			let installed = false;
			/** 当前打开的菜单；null 表示没有。 */
			let openState = null;

			const CSS = `
#${MENU_ID} {
	position: fixed;
	z-index: 1100;
	box-sizing: border-box;
	min-width: 184px;
	max-width: 320px;
	padding: 4px;
	display: flex;
	flex-direction: column;
	border: 0;
	border-radius: var(--dsw-radius-lg, 10px);
	/* 浮在对话文字上的菜单用不透明表面：主题页面底色 + 主题菜单填充色 */
	--dsh-filemenu-fill: var(--dsw-menu-surface-fill, var(--dsw-specific-menu, rgba(127, 127, 127, 0.12)));
	background-color: var(--dsw-alias-bg-base, #ffffff);
	background-image: linear-gradient(var(--dsh-filemenu-fill), var(--dsh-filemenu-fill));
	box-shadow: var(--dsw-elevation-prominent, 0 8px 24px rgba(0, 0, 0, 0.18));
	color: var(--dsw-alias-label-primary, #111827);
	font-family: inherit;
	font-size: 13px;
	line-height: 20px;
	user-select: none;
	-webkit-user-select: none;
}
#${MENU_ID} .dsh-azure-filemenu__info {
	padding: 6px 8px 5px;
	max-width: 300px;
	color: var(--dsw-alias-label-tertiary, #6b7280);
	font-size: 11px;
	line-height: 16px;
	white-space: nowrap;
	overflow: hidden;
	text-overflow: ellipsis;
}
#${MENU_ID} .dsh-azure-filemenu__sep {
	height: 0.5px;
	margin: 3px 2px;
	background: var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.24));
}
#${MENU_ID} .dsh-azure-filemenu__item {
	display: flex;
	align-items: center;
	gap: 8px;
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
#${MENU_ID} .dsh-azure-filemenu__item svg {
	flex: none;
}
#${MENU_ID} .dsh-azure-filemenu__item:hover:not(:disabled),
#${MENU_ID} .dsh-azure-filemenu__item:focus-visible:not(:disabled) {
	background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.12));
	outline: none;
}
#${MENU_ID} .dsh-azure-filemenu__item:disabled {
	opacity: 0.4;
	cursor: default;
}`;

			const FOLDER_ICON =
				'<svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">'
				+ '<path d="M1.8 4.2c0-.66.54-1.2 1.2-1.2h3.04c.32 0 .63.13.86.36l1.1 1.1c.22.23.53.36.85.36H13c.66 0 1.2.54 1.2 1.2v6.78c0 .66-.54 1.2-1.2 1.2H3c-.66 0-1.2-.54-1.2-1.2V4.2Z" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round"/>'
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

			/* ───────────── 宿主能力（DSH 自带的 reveal） ───────────── */

			/** DSH 宿主是否提供「在资源管理器中显示」的远程调用。 */
			function revealAvailable() {
				return remoteSession !== null && remoteSession !== undefined
					&& typeof remoteSession.openWorkspacePath === "function";
			}

			/**
			 * 让宿主在资源管理器中显示这个文件。
			 * `openWorkspacePath` 的结果是 `{ ok: true }` 或 `{ ok: false, error }`；异常也收成失败。
			 * 入参必须是**绝对路径**：宿主侧只是 `path.resolve(path)`，相对路径会按宿主进程的 cwd 解析。
			 */
			async function revealPath(path) {
				if (!revealAvailable()) return { ok: false, error: "unavailable" };
				try {
					const result = await remoteSession.openWorkspacePath({ path, action: "reveal" });
					if (result !== null && result !== undefined && result.ok === true) return { ok: true };
					return { ok: false, error: (result && result.error) ?? null };
				} catch (error) {
					return { ok: false, error: { message: String((error && error.message) || error) } };
				}
			}

			/* ───────────── 路径解析 ───────────── */

			function safeDecode(value) {
				try {
					return decodeURIComponent(value);
				} catch (_error) {
					return value;
				}
			}

			/** 当前会话（或主视图会话）的 cwd，用来把相对路径拼成绝对路径。 */
			function cwdFor(sessionId) {
				if (sessions === null || sessions === undefined) return "";
				try {
					const snapshot = sessions.list?.getSnapshot?.();
					const byId = snapshot?.byId;
					if (byId === null || byId === undefined) return "";
					if (typeof sessionId === "string" && sessionId !== "" && byId[sessionId] !== undefined) {
						const cwd = byId[sessionId]?.cwd;
						if (typeof cwd === "string" && cwd !== "") return cwd;
					}
					for (const row of Object.values(byId)) {
						if (row === null || row === undefined) continue;
						const cwd = row.cwd;
						if (typeof cwd !== "string" || cwd === "") continue;
						if (row.retainedBy !== undefined && (row.retainedBy.mainView ?? 0) > 0) return cwd;
					}
				} catch (_error) {
					// 读不到会话就当作没有 cwd：相对路径解析不出来会放行
				}
				return "";
			}

			/**
			 * 把链接里写的路径变成宿主要求的绝对路径。
			 * 已经是绝对路径（带盘符 / UNC / 以 / 开头）原样返回；否则用会话 cwd 拼。
			 */
			function resolvePath(raw, sessionId) {
				let value = String(raw ?? "").trim();
				if (value === "") return null;
				const fileUrl = value.match(/^file:\/{2,3}(.+)$/i);
				if (fileUrl !== null) {
					value = safeDecode(fileUrl[1]).trim();
				} else if (/^[a-z][a-z\d+.-]*:/i.test(value) && !/^[a-z]:[\\/]/i.test(value)) {
					return null; // http(s): / mailto: 等，不是本地文件
				}
				if (value === "") return null;
				if (ABSOLUTE.test(value)) return value;
				if (/^[?#]/.test(value)) return null;
				const cwd = cwdFor(sessionId);
				if (cwd === "") return null;
				const sep = cwd.includes("\\") ? "\\" : "/";
				const base = cwd.replace(/[\\/]+$/, "");
				const rel = value.replace(/^\.([\\/])/, "").replace(/^[\\/]+/, "");
				if (rel === "") return base;
				return `${base}${sep}${rel.replace(/[\\/]+/g, sep)}`;
			}

			/**
			 * 解析 `dsh-resource://file/session/<sid>/<路径>`。
			 * 路径可能是工作区相对路径（用该会话的 cwd 补全），也可能是编码过的绝对路径。
			 */
			function fromDshResource(href) {
				const match = /^dsh-resource:\/\/file\/session\/([^/]+)\/(.*)$/i.exec(href);
				if (match === null) return null;
				const sessionId = safeDecode(match[1]);
				const rest = match[2].split("/").map(safeDecode).join("/");
				return { raw: rest, sessionId };
			}

			/** 交付卡片：路径在卡片里带绝对路径的 `title` 上（卡片预览按钮）。 */
			function pathOfCard(card) {
				for (const node of card.querySelectorAll("[title]")) {
					const title = node.getAttribute("title");
					if (typeof title !== "string") continue;
					const trimmed = title.trim();
					if (ABSOLUTE.test(trimmed)) return trimmed;
				}
				return null;
			}

			/** 普通链接 `<a href>`：按 href / 标题属性里可能出现的几种写法解析。 */
			function targetOfAnchor(anchor) {
				for (const name of ["data-path", "data-file"]) {
					const value = anchor.getAttribute(name);
					if (typeof value === "string") {
						const path = resolvePath(value, null);
						if (path !== null) return path;
					}
				}
				for (const name of ["title", "aria-label"]) {
					const value = anchor.getAttribute(name);
					if (typeof value !== "string") continue;
					const trimmed = value.trim();
					if (ABSOLUTE.test(trimmed)) return trimmed;
				}
				const raw = anchor.getAttribute("href");
				if (typeof raw !== "string") return null;
				const href = raw.trim();
				if (href === "" || href.startsWith("#") || href.startsWith("?")) return null;

				const api = href.match(/[?&]path=([^&#]*)/);
				if (api !== null) {
					const value = safeDecode(api[1]).trim();
					const path = resolvePath(value, null);
					if (path !== null) return path;
				}

				if (/^dsh-resource:/i.test(href)) {
					const resource = fromDshResource(href);
					if (resource === null) return null;
					return resolvePath(resource.raw, resource.sessionId);
				}

				const fileUrl = href.match(/^file:\/{2,3}(.+)$/i);
				if (fileUrl !== null) {
					const value = safeDecode(fileUrl[1]).trim();
					return ABSOLUTE.test(value) ? value : null;
				}

				const direct = safeDecode(href).replace(/[?#].*$/, "").trim();
				if (ABSOLUTE.test(direct)) return direct;
				return null;
			}

			/**
			 * 找出右键点到的「文件链接」及其绝对路径。
			 * 返回 `{ path, kind }`；认不出来就返回 null（放行原生右键）。
			 */
			function targetAt(target) {
				if (!(target instanceof Element)) return null;
				// 输入框 / 编辑区里的 @ 文件引用不动
				if (target.closest('[contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"], input, textarea') !== null) return null;

				// 1) 交付文件卡片
				const card = target.closest("[data-presented-file]");
				if (card !== null) {
					const path = pathOfCard(card);
					return path === null ? null : { path, kind: "presented" };
				}

				// 2) 已修改文件行里的 review 文件
				const review = target.closest("[data-review-file]");
				if (review !== null) {
					const path = resolvePath(review.getAttribute("data-review-file"), null) ?? pathOfCard(review);
					return path === null ? null : { path, kind: "review" };
				}

				// 3) 正文里的文件链接 / 内联文件提及（MarkdownFileLink 与 inline-code file mention）
				const fileControl = target.closest('button[class*="fileLink"], button[class*="fileMention"]');
				if (fileControl !== null) {
					if (fileControl.hasAttribute("data-ref-chip")) return null; // @ 引用，不是 Agent 发来的文件链接
					const path = resolvePath(fileControl.getAttribute("title"), null);
					return path === null ? null : { path, kind: "file-link" };
				}

				// 4) 普通链接
				const anchor = target.closest("a[href]");
				if (anchor !== null) {
					const path = targetOfAnchor(anchor);
					return path === null ? null : { path, kind: "anchor" };
				}

				// 5) 兜底：像文件名的按钮，且 title 是绝对路径（和 file-drag 的标记规则一致）
				const titled = target.closest('button[title], [role="button"][title]');
				if (titled !== null) {
					if (titled.hasAttribute("data-ref-chip")) return null;
					const text = (titled.textContent ?? "").trim().replace(/\s+/g, " ");
					const title = (titled.getAttribute("title") ?? "").trim();
					if (FILE_TEXT.test(text) && ABSOLUTE.test(title)) return { path: title, kind: "file-button" };
				}
				return null;
			}

			/* ───────────── 菜单 ───────────── */

			/** 建菜单 DOM（此时还不挂到页面）。 */
			function buildMenu(resolved) {
				const element = document.createElement("div");
				element.id = MENU_ID;
				element.className = "dsh-azure-filemenu";
				element.setAttribute("role", "menu");
				element.setAttribute("aria-label", LABEL_MENU);
				element.dataset.plugin = PLUGIN_ID;

				const info = document.createElement("div");
				info.className = "dsh-azure-filemenu__info";
				info.textContent = resolved.path;
				info.title = resolved.path;
				element.appendChild(info);

				const sep = document.createElement("div");
				sep.className = "dsh-azure-filemenu__sep";
				element.appendChild(sep);

				const button = document.createElement("button");
				button.type = "button";
				button.className = "dsh-azure-filemenu__item";
				button.setAttribute("role", "menuitem");
				button.dataset.action = "reveal";
				button.disabled = !revealAvailable();
				button.innerHTML = `${FOLDER_ICON}<span class="dsh-azure-filemenu__label">${LABEL_REVEAL}</span>`;
				element.appendChild(button);

				return { element, info, items: button.disabled ? [] : [button], target: resolved };
			}

			/** 贴边修正：菜单不许跑出视口。 */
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

			/** 打开菜单；返回是否真的挂上了 DOM。 */
			function openMenu(resolved, event) {
				const owner = window[INSTANCE_KEY];
				if (owner !== undefined && owner.instance !== INSTANCE_ID) {
					try {
						owner.close();
					} catch (_error) {
						// 另一个实例已经失效也无需处理
					}
				}
				closeMenu();
				const built = buildMenu(resolved);
				if (built.items.length === 0) return false; // 宿主不支持 reveal：不弹空气菜单
				window[INSTANCE_KEY] = { instance: INSTANCE_ID, close: closeMenu };
				document.body.appendChild(built.element);

				const keyboard = event.clientX === 0 && event.clientY === 0;
				if (keyboard) {
					const anchor = event.target instanceof Element ? event.target : null;
					const rect = anchor === null ? null : anchor.getBoundingClientRect();
					if (rect !== null) place(built.element, rect.left, rect.bottom + 4);
					else place(built.element, 8, 8);
				} else {
					place(built.element, event.clientX, event.clientY);
				}

				openState = built;
				built.element.addEventListener("click", onMenuClick);
				built.items[0]?.focus();
				recordDiag({ event: "menu-open", path: resolved.path, kind: resolved.kind });
				return true;
			}

			async function runAction(button, state) {
				if (state.running === true) return;
				state.running = true;
				const label = button.querySelector(".dsh-azure-filemenu__label") ?? button;
				const original = label.textContent;
				button.disabled = true;
				const outcome = await revealPath(state.target.path);
				state.running = false;
				if (outcome.ok) {
					recordDiag({ event: "reveal-ok", path: state.target.path });
					label.textContent = LABEL_DONE;
					window.setTimeout(() => {
						if (openState === state) closeMenu();
					}, 400);
					return;
				}
				recordDiag({
					event: "reveal-failed",
					path: state.target.path,
					error: (outcome.error && outcome.error.message) || outcome.error || "unknown"
				});
				console.error(`[${PLUGIN_ID}] 在资源管理器中打开失败：${state.target.path}`, outcome.error);
				if (label.isConnected) label.textContent = LABEL_FAILED;
				window.setTimeout(() => {
					if (!label.isConnected) return;
					label.textContent = original;
					button.disabled = false;
				}, 1600);
			}

			function onMenuClick(event) {
				if (openState === null) return;
				const target = event.target;
				if (!(target instanceof Element)) return;
				const button = target.closest("button[data-action]");
				if (button === null || button.disabled) return;
				void runAction(button, openState);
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

			function onContextMenu(event) {
				if (openState !== null && event.target instanceof Node && openState.element.contains(event.target)) return;
				closeMenu();
				const resolved = targetAt(event.target);
				if (resolved === null) return;
				let opened = false;
				try {
					opened = openMenu(resolved, event);
				} catch (error) {
					console.error(`[${PLUGIN_ID}] 无法打开文件菜单`, error);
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
					// 必须 stopImmediatePropagation：右侧栏 / 原图浏览层也监听 Escape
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
				style.dataset.pluginCss = `${PLUGIN_ID}/file-link-menu.css`;
				style.textContent = CSS;
				document.head.appendChild(style);

				window.addEventListener("contextmenu", onContextMenu, true);
				window.addEventListener("pointerdown", onPointerDown, true);
				window.addEventListener("keydown", onKeyDown, true);
				window.addEventListener("scroll", onViewportChange, true);
				window.addEventListener("resize", onViewportChange);
				window.addEventListener("blur", onViewportChange);
				recordDiag({ event: "install", reveal: revealAvailable() });

				return () => {
					window.removeEventListener("contextmenu", onContextMenu, true);
					window.removeEventListener("pointerdown", onPointerDown, true);
					window.removeEventListener("keydown", onKeyDown, true);
					window.removeEventListener("scroll", onViewportChange, true);
					window.removeEventListener("resize", onViewportChange);
					window.removeEventListener("blur", onViewportChange);
					closeMenu();
					style.remove();
					recordDiag({ event: "dispose" });
				};
			}

			function apply(ctx) {
				try {
					if (typeof document === "undefined") return;
					remoteSession = ctx.remote?.session ?? null;
					sessions = ctx.sessions ?? null;
					if (installed) return;
					installed = true;
					document.getElementById(MENU_ID)?.remove();
					document.getElementById(STYLE_ID)?.remove();
					ctx.effect(() => {
						const cleanup = install();
						return () => {
							cleanup();
							installed = false;
						};
					}, `${PLUGIN_ID}: reveal file links in file manager`);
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
			/** 依赖宿主远程调用与当前会话的 workspace 根。 */
			exports.inject = ["remote", "remote.session", "sessions"];
			/** 只给测试用：把路径解析逻辑露出来。 */
			exports.__test = { resolvePath, fromDshResource };

			/** 必须返回 module.exports（3.11.0 的致命 bug 就是漏了这一行）。 */
			return module.exports;
		} catch (error) {
			try {
				window.localStorage.setItem("dsh:file-link-menu:diag", JSON.stringify({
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
