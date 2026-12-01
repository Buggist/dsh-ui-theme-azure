/**
 * azure 主题组件的 host 半（node 侧）：纯 UI 组件，host 侧没有任何行为。
 *
 * 这个空的 apply 只是为了让组件能作为一条独立的 Loader 行出现，从而在
 * 【插件】页里拥有自己的开关；真正干活的是 exports["./client"] 发布的浏览器半。
 */

/** Host 插件主体 —— 空实现。 */
function apply() {}

export { apply };
