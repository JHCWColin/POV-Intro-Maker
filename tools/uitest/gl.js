// 报告当前 WebGL2 实际使用的渲染器（用来验证 --software 是否真的切到软件渲染）
const c = document.createElement('canvas');
const gl = c.getContext('webgl2');
const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
await window.pov.invoke('test:done', { webgl2: !!gl, renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : '(no debug info)', version: gl ? gl.getParameter(gl.VERSION) : null });
