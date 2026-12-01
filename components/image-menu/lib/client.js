/**
 * dsh-ui-theme-azure-image-menu —— 桌面壳的图片右键菜单（**非主题项 / 桌面修复**）。
 *
 * 背景：DSH 桌面壳（Electron）本身**没有**默认右键菜单，主进程里那段
 * `webContents.on("context-menu")` 只给「可编辑区」和「有选中文字」建菜单，
 * 图片命中的是空分支 —— 于是点开原图后右键没有任何反应，也没法把图拷走。
 * 浏览器里原生右键本来就有「复制图片」，所以本组件只在桌面壳上接管，
 * 靠 <html data-platform> 判定（该属性只有桌面壳的 preload 会写）。
 *
 * 行为：
 *   · 右键任意内容图片（原图浏览层、会话里的缩略图）弹出一条与 DSH 菜单同款的小卡片；
 *   · 「复制图片」把**原图**（不是 1600px 的显示尺寸）转成 PNG 写进剪贴板；
 *   · 「复制文件路径 / 复制图片地址」在有 `?path=` 时给本地路径，否则给 URL；
 *   · 顶部一行显示尺寸 / 格式 / 体积。
 *
 * 三条工程原则：
 *   1) **失败即降级**：只有当菜单真正建好并挂上 DOM 后才 preventDefault；
 *      任何异常都放行原生行为，最坏情况退回「右键没反应」，不会吃掉右键。
 *   2) **零依赖**：不 import 任何别的插件，菜单配色只用 DSH 全局 --dsw-* 令牌，
 *      关掉另外三个主题组件也照常工作。
 *   3) **可整体摘除**：所有监听都挂在 ctx.effect 的 cleanup 里，关掉组件即彻底消失。
 */
