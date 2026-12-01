/**
 * dsh-ui-theme-azure-file-drag —— 把对话里交付的文件直接拖出 DSH（**非主题项 / 桌面增强**）。
 *
 * 要解决的事：AI 呈上的文件（deliverables 卡片）以前只能点开、在 DSH 里预览，
 * 想拿到资源管理器里、或者拿 Firefox 打开，只能先找到它在磁盘上的位置。
 *
 * 为什么需要桌面壳补丁：网页（渲染进程）不可能发起一次「带真实文件的 OS 拖拽」——
 * 浏览器安全模型不允许。Electron 里唯一的入口是主进程的
 * `webContents.startDrag({ file, icon })`，而 DSH 的 preload 没暴露这条通道。
 * 所以 tools/patch-desktop.mjs 会往 app.asar 里补两处：main.js 侧接一条
 * `dsh-ext:start-drag` IPC，preload 侧 expose `window.__DSH_DRAG_OUT__.file(path)`。
 * 本组件只负责：把交付卡片变成可拖的，并在 dragstart 时把卡片的绝对路径交给那座桥。
 *
 * 拖出去之后是**原生文件拖拽**：落在资源管理器 = 同名静默复制（不弹框、不改名），
 * 落在 Firefox / 编辑器 / 播放器 = 由那个程序打开，和从资源管理器里拖一个文件完全一样。
 *
 * 两种"呈上文件"的形式都支持（3.9.0 起）：
 *   · 交付卡片 `[data-presented-file]` / `[data-review-file]`，路径取自卡片里的 `title`；
 *   · 正文里的文件链接 `<a href>`，路径按 href 的几种写法解析（title / `api/file?path=` /
 *     `file:///` / 直接写绝对路径）。解析不出来就什么都不做，浏览器照旧拖那个链接。
 *
 * 边界：
 *   · 只认带绝对路径的交付卡片（`[data-presented-file]` / `[data-review-file]`，路径取自卡片上的
 *     `title`）；取不到就不接管，绝不让一次拖拽变成「什么都没发生又吞掉了原行为」；
 *   · 桥不在（没打补丁、或 DSH 升级把补丁覆盖了）→ 弹一条说明并放行原始拖拽行为；
 *   · 关掉本组件行 → 卡片恢复原样（属性和监听一起撤掉）。
 */
