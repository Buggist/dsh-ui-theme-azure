/**
 * DSH 界面分区增强的浏览器半（预构建客户端 bundle，无需构建工具）。
 *
 * 三个**互相独立**的功能开关集中在下方 `FEATURES`，关掉的项不产生任何
 * CSS / DOM，改一个词 + 刷新页面（Ctrl+R）即可切换：
 *
 *     FEATURES.sidebar        左侧栏底色 + 渐变 + Windows 顶栏条带（+ 会话列投影）
 *     FEATURES.composer       输入卡片外观（淡背景色 / 外阴影 / 分隔线）
 *     FEATURES.compactButton  上下文气泡底部的「压缩上下文」按钮
 *
 * 细分开关（只在对应功能开启时才有意义）：
 *
 *     SIDEBAR_GRADIENT       渐变方案： "tide-glow"（默认）| "tide" | "mist" | "cloud" | "none"
 *     SIDEBAR_SHADOW         会话列左缘投影：true | false（属于 sidebar）
 *     COMPOSER_RULE          分隔线：   "none" | "card" | "full"
 *     COMPOSER_SHADOW        外阴影：   true | false
 *     COMPOSER_SURFACE       淡背景色： true | false
 *     COMPOSER_SURFACE_MODE  表面样式： "flat"（纯色，当前）| "diagonal"（斜向微渐变，可选）
 *
 *   输入面板的常见组合（需 FEATURES.composer = true）：
 *     只有与输入框齐宽的发丝线    RULE="card", SHADOW=false, SURFACE=false
 *     只有横贯整列的发丝线        RULE="full", SHADOW=false, SURFACE=false   （已弃用）
 *     只有外阴影                  RULE="none", SHADOW=true,  SURFACE=false
 *     只有淡背景色                RULE="none", SHADOW=false, SURFACE=true
 *     淡背景色 + 外阴影（当前）    RULE="none", SHADOW=true,  SURFACE=true
 *     全部关闭                    RULE="none", SHADOW=false, SURFACE=false
 *
 *   注：SURFACE_MODE 只改 `--dsw-specific-input-major` 的取值（卡片用 background 简写消费它），
 *   同一规则里的 box-shadow 不受影响，所以换表面样式**不会动到外阴影**。
 *
 * 选择器说明：
 *  - token 用 `html body` / `html body[data-ds-dark-theme]`，特异性压过主题的
 *    `body{...}`(0,0,1) 与 `body[data-ds-dark-theme]{...}`(0,1,1)。
 *  - 会话区用 `[class*="_centerCol"]`、输入区用 `[class*="_composerSeat"]`：
 *    真实类名带内容哈希（本版 .BynINW_centerCol / .Dc7zOa_composerSeat），哈希每次
 *    构建都变，但后缀来自 CSS module 类名，跨版本稳定；全量客户端 bundle 里这两个
 *    后缀都只有一个类名命中。
 *  - 输入卡片用 `[class*="_composerSeat"] [class*="_card"]`：`_card` 单独看太宽泛，
 *    但限定在唯一的输入区容器内就无歧义（该容器里只有这一张卡片）。
 *  - `[data-phase="active"]` 是 DSH 自己的语义属性（有消息时的状态）：新会话首屏
 *    输入面板在页面中央、上方没有内容，此时不需要任何分隔。
 */