window.__ModuleLoader__.load({
	id: "dsh-ui-theme-azure-image-menu",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

		/** 插件标识，与 package.json 的 name 一致。 */
		const PLUGIN_ID = "dsh-ui-theme-azure-image-menu";

		/** 菜单与样式表的 DOM id（HMR 重载时用来清掉上一份残留）。 */
		const MENU_ID = "dsh-azure-image-menu";
		const STYLE_ID = "dsh-azure-image-menu-style";

		/** 组件级总开关：关掉后连监听都不注册（与 2.x 的 FEATURES 思路一致）。 */
		const FEATURES = {
			desktopImageMenu: true,
			lightboxCloseClearance: true
		};

		/** 桌面壳会在 <html data-platform> 上写 process.platform；浏览器里没有这个属性。 */
		const DESKTOP_PLATFORMS = ["win32", "darwin", "linux"];

		/** 小于这个边长的图不当内容图处理（图标、头像缩略图之类）。 */
		const MIN_IMAGE_EDGE = 16;

		/**
		 * 跨实例互斥标记。正常情况下插件只会挂载一个实例；但如果同一份代码被重复
		 * 挂载（重复 Loader 行、安装后未重启导致的 HMR 残留），两个实例会各弹一个菜单。
		 * 用一个 window 级标记让「最后打开的那个」接管，保证同屏永远只有一个菜单。
		 */
		const INSTANCE_KEY = "__DSH_AZURE_IMAGE_MENU__";
		const INSTANCE_ID = `${PLUGIN_ID}:${Math.random().toString(36).slice(2)}`;

		/** 当前打开的菜单；null 表示没有。 */
		let openState = null;

		/** 本实例是否已经安装（防止同一模块被 apply 两次挂两套监听）。 */
		let installed = false;

		/** 同一张图反复右键时复用那次读取，避免重复取字节。 */
		const byteCache = new WeakMap();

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
	/* 菜单浮在任意图片上（可能是深色照片），所以用**不透明**表面：
	   先铺主题的页面底色，再叠主题的菜单填充色。明暗两套主题下都保留原来的色相，
	   但不会再透出底下的图片——DSH 自带菜单是「半透明 + 40px 模糊」，那是浮在
	   应用背景上的设计；浮在照片上会让文字和背景一起变灰，对比度掉得很快。
	   填充色直接取底层的 --dsw-menu-surface-fill，而不是 --dsw-specific-menu：
	   后者是主题在 :root 上用 var() 定义的别名，会先于深色作用域解析成浅色值。 */
	--dsh-imgmenu-fill: var(--dsw-menu-surface-fill, var(--dsw-specific-menu, rgba(127, 127, 127, 0.12)));
	background-color: var(--dsw-alias-bg-base, #ffffff);
	background-image: linear-gradient(var(--dsh-imgmenu-fill), var(--dsh-imgmenu-fill));
	--dsw-elevation-stroke-color: var(--dsw-alias-border-l1);
	box-shadow: var(--dsw-elevation-prominent, 0 8px 24px rgba(0, 0, 0, 0.18));
	color: var(--dsw-alias-label-primary, #111827);
	font-family: inherit;
	font-size: 13px;
	line-height: 20px;
	user-select: none;
	-webkit-user-select: none;
}
#${MENU_ID} .dsh-azure-imgmenu__info {
	padding: 6px 8px 5px;
	color: var(--dsw-alias-label-tertiary, #6b7280);
	font-size: 11px;
	line-height: 16px;
	font-variant-numeric: tabular-nums;
	white-space: nowrap;
	overflow: hidden;
	text-overflow: ellipsis;
}
#${MENU_ID} .dsh-azure-imgmenu__sep {
	height: 0.5px;
	margin: 3px 2px;
	background: var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.24));
}
#${MENU_ID} .dsh-azure-imgmenu__item {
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
#${MENU_ID} .dsh-azure-imgmenu__item:hover:not(:disabled),
#${MENU_ID} .dsh-azure-imgmenu__item:focus-visible:not(:disabled) {
	background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.12));
	outline: none;
}
#${MENU_ID} .dsh-azure-imgmenu__item:disabled {
	opacity: 0.4;
	cursor: default;
}`;

		/**
		 * 原图浏览层的关闭按钮避让 Windows 标题栏。
		 *
		 * 关闭按钮是 `position: fixed; top: 20px; right: 20px` 的 36×36 圆钮，
		 * 而桌面壳在 Windows 上用 titleBarOverlay 把「最小化/最大化/关闭」画在
		 * 视口顶部 40px 的条带里（preload 在 <html data-windows-titlebar> 上发布
		 * --dsh-windows-titlebar-height: 40px）。两者撞在一起，原生按钮永远在上层，
		 * 所以只能把关闭按钮往下让开，而不是改 z-index。
		 *
		 * 只改 Windows 非全屏：macOS 的交通灯在左侧、网页端没有标题栏，都不需要移动。
		 */
		const LIGHTBOX_CLEARANCE_CSS = `