window.__ModuleLoader__.load({
	id: "dsh-ui-theme-azure-file-drag",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

		/** 插件标识，与 package.json 的 name 一致。 */
		const PLUGIN_ID = "dsh-ui-theme-azure-file-drag";

		/** 桌面壳补丁暴露的桥。 */
		const BRIDGE_KEY = "__DSH_DRAG_OUT__";

		/** 交付卡片：AI 呈上的文件、以及「已修改文件」行里的文件卡。 */
		const CARD_SELECTOR = "[data-presented-file], [data-review-file]";

		/**
		 * AI 呈上文件的另一种形式：直接写在正文里的文件路径（渲染成链接）。
		 * 这类元素没有卡片的 data-* 钩子，路径只在 href 上——所以按 href 的几种写法解析（3.9.0）。
		 */
		const LINK_SELECTOR = "a[href]";

		const MARK = "dshFileDrag";
		const TOAST_ID = "dsh-file-drag-toast";
		const DIAG_KEY = "dsh:file-drag:diag";
		/** 探针：记录"长得像文件、但我们没认出来"的元素长相。 */
		const PROBE_KEY = "dsh:file-drag:probe";

		/** Windows 盘符路径、UNC 路径、POSIX 绝对路径。 */
		const ABSOLUTE = /^(?:[A-Za-z]:[\\/]|\\\\[^\\/]|\/)/;

		const HINT_NO_BRIDGE = "拖出需要桌面补丁：运行 node tools/patch-desktop.mjs apply 后重启 DSH";
		const HINT_NO_PATH = "没读到这个文件的绝对路径，暂时拖不出来";

		let installed = false;
		let observer = null;
		let toastTimer = 0;

		/* ───────────── 取路径 ───────────── */

		/**
		 * 交付卡片把完整路径写在预览按钮的 title 上（`resolveWorkspacePath(cwd, file.path)`），
		 * 这是 DOM 里最稳的一处来源：不依赖 React 内部结构，也不怕重渲染。
		 */
		function pathOfCard(card) {
			for (const node of card.querySelectorAll("[title]")) {
				const title = node.getAttribute("title");
				if (typeof title !== "string") continue;
				const trimmed = title.trim();
				if (ABSOLUTE.test(trimmed)) return trimmed;
			}
			const own = card.getAttribute("title");
			if (typeof own === "string" && ABSOLUTE.test(own.trim())) return own.trim();
			return null;
		}

		function bridge() {
			try {
				const api = window[BRIDGE_KEY];
				return api !== null && api !== undefined && typeof api.file === "function" ? api : null;
			} catch (_error) {
				return null;
			}
		}

		/* ───────────── 取路径（正文里的文件链接） ───────────── */

		function safeDecode(value) {
			try {
				return decodeURIComponent(value);
			} catch (_error) {
				return value;
			}
		}

		/**
		 * 正文里的文件路径（渲染成 <a>）没有卡片的 data-* 钩子，路径只在 href 上。
		 * 按可能出现的几种写法依次尝试，全部失败就返回 null（放行浏览器自己的链接拖拽）：
		 *   · title / aria-label / data-path 里直接写着绝对路径（卡片就是这么干的）；
		 *   · `/api/file?path=<编码过的绝对路径>`（图片和文档预览走这条）；
		 *   · `file:///C:/…`；
		 *   · href 本身就是绝对路径（`C:/…`、`C:\…`、`\\server\share`、`/home/…`）。
		 * `dsh-resource://file/session/<sid>/<相对路径>` 只有相对路径，没有 workspace 根就落不了盘，返回 null。
		 */
		function pathOfLink(anchor) {
			for (const name of ["title", "aria-label", "data-path", "data-file"]) {
				const value = anchor.getAttribute(name);
				if (typeof value !== "string") continue;
				const trimmed = value.trim();
				if (ABSOLUTE.test(trimmed)) return trimmed;
			}
			const raw = anchor.getAttribute("href");
			if (typeof raw !== "string") return null;
			const href = raw.trim();
			if (href === "" || href.startsWith("#")) return null;

			const api = href.match(/[?&]path=([^&#]*)/);
			if (api !== null) {
				const value = safeDecode(api[1]).trim();
				if (ABSOLUTE.test(value)) return value;
			}

			const fileUrl = href.match(/^file:\/{2,3}(.+)$/i);
			if (fileUrl !== null) {
				const value = safeDecode(fileUrl[1]).trim();
				if (ABSOLUTE.test(value)) return value;
			}

			if (/^dsh-resource:/i.test(href)) return null;

			const direct = safeDecode(href).replace(/[?#].*$/, "").trim();
			if (ABSOLUTE.test(direct)) return direct;
			return null;
		}

		/**
		 * 记下"这条链接我们没能解析出路径"——只记前三条不同的 href。
		 * 万一下个版本 DSH 换了链接写法，这个键里就有现成的证据，不用再猜。
		 */
		const seenHrefs = new Set();

		function noteUnresolvedLink(anchor) {
			const href = anchor.getAttribute("href") ?? "";
			if (href === "" || seenHrefs.size >= 3 || seenHrefs.has(href)) return;
			seenHrefs.add(href);
			const text = (anchor.textContent ?? "").trim().slice(0, 60);
			recordDiag({ event: "link-unresolved", href: href.slice(0, 180), text });
		}

		/* ───────────── 诊断 ───────────── */

		function recordDiag(extra) {
			try {
				window.localStorage.setItem(DIAG_KEY, JSON.stringify({ at: Date.now(), version: "3.11.4", ...extra }));
			} catch (_error) {
				// localStorage 不可用就算了
			}
		}

		/* ───────────── 提示条 ───────────── */

		function showToast(text) {
			let node = document.getElementById(TOAST_ID);
			if (node === null) {
				node = document.createElement("div");
				node.id = TOAST_ID;
				node.dataset.plugin = PLUGIN_ID;
				node.setAttribute("role", "status");
				Object.assign(node.style, {
					position: "fixed",
					left: "50%",
					bottom: "28px",
					transform: "translateX(-50%)",
					zIndex: "1250",
					maxWidth: "min(560px, calc(100vw - 48px))",
					padding: "9px 14px",
					border: "0.5px solid var(--dsw-alias-border-l4, rgba(0,0,0,.16))",
					borderRadius: "var(--dsw-radius-md, 8px)",
					background: "var(--dsw-alias-bg-base, #fff)",
					color: "var(--dsw-alias-state-error-primary, #c0392b)",
					font: "12.5px/18px inherit",
					boxShadow: "var(--dsw-elevation-prominent, 0 8px 24px rgba(0,0,0,.18))",
					pointerEvents: "none"
				});
				document.body.appendChild(node);
			}
			node.textContent = text;
			window.clearTimeout(toastTimer);
			toastTimer = window.setTimeout(() => node.remove(), 6000);
		}

		/* ───────────── 出站拖拽期间：别让页面把自家拖拽当成入站文件 ───────────── */

		/**
		 * `startDrag` 发起的是真正的 OS 拖拽：鼠标划回 DSH 窗口时，窗口就是合法的 drop target，
		 * Chromium 照样把带 Files 的 dragenter/dragover 送进页面，输入区的
		 * 「文件或图片拖动到此处即可添加」于是闪一下——方向完全是反的。
		 *
		 * 我们只在自己发起的那次拖拽还在进行时（outbound），在 window 的捕获阶段把
		 * dragenter / dragover / dragleave / drop 全部拦掉：页面看不到这次拖拽，
		 * 覆盖层不会闪；而「从外面往里拖」时 outbound 为假，一切照旧。
		 *
		 * 三条清除路径：dragend（正常松手/Esc 取消）、窗口失焦、30 秒兜底计时器——
		 * 任何一个卡住都不至于让 DSH 以后再也收不到拖入。
		 */
		const OUTBOUND_EVENTS = ["dragenter", "dragover", "dragleave", "drop"];
		const OUTBOUND_TIMEOUT_MS = 30000;

		let outbound = false;
		let outboundTimer = 0;

		function beginOutbound() {
			outbound = true;
			window.clearTimeout(outboundTimer);
			outboundTimer = window.setTimeout(endOutbound, OUTBOUND_TIMEOUT_MS);
		}

		function endOutbound() {
			outbound = false;
			window.clearTimeout(outboundTimer);
			outboundTimer = 0;
		}

		function onOutboundDragEvent(event) {
			if (!outbound) return;
			// 只挡页面自己的处理；OS 那边的落点（资源管理器 / Firefox）与这里无关
			event.stopImmediatePropagation();
		}

		function onOutboundDragEnd() {
			endOutbound();
		}

		/* ───────────── 拖拽图标 ───────────── */

		const ICON_SIZE = 32;

		/**
		 * 把卡片上的文件类型图标栅格化成 PNG data URL，拖拽时交给主进程当拖拽图标。
		 * 必须在 dragstart **之前**准备好：startDrag 一旦发起，图标就只能同步取。
		 */
		async function prepareIcon(card) {
			if (card.__dshDragIcon !== undefined) return;
			card.__dshDragIcon = "";
			try {
				const image = card.querySelector("img");
				const svg = card.querySelector("svg");
				let source = null;
				if (image !== null && typeof image.src === "string" && image.src !== "") {
					source = image.src;
				} else if (svg !== null) {
					const clone = svg.cloneNode(true);
					clone.setAttribute("width", String(ICON_SIZE));
					clone.setAttribute("height", String(ICON_SIZE));
					if (!clone.getAttribute("xmlns")) clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
					const text = new XMLSerializer().serializeToString(clone);
					const bytes = new TextEncoder().encode(text);
					let binary = "";
					for (const byte of bytes) binary += String.fromCharCode(byte);
					source = `data:image/svg+xml;base64,${window.btoa(binary)}`;
				}
				if (source === null) return;
				const loaded = new Image();
				await new Promise((resolve, reject) => {
					loaded.onload = () => resolve();
					loaded.onerror = () => reject(new Error("icon"));
					loaded.src = source;
				});
				const canvas = document.createElement("canvas");
				canvas.width = ICON_SIZE;
				canvas.height = ICON_SIZE;
				const context = canvas.getContext("2d");
				if (context === null) return;
				context.drawImage(loaded, 0, 0, ICON_SIZE, ICON_SIZE);
				card.__dshDragIcon = canvas.toDataURL("image/png");
			} catch (_error) {
				card.__dshDragIcon = "";
			}
		}

		function iconOf(card) {
			const icon = card.__dshDragIcon;
			return typeof icon === "string" && icon.startsWith("data:image/png") ? icon : undefined;
		}

		/* ───────────── 标记可拖元素 ───────────── */

		/** 只由「文件名」构成的文案（用来认"这看起来是个文件"）。 */
		const FILE_TEXT = /^[^\n\r]{1,100}\.[A-Za-z0-9]{1,8}$/;

		function fileNameTextOf(node) {
			const text = (node.textContent ?? "").trim().replace(/\s+/g, " ");
			return FILE_TEXT.test(text) ? text : null;
		}

		function markTargets() {
			// 1) 交付卡片 / 已修改文件卡片
			for (const card of document.querySelectorAll(CARD_SELECTOR)) {
				if (!card.hasAttribute(`data-${MARK}`)) {
					card.setAttribute(`data-${MARK}`, "");
					if (card instanceof HTMLElement) card.draggable = true;
				}
				void prepareIcon(card);
			}
			// 2) 正文里的文件链接：能解析出绝对路径的，强制变成可拖
			//    （有些渲染器会给 <a> 显式写 draggable="false"，不强制的话拖拽根本不会开始）
			for (const link of document.querySelectorAll(LINK_SELECTOR)) {
				if (link.hasAttribute(`data-${MARK}`)) continue;
				if (pathOfLink(link) === null) continue;
				link.setAttribute(`data-${MARK}`, "");
				if (link instanceof HTMLElement && link.draggable !== true) link.draggable = true;
			}
			// 3) 长得像文件名的按钮 / 角色按钮：只要它自己或祖先带着绝对路径的 title，也让它可拖
			for (const node of document.querySelectorAll('button[title], [role="button"][title]')) {
				if (node.hasAttribute(`data-${MARK}`)) continue;
				if (fileNameTextOf(node) === null) continue;
				const title = (node.getAttribute("title") ?? "").trim();
				if (!ABSOLUTE.test(title)) continue;
				node.setAttribute(`data-${MARK}`, "");
				if (node instanceof HTMLElement) node.draggable = true;
			}
		}

		function unmarkTargets() {
			for (const node of document.querySelectorAll(`[data-${MARK}]`)) {
				node.removeAttribute(`data-${MARK}`);
				// 链接本来就是可拖的，别把它关掉
				if (node instanceof HTMLElement && !(node instanceof HTMLAnchorElement)) node.draggable = false;
			}
		}

		/* ───────────── 探针：看清"这到底是个什么元素" ───────────── */

		const probeSeen = new Set();

		/**
		 * 正文里"呈上的文件"如果有第三种渲染方式（既不是卡片也不是 <a>），
		 * 我们从 DOM 上就看不出它的路径——那时至少要把它的长相记下来，
		 * 免得为了一个元素的标签名再来回装几次。只在长得像文件名时记，最多 5 条。
		 */
		function probeFileChip(event) {
			if (probeSeen.size >= 5) return;
			const target = event.target;
			if (!(target instanceof Element)) return;
			const node = target.closest("a, button, [role=\"button\"], span, div");
			if (node === null) return;
			const text = fileNameTextOf(node);
			if (text === null) return;
			const key = `${node.tagName}.${String(node.className).slice(0, 60)}`;
			if (probeSeen.has(key)) return;
			probeSeen.add(key);
			let chips = [];
			try {
				chips = JSON.parse(window.localStorage.getItem(PROBE_KEY) ?? "[]");
				if (!Array.isArray(chips)) chips = [];
			} catch (_error) {
				chips = [];
			}
			if (chips.some((chip) => chip.key === key)) return;
			chips.push({
				key,
				tag: node.tagName,
				className: String(node.className).slice(0, 120),
				title: (node.getAttribute("title") ?? "").slice(0, 180),
				href: (node.getAttribute("href") ?? "").slice(0, 180),
				draggable: node.draggable,
				text: text.slice(0, 80),
				html: node.outerHTML.slice(0, 500)
			});
			try {
				window.localStorage.setItem(PROBE_KEY, JSON.stringify(chips.slice(-5)));
			} catch (_error) {
				// localStorage 不可用就算了
			}
		}

		/* ───────────── 拖出 ───────────── */

		function onDragStart(event) {
			const target = event.target;
			if (!(target instanceof Element)) return;
			const card = target.closest(CARD_SELECTOR);
			if (card !== null) {
				dragCard(event, card);
				return;
			}
			const link = target.closest(LINK_SELECTOR);
			if (link !== null) {
				dragLink(event, link);
				return;
			}
			// 被 markTargets 认出来的、长得像文件名的按钮：路径取自它自己的 title
			const marked = target.closest(`[data-${MARK}]`);
			if (marked !== null) dragCard(event, marked);
		}

		function dragCard(event, card) {
			const path = pathOfCard(card);
			const api = bridge();
			if (api === null) {
				recordDiag({ event: "drag-no-bridge" });
				showToast(HINT_NO_BRIDGE);
				return;
			}
			if (path === null) {
				recordDiag({ event: "drag-no-path" });
				showToast(HINT_NO_PATH);
				return;
			}
			// 交给主进程发起真正的 OS 拖拽；这里必须挡掉浏览器自带的拖拽
			event.preventDefault();
			beginOutbound();
			api.file(path, iconOf(card));
			recordDiag({ event: "drag-out", path, icon: iconOf(card) !== undefined });
		}

		/** 正文里的文件链接：解析得出绝对路径就拖文件，解析不出来就让浏览器照旧拖那个链接。 */
		function dragLink(event, link) {
			const path = pathOfLink(link);
			if (path === null) {
				noteUnresolvedLink(link);
				return;
			}
			const api = bridge();
			if (api === null) {
				recordDiag({ event: "drag-no-bridge" });
				showToast(HINT_NO_BRIDGE);
				return;
			}
			event.preventDefault();
			beginOutbound();
			api.file(path, undefined);
			recordDiag({ event: "drag-out-link", path });
		}

		function onMutations() {
			markTargets();
		}

		/* ───────────── 生命周期 ───────────── */

		function install() {
			markTargets();
			document.addEventListener("dragstart", onDragStart, true);
			document.addEventListener("pointerover", probeFileChip, true);
			for (const name of OUTBOUND_EVENTS) window.addEventListener(name, onOutboundDragEvent, true);
			window.addEventListener("dragend", onOutboundDragEnd, true);
			window.addEventListener("blur", onOutboundDragEnd);
			observer = new MutationObserver(onMutations);
			observer.observe(document.body, { childList: true, subtree: true });
			recordDiag({ event: "install", bridge: bridge() !== null });
			return () => {
				document.removeEventListener("dragstart", onDragStart, true);
				document.removeEventListener("pointerover", probeFileChip, true);
				for (const name of OUTBOUND_EVENTS) window.removeEventListener(name, onOutboundDragEvent, true);
				window.removeEventListener("dragend", onOutboundDragEnd, true);
				window.removeEventListener("blur", onOutboundDragEnd);
				if (observer !== null) {
					observer.disconnect();
					observer = null;
				}
				window.clearTimeout(toastTimer);
				endOutbound();
				document.getElementById(TOAST_ID)?.remove();
				unmarkTargets();
				recordDiag({ event: "dispose" });
			};
		}

		function apply(ctx) {
			if (typeof document === "undefined") return;
			if (installed) return;
			installed = true;
			ctx.effect(() => {
				const cleanup = install();
				return () => {
					cleanup();
					installed = false;
				};
			}, `${PLUGIN_ID}: drag delivered files out`);
		}

		exports.apply = apply;
		return module.exports;
	}
});
