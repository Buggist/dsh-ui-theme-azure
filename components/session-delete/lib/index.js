/**
 * session-delete 组件的 host 半（node 侧）：纯浏览器行为，host 侧没有任何逻辑。
 *
 * 这个空的 apply 只是为了让组件能作为一条独立的 Loader 行出现，从而在
 * 【插件】页里拥有自己的开关；真正干活的是 exports["./client"] 发布的浏览器半。
 *
 * 真正的文件删除不在宿主插件里，而是靠 tools/patch-desktop.mjs 打进 app.asar 主进程的
 * IPC 通道（`window.__DSH_SESSION_DELETE__`）——渲染进程拿不到文件系统权限。
 * 分类上它属于「桌面增强」：关掉它，会话行恢复原样（归档按钮重新出现）。
 */

/** Host 插件主体 —— 空实现。 */
function apply() {}

export { apply };