html[data-windows-titlebar]:not([data-fullscreen]) [role="dialog"][aria-modal="true"] > button[class*="_close"] {
	top: calc(var(--dsh-windows-titlebar-height, 40px) + 12px);
}`;

		/* ───────────── 小工具 ───────────── */

		/** 是否运行在桌面壳里。 */
		function isDesktop() {
			const platform = document.documentElement?.dataset?.platform;
			return typeof platform === "string" && DESKTOP_PLATFORMS.indexOf(platform) !== -1;
		}

		/** 从事件目标向上找最近的 <img>。 */
		function imageUnder(target) {
			if (!(target instanceof Element)) return null;
			const image = target.closest("img");
			if (!(image instanceof HTMLImageElement)) return null;
			// 可编辑区里的图片（比如输入框里的粘贴预览）要让位给 DSH 自己的
			// 编辑菜单（剪切/复制/粘贴/全选），不能被图片菜单顶掉。
			if (image.closest('[contenteditable="true"], [contenteditable=""], input, textarea') !== null) return null;
			return image;
		}

		/** 图片是否已经解码出真实尺寸。 */
		function usable(image) {
			return image.naturalWidth >= MIN_IMAGE_EDGE && image.naturalHeight >= MIN_IMAGE_EDGE;
		}

		/** 图片当前实际使用的地址（考虑了 srcset）。 */
		function sourceOf(image) {
			return image.currentSrc || image.src || "";
		}

		/**
		 * 取出 `/api/file?path=` 背后的本地路径。
		 * DSH 的图片统一走这个同源路由，path 参数是绝对文件路径。
		 */
		function localPathOf(src) {
			try {
				const url = new URL(src, document.baseURI);
				if (!/\/api\/file$/u.test(url.pathname)) return null;
				const path = url.searchParams.get("path");
				return path === null || path === "" ? null : path;
			} catch (_error) {
				return null;
			}
		}

		/** 复制地址/路径那一行到底复制什么，以及它该叫什么。 */
		function linkTargetOf(image) {
			const src = sourceOf(image);
			const path = localPathOf(src);
			return path === null ? { label: "复制图片地址", value: src } : { label: "复制文件路径", value: path };
		}

		/** data:/blob: 的“地址”没有复用价值，直接不给这一项。 */
		function linkable(image) {
			const src = sourceOf(image);
			return src !== "" && !src.startsWith("data:") && !src.startsWith("blob:");
		}

		/** 人类可读的体积。 */
		function humanSize(bytes) {
			if (!Number.isFinite(bytes) || bytes <= 0) return "";
			const units = ["B", "KB", "MB", "GB"];
			let value = bytes;
			let index = 0;
			while (value >= 1024 && index < units.length - 1) {
				value /= 1024;
				index += 1;
			}
			return `${index === 0 ? value : value.toFixed(value >= 10 ? 0 : 1)} ${units[index]}`;
		}

		/**
		 * 猜 MIME 里的子类型，只用于信息行在 blob 还没到时占位。
		 * 优先看 `?path=` 的本地文件名（DSH 的图片走 /api/file，URL 路径本身没有扩展名），
		 * 拿不到再看 URL 的 pathname。
		 */
		function guessFormat(src) {
			let name = localPathOf(src);
			if (name === null) {
				try {
					name = new URL(src, document.baseURI).pathname;
				} catch (_error) {
					return "";
				}
			}
			const match = /\.([a-z0-9]{2,5})$/i.exec(name);
			if (match === null) return "";
			const ext = match[1].toUpperCase();
			return ext === "JPG" ? "JPEG" : ext;
		}

		/** 信息行的文案：尺寸 · 格式 · 体积（后两项可能还没有）。 */
		function describe(image, blob) {
			const parts = [`${image.naturalWidth} × ${image.naturalHeight}`];
			const format = blob !== null && blob.type.startsWith("image/")
				? blob.type.slice("image/".length).toUpperCase().replace("SVG+XML", "SVG")
				: guessFormat(sourceOf(image));
			if (format !== "") parts.push(format);
			if (blob !== null) {
				const size = humanSize(blob.size);
				if (size !== "") parts.push(size);
			}
			return parts.join(" · ");
		}

		/* ───────────── 取字节 / 转 PNG ───────────── */

		/** 同源、data:、blob: 才尝试 fetch；跨域直接走 canvas，免得控制台里刷 CORS 错误。 */
		function fetchable(src) {
			if (src.startsWith("data:") || src.startsWith("blob:")) return true;
			try {
				const url = new URL(src, document.baseURI);
				if (url.protocol === "http:" || url.protocol === "https:") return url.origin === location.origin;
				return url.protocol === "dsh-app:";
			} catch (_error) {
				return false;
			}
		}

		/** 把任意已解码的图片（<img>）按原始像素画进 canvas，输出 PNG。 */
		function rasterize(image) {
			return new Promise((resolve, reject) => {
				const canvas = document.createElement("canvas");
				canvas.width = image.naturalWidth;
				canvas.height = image.naturalHeight;
				const context = canvas.getContext("2d");
				if (context === null) {
					reject(new Error("canvas 2d context unavailable"));
					return;
				}
				context.drawImage(image, 0, 0);
				try {
					canvas.toBlob((blob) => {
						if (blob === null) reject(new Error("canvas produced no blob"));
						else resolve(blob);
					}, "image/png");
				} catch (error) {
					// 跨域图片污染画布时 toBlob 会抛 SecurityError
					reject(error);
				}
			});
		}

		/** 解码任意图片 Blob，再按原始像素重画成 PNG（JPEG/WebP/SVG 都走这条路）。 */
		async function asPng(blob) {
			if (blob.type === "image/png") return blob;
			const url = URL.createObjectURL(blob);
			try {
				const image = new Image();
				await new Promise((resolve, reject) => {
					image.onload = () => resolve();
					image.onerror = () => reject(new Error(`无法解码图片：${blob.type || "unknown"}`));
					image.src = url;
				});
				return await rasterize(image);
			} finally {
				URL.revokeObjectURL(url);
			}
		}

		/**
		 * 读取图片字节：优先原样取回文件（保留 PNG 的精确字节），
		 * 取不到就退回「把屏幕上这张图画进 canvas」。
		 */
		function readBytes(image) {
			const src = sourceOf(image);
			const cached = byteCache.get(image);
			if (cached !== undefined && cached.src === src) return cached.promise;
			const promise = (async () => {
				if (fetchable(src)) {
					try {
						const response = await fetch(src, { credentials: "same-origin" });
						if (response.ok) return await response.blob();
					} catch (_error) {
						// 落回 canvas
					}
				}
				return await rasterize(image);
			})();
			const entry = { src, promise };
			byteCache.set(image, entry);
			promise.catch(() => {
				if (byteCache.get(image) === entry) byteCache.delete(image);
			});
			return promise;
		}

		/* ───────────── 写剪贴板 ───────────── */

		/** 标准路径：异步剪贴板写 image/png（Chromium 只对 PNG 可靠）。 */
		async function writePng(blob) {
			if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) {
				throw new Error("clipboard image write unavailable");
			}
			await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
		}

		/** 兜底路径：选中图片节点后 execCommand('copy')。 */
		function legacyCopy(image) {
			const selection = window.getSelection();
			if (selection === null) return false;
			const range = document.createRange();
			range.selectNode(image);
			selection.removeAllRanges();
			selection.addRange(range);
			let copied = false;
			try {
				copied = document.execCommand("copy");
			} catch (_error) {
				copied = false;
			}
			selection.removeAllRanges();
			return copied;
		}

		/** 复制图片：读字节 → 统一 PNG → 写剪贴板（失败再试老办法）。 */
		async function copyImage(image) {
			const png = await asPng(await readBytes(image));
			try {
				await writePng(png);
			} catch (error) {
				if (legacyCopy(image)) return;
				throw error;
			}
		}

		/** 复制地址/路径。 */
		async function copyLink(image) {
			await navigator.clipboard.writeText(linkTargetOf(image).value);
		}

		/* ───────────── 菜单 ───────────── */

		/** 建菜单 DOM（此时还不挂到页面）。 */
		function buildMenu(image) {
			const element = document.createElement("div");
			element.id = MENU_ID;
			element.className = "dsh-azure-imgmenu";
			element.setAttribute("role", "menu");
			element.setAttribute("aria-label", "图片操作");
			element.dataset.plugin = PLUGIN_ID;

			const info = document.createElement("div");
			info.className = "dsh-azure-imgmenu__info";
			info.textContent = describe(image, null);
			element.appendChild(info);

			const link = linkTargetOf(image);
			const specs = [
				{ action: "copy", label: "复制图片", disabled: false },
				{ action: "link", label: link.label, disabled: !linkable(image) }
			];

			const items = [];
			for (const spec of specs) {
				const button = document.createElement("button");
				button.type = "button";
				button.className = "dsh-azure-imgmenu__item";
				button.setAttribute("role", "menuitem");
				button.dataset.action = spec.action;
				button.disabled = spec.disabled;
				button.textContent = spec.label;
				element.appendChild(button);
				if (!spec.disabled) items.push(button);
			}

			return { element, info, items };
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

		/** 关掉当前菜单（幂等）。 */
		function closeMenu() {
			if (openState === null) return;
			const state = openState;
			openState = null;
			state.element.remove();
			if (window[INSTANCE_KEY]?.instance === INSTANCE_ID) delete window[INSTANCE_KEY];
		}

		/** 打开菜单；返回是否真的挂上了 DOM。 */
		function openMenu(image, event) {
			// 若另一个实例已经开了菜单，先让它关掉：同屏只允许一个。
			const owner = window[INSTANCE_KEY];
			if (owner !== undefined && owner.instance !== INSTANCE_ID) {
				try {
					owner.close();
				} catch (_error) {
					// 另一个实例已经失效也无需处理
				}
			}
			closeMenu();
			window[INSTANCE_KEY] = { instance: INSTANCE_ID, close: closeMenu };
			const built = buildMenu(image);
			document.body.appendChild(built.element);

			const keyboard = event.clientX === 0 && event.clientY === 0;
			if (keyboard) {
				const rect = image.getBoundingClientRect();
				place(built.element, rect.left, rect.bottom + 4);
			} else {
				place(built.element, event.clientX, event.clientY);
			}

			const state = { ...built, image };
			openState = state;
			built.element.addEventListener("click", onMenuClick);
			built.items[0]?.focus();
			readBytes(image).then((blob) => {
				if (openState !== state) return;
				state.info.textContent = describe(image, blob);
				state.blob = blob;
			}, () => {
				// 取不到字节时信息行保持「尺寸 · 格式」，不影响任何操作
			});
			return true;
		}

		/** 菜单项点击：执行动作并把结果写在按钮上，不额外弹 toast。 */
		async function runAction(button, state) {
			const action = button.dataset.action;
			const label = button.textContent;
			button.disabled = true;
			try {
				if (action === "copy") {
					await copyImage(state.image);
					button.textContent = "已复制图片";
				} else if (action === "link") {
					await copyLink(state.image);
					button.textContent = "已复制";
				}
				window.setTimeout(() => {
					if (openState === state) closeMenu();
				}, 600);
			} catch (error) {
				console.error(`[${PLUGIN_ID}] 图片菜单操作失败：${action}`, error);
				button.textContent = "操作失败";
				window.setTimeout(() => {
					if (!button.isConnected) return;
					button.textContent = label;
					button.disabled = false;
				}, 1600);
			}
		}

		function onMenuClick(event) {
			if (openState === null) return;
			const target = event.target;
			if (!(target instanceof Element)) return;
			const button = target.closest("button[data-action]");
			if (button === null || button.disabled) return;
			void runAction(button, openState);
		}

		/** 焦点在菜单项之间循环（菜单没有 Tab 出口，Tab 由下面的 keydown 接管）。 */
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
			closeMenu();
			if (!FEATURES.desktopImageMenu || !isDesktop()) return;
			const image = imageUnder(event.target);
			if (image === null || !usable(image)) return;
			let opened = false;
			try {
				opened = openMenu(image, event);
			} catch (error) {
				console.error(`[${PLUGIN_ID}] 无法打开图片菜单`, error);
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
				// 必须 stopImmediatePropagation：原图浏览层在 window 捕获阶段也监听
				// Escape 并关闭图片，不拦住的话菜单和图片会一起消失。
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
			style.dataset.pluginCss = `${PLUGIN_ID}/image-menu.css`;
			style.textContent = CSS + (FEATURES.lightboxCloseClearance ? LIGHTBOX_CLEARANCE_CSS : "");
			document.head.appendChild(style);

			window.addEventListener("contextmenu", onContextMenu, true);
			window.addEventListener("pointerdown", onPointerDown, true);
			window.addEventListener("keydown", onKeyDown, true);
			window.addEventListener("scroll", onViewportChange, true);
			window.addEventListener("resize", onViewportChange);

			return () => {
				window.removeEventListener("contextmenu", onContextMenu, true);
				window.removeEventListener("pointerdown", onPointerDown, true);
				window.removeEventListener("keydown", onKeyDown, true);
				window.removeEventListener("scroll", onViewportChange, true);
				window.removeEventListener("resize", onViewportChange);
				closeMenu();
				style.remove();
			};
		}

		function apply(ctx) {
			if (typeof document === "undefined") return;
			if (!FEATURES.desktopImageMenu) return;
			if (installed) return;
			installed = true;
			// 清掉上一份代码可能留下的残留（HMR / 重启用）
			document.getElementById(MENU_ID)?.remove();
			document.getElementById(STYLE_ID)?.remove();
			ctx.effect(() => {
				const cleanup = install();
				return () => {
					cleanup();
					installed = false;
				};
			}, `${PLUGIN_ID}: desktop image context menu`);
		}

		exports.apply = apply;
		return module.exports;
	}
});