window.__ModuleLoader__.load({
	id: "dsh-ui-theme-azure-composer",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

		/** 插件标识，与 package.json 的 name 一致。 */
		const PLUGIN_ID = "dsh-ui-theme-azure-composer";

		/* ───────── 总开关：三个功能块互相独立 ───────── */

		/**
		 * 三个功能块的总开关。关掉的项**不产生任何 CSS / DOM**，所以可以任意组合；
		 * 改完刷新页面（Ctrl+R）即生效，不需要回滚代码。
		 */
		const FEATURES = {
			/** 左侧栏底色 + 渐变 + Windows 顶栏条带（会话列投影见 SIDEBAR_SHADOW）。 */
			sidebar: false,
			/** 输入卡片外观：淡背景色 / 外阴影 / 分隔线，细节由下面的 COMPOSER_* 控制。 */
			composer: true,
			/** 上下文用量气泡底部的「压缩上下文」按钮（等价于在输入框输入 /compact）。 */
			compactButton: false
		};

		/** 会话列左缘投影：sidebar 的细分项，只有 FEATURES.sidebar 为 true 时才可能生效。 */
		const SIDEBAR_SHADOW = true;

		/** 浅色主题：侧栏比会话区暗约 13%，接近 Qoder 那种左右分离感。 */
		const LIGHT = {
			sidebarFill: "#dde7f5",
			itemHover: "#e3eaf7",
			itemActive: "#d3dff2"
		};

		/** 深色主题：同色系压暗，保持分区感又不刺眼。 */
		const DARK = {
			sidebarFill: "#161b24",
			itemHover: "#222836",
			itemActive: "#2a3242"
		};

		/** 中心会话列向左投射的阴影（浅色）：扩散约 6px，边缘压暗约 8%。 */
		const LIGHT_SHADOW = "-1px 0 6px rgba(15, 23, 42, 0.18)";

		/** 深色下需要更大的 alpha 才有同等可感知度。 */
		const DARK_SHADOW = "-1px 0 6px rgba(0, 0, 0, 0.50)";

		/* ───────── 左侧栏渐变 ───────── */

		/** 侧栏渐变方案： "tide-glow"（默认）| "tide" | "mist" | "cloud" | "none"（回到纯色）。
		 *  设计约束：首尾都用当前底色，这样与标题栏条带（纯色）和会话列表底部渐隐（渐隐到纯色）
		 *  都不会出现接缝。 */
		const SIDEBAR_GRADIENT = "tide-glow";

		const SIDEBAR_GRADIENTS = {
			none: { light: "none", dark: "none" },
			/* 潮汐：顶部 = 底色 → 中部提亮 → 底部回到底色
			 * （底部必须回到 #dde7f5：会话列表底部有一段写死渐隐到 --dsw-specific-sidebar-fill 的
			 *   24px 遮罩，背景若在那一带更深，遮罩就会先把它拉浅、再在下边缘硬切回来，形成一条分界线） */
			tide: {
				light: "linear-gradient(180deg, #dde7f5 0%, #e8f1fc 22%, #e4eefb 46%, #dbe6f6 68%, #dde7f5 86%, #dde7f5 100%)",
				dark: "linear-gradient(180deg, #161b24 0%, #1b2432 24%, #1c2534 50%, #19212d 70%, #161b24 86%, #161b24 100%)"
			},
			/* 潮汐 + 左上柔光：柔光用**绝对像素**定位，渐变图按整窗尺寸铺，
			 * 这样标题栏条带与侧栏列可以共用同一张图（条带取顶部 36px、列取其余部分），
			 * 柔光就能自然延伸到条带上，不需要在顶部盖纯色层。
			 * 几何：中心 (45px, -26px)、半径 364×468px —— 与旧版
			 * "130% 60% at 16% -8%"（列宽约 280、列高约 780）视觉等价。 */
			"tide-glow": {
				light: "radial-gradient(364px 468px at 45px -26px, rgba(255,255,255,.60) 0%, rgba(255,255,255,0) 62%), linear-gradient(180deg, #dde7f5 0%, #e8f1fc 22%, #e4eefb 46%, #dbe6f6 68%, #dde7f5 86%, #dde7f5 100%)",
				dark: "radial-gradient(364px 468px at 45px -26px, rgba(255,255,255,.07) 0%, rgba(255,255,255,0) 62%), linear-gradient(180deg, #161b24 0%, #1b2432 24%, #1c2534 50%, #19212d 70%, #161b24 86%, #161b24 100%)"
			},
			/* 轻雾：向下越来越浅（底部会接近白色，削弱左右分区） */
			mist: {
				light: "linear-gradient(180deg, #dde7f5 0%, #e6effa 45%, #f2f7fe 100%)",
				dark: "linear-gradient(180deg, #161b24 0%, #191f2a 45%, #202836 100%)"
			},
			/* 云深：顶部提亮 → 底部加深（顶部与标题栏条带会有一道细接缝） */
			cloud: {
				light: "linear-gradient(180deg, #eaf1fb 0%, #dde7f5 45%, #c9d8ee 100%)",
				dark: "linear-gradient(180deg, #1b2331 0%, #161b24 45%, #10141b 100%)"
			}
		};

		const gradientSpec = SIDEBAR_GRADIENTS[SIDEBAR_GRADIENT] || SIDEBAR_GRADIENTS["tide-glow"];

		/** 侧栏渐变的 CSS。两个必须注意的点：
		 *  1) 只作用于非 macOS —— macOS 用的是系统半透明材质，不去覆盖它；
		 *  2) Windows 下侧栏内层根节点 `.*_root` 是不透明纯色（只有
		 *     [data-platform=darwin] 下才被设为透明），不把它一起设成透明，
		 *     外层列的渐变会被完全盖住。 */
		const sidebarCss = gradientSpec.light === "none" ? "" : `
/* 左侧栏：上下渐变。
   渐变图按【整窗尺寸】(100vw × 100vh) 铺，柔光用绝对像素定位，
   于是标题栏条带与侧栏列可以共用同一张图，只是取不同的纵向区段：
     条带（36px，位于窗口顶部）：background-position 0 0        → 图的第 0..36px
     列（从 36px 开始）：         background-position 0 -36px    → 图的第 36px.. 起
   两者拼起来是一条连续的渐变，柔光自然越过条带下沿，不需要在顶部盖纯色层。 */
html:not([data-platform="darwin"]) [class*="_sidebarCol"] {
	background-image: ${gradientSpec.light};
	background-size: 100vw 100vh;
	background-position: 0 calc(-1 * var(--dsh-windows-titlebar-height, 0px));
	background-repeat: no-repeat;
}
html:not([data-platform="darwin"]) body[data-ds-dark-theme] [class*="_sidebarCol"] {
	background-image: ${gradientSpec.dark};
}
html:not([data-platform="darwin"]) [class*="_sidebarCol"] [class*="_root"] {
	background-color: transparent;
}
/* Windows 标题栏条带：铺同一张图（不偏移），让柔光延伸到条带上。 */
html[data-windows-titlebar]:not([data-platform="darwin"]) [class*="_frame"]::before {
	background-image: ${gradientSpec.light};
	background-size: 100vw 100vh;
	background-position: 0 0;
	background-repeat: no-repeat;
}
html[data-windows-titlebar]:not([data-platform="darwin"]) body[data-ds-dark-theme] [class*="_frame"]::before {
	background-image: ${gradientSpec.dark};
}`;

		/* ───────── 输入面板分隔：三个独立开关 ───────── */

		/** 分隔线： "none" | "card"（与输入框齐宽）| "full"（横贯整列，已弃用） */
		const COMPOSER_RULE = "none";

		/** 给输入卡片加外阴影 */
		const COMPOSER_SHADOW = true;

		/** 给输入卡片加淡背景色 */
		const COMPOSER_SURFACE = true;

		/** 卡片表面样式： "flat"（纯色，当前）| "diagonal"（斜向微渐变，保留为可选）。
		 *  取舍：渐变更"美观"，但纯色让输入区与白底会话区之间**分辨度更高**、边界更明确，
		 *  实际使用中分辨度比观感更重要，所以默认回到 flat。
		 *  卡片的真实规则是 `.卡 { background: var(--dsw-specific-input-major) }`（**简写**），
		 *  所以渐变可以直接作为这个变量的取值吃进去；同一规则里的 `box-shadow` 是另一个属性，
		 *  完全不受影响 —— 因此本开关**不会改动输入栏的外阴影**。 */
		const COMPOSER_SURFACE_MODE = "flat";

		/** 卡片面板底色的候选值。
		 *  取色方法：从"侧栏蓝" #dde7f5 向白色插值（同一色相，只降浓度）。
		 *  标尺用"相对纯白往下沉多少"（实测可感知阈值约 7%）：
		 *    侧栏同色  #dde7f5  → 8.9%（等于侧栏，偏深）
		 *    当前      #e6edf8  → 6.5%（= 侧栏蓝的 75% 浓度）
		 *    偏弱参考  #eef4fc  → 4.0%（几乎看不出，仅作对照）
		 *  深色：卡片默认已是 #2c2c2e（比画布 #151517 亮），所以往"更亮一点 + 偏蓝"走。 */
		const LIGHT_INPUT_SURFACE = "#e6edf8";
		const DARK_INPUT_SURFACE = "#2f3746";

		/** ② 斜向微渐变：315deg = 渐变线从右下指向左上，0% 落在右下角，
		 *  于是"右下浅 → 左上深"（与 135deg 的"左上浅 → 右下深"正好相反）。
		 *  中间停靠点仍取 #e6edf8，整体浓度与纯色版一致。
		 *  写成 315deg 而不是把色标顺序倒过来，是为了让"方向"在代码里一眼可见。 */
		const LIGHT_INPUT_GRADIENT = "linear-gradient(315deg, #f4f9ff 0%, #e6edf8 45%, #d7e4f6 100%)";
		const DARK_INPUT_GRADIENT = "linear-gradient(315deg, #343d4e 0%, #2f3746 45%, #262d3a 100%)";

		/** 当前生效的卡片表面取值 —— 模式切换的唯一落点。 */
		const LIGHT_SURFACE_VALUE =
			COMPOSER_SURFACE_MODE === "diagonal" ? LIGHT_INPUT_GRADIENT : LIGHT_INPUT_SURFACE;
		const DARK_SURFACE_VALUE =
			COMPOSER_SURFACE_MODE === "diagonal" ? DARK_INPUT_GRADIENT : DARK_INPUT_SURFACE;

		/** 发丝线（与输入框齐宽）。top:-1px 是必须的：画在 0 会被不透明的卡片盖住。 */
		const RULE_CARD = `
/* 输入面板顶边发丝线：长度 = 输入卡片宽度（用 ::before 复刻卡片实宽并居中）。 */
[data-phase="active"] [class*="_composerSeat"]::before {
	content: "";
	position: absolute;
	top: -1px;
	left: 50%;
	transform: translateX(-50%);
	width: min(
		var(--dsh-composer-card-max-width, 920px),
		calc(100% - 2 * var(--dsh-composer-side-clearance, 16px))
	);
	height: 1px;
	background: var(--dsw-alias-border-l3);
	pointer-events: none;
}`;

		/** 发丝线（横贯整列，v1.2.0 的做法，已弃用，保留以便随时切回）。 */
		const RULE_FULL = `
/* 输入面板顶边发丝线：横贯整个会话列（已弃用）。 */
[data-phase="active"] [class*="_composerSeat"] {
	box-shadow: 0 -1px 0 0 var(--dsw-alias-border-l3);
}`;

		/** 外阴影（浅色）。必须重述主题原有的 elevation 阴影，否则会被整条覆盖掉。
		 *  选择器不再挂 `[data-phase="active"]`：新会话首屏的根节点是 `data-phase="hero"`
		 *  （输入区在页面中央、上方没有会话内容），挂上就整条失效、输入框退回白底。
		 *  双写 `[class*="_composerSeat"]` 是为了保持原来的特异性（0,3,0），压过主题的卡片规则。 */
		const SHADOW_LIGHT = `
/* 输入卡片外阴影：白底上阴影天然吃亏，alpha 给得比深色方案更高。 */
[class*="_composerSeat"][class*="_composerSeat"] [class*="_card"] {
	box-shadow: var(--dsw-elevation-soft),
		0 -8px 20px -10px rgba(15, 23, 42, 0.24),
		0 8px 20px -12px rgba(15, 23, 42, 0.14);
}`;

		/** 外阴影（深色）。 */
		const SHADOW_DARK = `
html body[data-ds-dark-theme] [class*="_composerSeat"][class*="_composerSeat"] [class*="_card"] {
	box-shadow: var(--dsw-elevation-soft),
		0 -8px 20px -10px rgba(0, 0, 0, 0.60),
		0 8px 20px -12px rgba(0, 0, 0, 0.45);
}`;

		/** 淡背景色（浅色）。卡片取色用 var(--dsw-specific-input-major)，
		 *  在唯一的输入区容器上重新声明这个变量，作用域就只到卡片。
		 *  同样不再限定 phase：新会话（`hero`）和已有会话（`active`）的输入框必须长得一样。 */
		const SURFACE_LIGHT = `
[class*="_composerSeat"][class*="_composerSeat"] {
	--dsw-specific-input-major: ${LIGHT_SURFACE_VALUE};
}`;

		/** 淡背景色（深色）。 */
		const SURFACE_DARK = `
html body[data-ds-dark-theme] [class*="_composerSeat"][class*="_composerSeat"] {
	--dsw-specific-input-major: ${DARK_SURFACE_VALUE};
}`;

		/* ───────── 上下文用量气泡里的「压缩上下文」按钮 ───────── */

		/** 气泡面板的定位方式：它是 portal 到 body 的 dialog，
		 *  class 含 `_panel`，内部有 `_rows`（系统提示词 / 工具定义 / 对话消息 那一列）。
		 *  用"role + class 片段 + 内部结构"三重条件，避免误伤其它弹层，也不依赖全名哈希。 */
		const PANEL_SELECTOR = '[role="dialog"][class*="_panel"]';

		/** 按钮样式：沿用主题 token，尽量与原生控件同一质感。 */
		const COMPACT_BUTTON_CSS = `
.az-compact-btn {
	margin-top: 10px;
	width: 100%;
	height: 28px;
	display: flex;
	align-items: center;
	justify-content: center;
	gap: 6px;
	border: .5px solid var(--dsw-alias-border-l2);
	border-radius: var(--dsw-radius-md, 12px);
	background: var(--dsw-alias-interactive-bg-hover);
	color: var(--dsw-alias-label-primary);
	font: 500 12px/1 var(--dsw-font-family, system-ui);
	cursor: pointer;
	transition: background .15s ease;
}
.az-compact-btn:hover:not(:disabled) {
	background: var(--dsw-alias-bg-layer-3, var(--dsw-alias-interactive-bg-hover));
}
.az-compact-btn:disabled {
	opacity: .6;
	cursor: default;
}
.az-compact-err {
	margin-top: 6px;
	padding: 4px 6px;
	border-radius: 6px;
	background: var(--dsw-alias-interactive-bg-hover);
	font: 11px/1.5 var(--dsw-font-family, system-ui);
	color: var(--dsw-alias-state-error-primary, #b42318);
	word-break: break-word;
	white-space: pre-wrap;
}`;

		/** 按三个开关拼装输入面板那部分 CSS（关闭的项不会产生任何规则）。 */
		const composerParts = [];
		if (COMPOSER_RULE === "card") composerParts.push(RULE_CARD);
		if (COMPOSER_RULE === "full") composerParts.push(RULE_FULL);
		if (COMPOSER_SHADOW) composerParts.push(SHADOW_LIGHT, SHADOW_DARK);
		if (COMPOSER_SURFACE) composerParts.push(SURFACE_LIGHT, SURFACE_DARK);
		const composerCss = composerParts.join("\n");

		/** 侧栏底色变量：同时决定 Windows 顶栏条带（会话区是压在其上的一张圆角卡片）。 */
		const SIDEBAR_VARS = `
html body {
	--dsw-specific-sidebar-fill: ${LIGHT.sidebarFill};
	--dsw-specific-sidebar-nav-item-hover: ${LIGHT.itemHover};
	--dsw-specific-sidebar-nav-item-active: ${LIGHT.itemActive};
}
html body[data-ds-dark-theme] {
	--dsw-specific-sidebar-fill: ${DARK.sidebarFill};
	--dsw-specific-sidebar-nav-item-hover: ${DARK.itemHover};
	--dsw-specific-sidebar-nav-item-active: ${DARK.itemActive};
}`;

		/** 会话区卡片向左投射阴影，落在左侧功能区与标题栏底色之上。 */
		const CENTER_SHADOW_CSS = `
[class*="_centerCol"] {
	box-shadow: ${LIGHT_SHADOW};
}
html body[data-ds-dark-theme] [class*="_centerCol"] {
	box-shadow: ${DARK_SHADOW};
}`;

		/** 三个功能块各出一段 CSS；关掉的块连一行规则都不产生。 */
		const cssParts = [];
		if (FEATURES.sidebar) {
			cssParts.push(SIDEBAR_VARS);
			if (SIDEBAR_GRADIENT !== "none") cssParts.push(sidebarCss);
			if (SIDEBAR_SHADOW) cssParts.push(CENTER_SHADOW_CSS);
		}
		if (FEATURES.composer) cssParts.push(composerCss);
		if (FEATURES.compactButton) cssParts.push(COMPACT_BUTTON_CSS);
		const CSS = cssParts.filter((part) => part.trim() !== "").join("\n");

		/** 找到当前的上下文用量气泡（portal 到 body 的 dialog 面板）。 */
		function findContextPanel() {
			if (typeof document === "undefined") return null;
			for (const panel of document.querySelectorAll(PANEL_SELECTOR)) {
				if (panel.querySelector('[class*="_rows"]') !== null) return panel;
			}
			return null;
		}

		/** 当前会话 id：会话根节点上带 data-conversation-session（DSH 自己的 DOM 约定）。 */
		function currentSessionId() {
			if (typeof document === "undefined") return undefined;
			const host = document.querySelector("[data-conversation-session]");
			const id = host === null ? null : host.getAttribute("data-conversation-session");
			return id === null || id === "" ? undefined : id;
		}

		/**
		 * 安全地取命令命名空间。
		 *
		 * cordis 对**未声明注入**的服务，属性访问（`ctx.remote`）会抛错而不是返回 undefined；
		 * 而 `ctx.get(name)` 是官方的"可选探测"入口，取不到只返回 undefined。
		 * 所以先用 ctx.get，再用属性访问兜底，两者都包在 try 里。
		 * @param ctx - 插件上下文。
		 * @returns 具备 execute 的 commands 命名空间，或 undefined。
		 */
		function resolveCommands(ctx) {
			const usable = (value) =>
				value !== undefined && value !== null && typeof value.execute === "function" ? value : undefined;
			try {
				if (typeof ctx.get === "function") {
					const remote = ctx.get("remote");
					const found = remote === undefined || remote === null ? undefined : usable(remote.commands);
					if (found !== undefined) return found;
				}
			} catch (ignored) {
				/* 继续用属性访问兜底 */
			}
			try {
				const remote = ctx.remote;
				return remote === undefined || remote === null ? undefined : usable(remote.commands);
			} catch (ignored) {
				return undefined;
			}
		}

		/**
		 * 执行一次上下文压缩：与手动输入 `/compact` 走同一条命令通道。
		 *
		 * 客户端对 `commands/execute` 存在"直接面"与"作用域面"两种调用形状：
		 *   直接面：(agentId, line, attachments, signal?)
		 *   作用域面：(line, attachments, signal?)      —— agentId 由调用方上下文注入
		 * 正常情况走直接面；若被判定为作用域面，参数会整体错位并抛异常，因此这里做一次回退重试。
		 *
		 * 任何一步失败都必须给出可见反馈（按钮文案 + 气泡里的原因），绝不静默返回。
		 * @param ctx - 插件上下文。
		 * @param button - 触发它的按钮，用于给出即时反馈。
		 */
		async function compactNow(ctx, button) {
			const label = button.textContent;
			try {
				const sessionId = currentSessionId();
				if (sessionId === undefined) {
					finish(button, label, "缺少会话");
					reportError(button, "找不到 [data-conversation-session]，无法确定当前会话");
					return { ok: false, reason: "no-session" };
				}
				const commands = resolveCommands(ctx);
				if (commands === undefined) {
					finish(button, label, "通道不可用");
					reportError(button, "取不到命令通道：ctx.get('remote') 与 ctx.remote 都没有 commands.execute");
					return { ok: false, reason: "no-remote" };
				}
				button.disabled = true;
				button.textContent = "压缩中…";
				clearError(button);
				const attempts = [
					() => commands.execute(sessionId, "/compact", []),
					() => commands.execute("/compact", [], new AbortController().signal)
				];
				let lastError;
				for (const attempt of attempts) {
					try {
						const result = await attempt();
						if (result !== undefined && result !== null && result.ok === false) {
							// 真正被后端拒绝（例如忙碌），换形状重试同样会失败，直接呈现原因。
							finish(button, label, "压缩不可用");
							reportError(button, describeFailure(result));
							return { ok: false, result };
						}
						finish(button, label, "已提交");
						return { ok: true, result };
					} catch (error) {
						lastError = error;
					}
				}
				finish(button, label, "压缩失败");
				reportError(button, describeError(lastError));
				if (typeof console !== "undefined") console.error(`[${PLUGIN_ID}] /compact failed`, lastError);
				return { ok: false, error: lastError };
			} catch (error) {
				// 兜底：任何未预期的异常也要变成可见反馈，而不是点了没反应。
				finish(button, label, "压缩失败");
				reportError(button, `未预期异常：${describeError(error)}`);
				if (typeof console !== "undefined") console.error(`[${PLUGIN_ID}] /compact crashed`, error);
				return { ok: false, error };
			}
		}

		/** 先给出结果文案，再在 1.5 秒后恢复按钮原样与可点状态。 */
		function finish(button, label, text) {
			button.textContent = text;
			window.setTimeout(() => {
				button.disabled = false;
				button.textContent = label;
			}, 1500);
		}

		/** 把失败原因落到气泡里（截图即可回传），并在控制台留一份完整对象。 */
		function reportError(button, message) {
			const panel = button.parentElement;
			if (panel === null || panel === undefined) return;
			const ERROR_ID = "az-compact-error";
			let box = panel.querySelector("#" + ERROR_ID);
			if (box === null) {
				box = document.createElement("div");
				box.id = ERROR_ID;
				box.className = "az-compact-err";
				panel.appendChild(box);
			}
			box.textContent = message.length > 180 ? `${message.slice(0, 180)}…` : message;
		}

		/** 清掉上一次的错误提示。 */
		function clearError(button) {
			const panel = button.parentElement;
			const box = panel === null || panel === undefined ? null : panel.querySelector("#az-compact-error");
			if (box !== null) box.remove();
		}

		/** 从 RemoteResult 的失败分支里取出可读原因。 */
		function describeFailure(result) {
			const error = result === undefined || result === null ? undefined : result.error;
			if (error === undefined) return "后端拒绝了这次压缩";
			return `${String(error.code)}: ${String(error.message)}`;
		}

		/** 把异常转成一行可读文本。 */
		function describeError(error) {
			if (error === undefined || error === null) return "未知错误";
			if (typeof error === "string") return error;
			const message = typeof error.message === "string" ? error.message : String(error);
			const code = error.code === undefined ? "" : `${String(error.code)}: `;
			return `${code}${message}`;
		}

		/** 把按钮挂到气泡面板末尾，并在面板重渲染后补回；返回清理函数。 */
		function installCompactButton(ctx) {
			const BUTTON_ID = "az-compact-context";
			let panelObserver = null;
			let observedPanel = null;

			const ensure = (panel) => {
				const existing = panel.querySelector("#" + BUTTON_ID);
				if (existing !== null) {
					if (panel.lastElementChild !== existing) panel.appendChild(existing);
					return;
				}
				const button = document.createElement("button");
				button.id = BUTTON_ID;
				button.type = "button";
				button.className = "az-compact-btn";
				button.textContent = "压缩上下文";
				button.title = "等价于在输入框输入 /compact：立即压缩较早的上下文历史";
				button.addEventListener("click", (event) => {
					event.preventDefault();
					event.stopPropagation();
					void compactNow(ctx, button);
				});
				panel.appendChild(button);
			};

			const sync = () => {
				const panel = findContextPanel();
				if (panel === null) return;
				if (panel !== observedPanel) {
					if (panelObserver !== null) panelObserver.disconnect();
					observedPanel = panel;
					panelObserver = new MutationObserver(() => ensure(panel));
					panelObserver.observe(panel, { childList: true });
				}
				ensure(panel);
			};

			const bodyObserver = new MutationObserver(sync);
			bodyObserver.observe(document.body, { childList: true });
			sync();

			return () => {
				bodyObserver.disconnect();
				if (panelObserver !== null) panelObserver.disconnect();
				const stale = document.getElementById(BUTTON_ID);
				if (stale !== null) stale.remove();
			};
		}

		/**
		 * 把这张样式表挂到文档上，生命周期跟随本插件（停用插件即自动摘掉）。
		 * @param ctx - 所属插件上下文。
		 */
		function apply(ctx) {
			if (typeof document === "undefined") return;
			ctx.effect(() => {
				const tag = document.createElement("style");
				tag.dataset.plugin = PLUGIN_ID;
				tag.dataset.pluginCss = `${PLUGIN_ID}/ui-theme-azure.css`;
				tag.textContent = CSS;
				document.head.appendChild(tag);
				return () => {
					tag.remove();
				};
			}, `${PLUGIN_ID}: ui theme stylesheet`);
			if (FEATURES.compactButton) {
				ctx.effect(() => installCompactButton(ctx), `${PLUGIN_ID}: compact context button`);
			}
		}

		/**
		 * 客户端服务注入 —— cordis 的可见性声明（不是激活时机那么"可选"）。
		 *
		 * 校验过的规则：cordis 对**未注入**的服务，属性访问（`ctx.remote`）会抛错，
		 * `ctx.get('remote')` 也取不到；所以必须把用到的服务逐个列出来。
		 * `remote` 与 `remote.commands` 是**两个独立的服务键**（后者是 api-remotes 挂载的命名空间），
		 * shipped 的 ui-commands 正是两个都注入：["inputTriggers","sessions","remote","remote.commands"]。
		 */
		exports.inject = ["remote", "remote.commands"];
		exports.apply = apply;
		/** 供离线验证使用的内部入口。 */
		exports.__test = { compactNow, currentSessionId, findContextPanel, resolveCommands };
		return module.exports;
	}
});
