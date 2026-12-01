/**
 * dsh-ui-theme-azure-send-keymap —— 把「发送」从 Enter 挪到 Ctrl+Enter，把 Enter 还给换行。
 *
 * 为什么要有它：DSH 沿用「Enter 发送 / Shift+Enter 换行」。写长 prompt 时 Enter 太容易误触，
 * 一旦发出去就是半截消息；而**换行**才是高频操作，却被压在一个组合键上。
 * 这个组件把两者换回来：Enter 换行、Ctrl+Enter 发送（Mac 上 Cmd+Enter 同样可用）。
 *
 * 实现方式（不改宿主代码、不碰 DOM 结构）：
 *   1. 在 **window 捕获阶段**拦 keydown —— 比 Lexical 挂在编辑器上的监听更早；
 *   2. 纯 Enter：阻止默认与冒泡，然后给编辑器**重放一个 shiftKey=true 的 Enter**，
 *      也就是走 DSH 自己的「插入换行」那条代码路径，因此编辑器的内部状态、撤销栈都一致；
 *   3. Ctrl/Cmd+Enter：阻止默认，直接点那颗「发送 / 排队发送 / 插话发送」按钮 —— 和用户手点同一条路径；
 *   4. 保留 Shift+Enter（原本就是换行）、Alt+Enter（DSH 自己的行为）。
 *
 * 三条边界：
 *   - **输入法**：`isComposing` / `keyCode 229`（中文候选词确认那一下）一律放过，绝不打断输入法；
 *   - **候选弹窗**：`/ 指令`、`@ 文件` 展开时回车是用来选中的（编辑器带 `aria-activedescendant`），此时不接管；
 *   - **找不到发送按钮就不是会话输入框**：别的 contenteditable（重命名等）原样不动。
 *
 * 关掉这一行就回到 DSH 原生的 Enter 发送，不留残余。
 */
window.__ModuleLoader__.load({
	id: "dsh-ui-theme-azure-send-keymap",
	factory: (require) => {
		// 整个模块包 try/catch：最坏情况是「键位没换」，绝不能像 3.11.0 那样把 DSH 挡在启动之外。
		try {
			var module = { exports: {} };
			var exports = module.exports;
			Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

			const PLUGIN_ID = "dsh-ui-theme-azure-send-keymap";
			/** 诊断里记的版本号（tools/release.mjs 会跟着发版一起改）。 */
			const VERSION = "3.12.0";
			const DIAG_KEY = "dsh:send-keymap:diag";

			/** 发送按钮的 aria-label（中文 / 英文，含排队与插话两种形态）。 */
			const SEND_LABELS = [
				"发送消息", "排队发送", "插话发送",
				"Send message", "Send", "Queue send", "Steer send"
			];

			/** 重放事件时别再被自己拦一次。 */
			let replaying = false;
			let handled = 0;

			function recordDiag(extra) {
				try {
					window.localStorage.setItem(DIAG_KEY, JSON.stringify({
						at: Date.now(),
						version: VERSION,
						handled,
						...extra
					}));
				} catch (_error) {
					// localStorage 不可用就算了
				}
			}

			/** 从编辑器往上找「同一个输入框区域」，返回那颗可点的发送按钮。 */
			function findSendButton(editor) {
				let node = editor;
				for (let depth = 0; depth < 8 && node !== null; depth += 1) {
					const buttons = node.querySelectorAll("button[aria-label]");
					for (const button of buttons) {
						const label = button.getAttribute("aria-label") ?? "";
						if (SEND_LABELS.includes(label)) return button;
					}
					node = node.parentElement;
				}
				return null;
			}

			/** 给编辑器重放一个 shift+Enter：走 DSH 自己的换行路径。 */
			function replayShiftEnter(editor) {
				replaying = true;
				try {
					const event = new KeyboardEvent("keydown", {
						key: "Enter",
						code: "Enter",
						keyCode: 13,
						which: 13,
						shiftKey: true,
						bubbles: true,
						cancelable: true,
						composed: true
					});
					editor.dispatchEvent(event);
				} finally {
					replaying = false;
				}
			}

			function onKeyDown(event) {
				if (replaying) return;
				if (event.key !== "Enter" || event.repeat === true) return;
				// 输入法：候选词确认那一下也是 Enter，绝不接管
				if (event.isComposing === true || event.keyCode === 229) return;
				const target = event.target;
				if (target === null || target === undefined) return;
				if (typeof target.isContentEditable !== "boolean" || target.isContentEditable !== true) return;
				// 候选弹窗（/ 指令、@ 文件）展开时，回车是「选中」，不接管
				if (target.getAttribute("aria-activedescendant") !== null) return;

				const button = findSendButton(target);
				if (button === null) return; // 不是会话输入框（重命名等），原样不动

				if (event.ctrlKey === true || event.metaKey === true) {
					if (event.altKey === true || event.shiftKey === true) return;
					event.preventDefault();
					event.stopPropagation();
					if (button.disabled !== true) {
						handled += 1;
						button.click();
						recordDiag({ event: "send" });
					}
					return;
				}

				// Shift+Enter 本来就换行；Alt+Enter 留给宿主
				if (event.altKey === true || event.shiftKey === true) return;

				event.preventDefault();
				event.stopPropagation();
				handled += 1;
				replayShiftEnter(target);
				recordDiag({ event: "newline" });
			}

			let listener = null;

			/**
			 * 装配入口。**启动期代码**，抛出去会让整行失败、严重时挡住应用打开，
			 * 所以整段包 try/catch，失败最多是「键位没换」。
			 */
			function apply(ctx) {
				try {
					if (listener !== null) return;
					listener = onKeyDown;
					window.addEventListener("keydown", listener, true);
					recordDiag({ event: "applied" });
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
			/** 只给测试用：把判定逻辑露出来，避免为了测键位去搭假 React。 */
			exports.__test = { isComposerEnter: (event) => event.key === "Enter" && event.target?.isContentEditable === true };

			/** 必须返回 module.exports（3.11.0 的致命 bug 就是漏了这一行）。 */
			return module.exports;
		} catch (error) {
			try {
				window.localStorage.setItem("dsh:send-keymap:diag", JSON.stringify({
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
