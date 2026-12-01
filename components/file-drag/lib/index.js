/**
 * file-drag 组件的 host 半（node 侧）：纯浏览器行为，host 侧没有任何逻辑。
 *
 * 这个空的 apply 只是为了让组件能作为一条独立的 Loader 行出现，从而在【插件】页里
 * 拥有自己的开关；真正干活的是 exports["./client"] 发布的浏览器半。
 *
 * 分类上属于「桌面增强」而不是「UI 主题」：它只在桌面壳里生效，
 * 依赖 tools/patch-desktop.mjs 补进去的 preload 桥 __DSH_DRAG_OUT__。
 */

/** Host 插件主体 —— 空实现。 */
function apply() {}

export { apply };
