// WebGL2 辅助：着色器程序、渲染目标、uniform 缓存
export function createContext(canvas, opts = {}) {
  const gl = canvas.getContext('webgl2', {
    alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: false,
    preserveDrawingBuffer: !!opts.preserve, powerPreference: 'high-performance', desynchronized: false, ...opts.attrs,
  });
  if (!gl) throw new Error('当前环境不支持 WebGL2');
  const ext = {
    cbf: gl.getExtension('EXT_color_buffer_float'),
    cbhf: gl.getExtension('EXT_color_buffer_half_float'),
    flin: gl.getExtension('OES_texture_float_linear'),
    par: gl.getExtension('KHR_parallel_shader_compile'),
  };
  if (!ext.cbf && !ext.cbhf) throw new Error('GPU 不支持浮点渲染目标 (EXT_color_buffer_float)');
  return { gl, ext };
}

export class Program {
  constructor(gl, vs, fs, name = 'prog') {
    this.gl = gl; this.name = name;
    const compile = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(s);
        const lines = src.split('\n').map((l, i) => `${String(i + 1).padStart(4)}| ${l}`).join('\n');
        throw new Error(`[${name}] 着色器编译失败 (${type === gl.VERTEX_SHADER ? 'VS' : 'FS'}):\n${log}\n${lines.split('\n').slice(0, 400).join('\n')}`);
      }
      return s;
    };
    const p = gl.createProgram();
    const v = compile(gl.VERTEX_SHADER, vs); const f = compile(gl.FRAGMENT_SHADER, fs);
    gl.attachShader(p, v); gl.attachShader(p, f); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`[${name}] 链接失败: ${gl.getProgramInfoLog(p)}`);
    gl.deleteShader(v); gl.deleteShader(f);
    this.prog = p; this.locs = new Map();
  }
  use() { this.gl.useProgram(this.prog); return this; }
  loc(n) {
    let l = this.locs.get(n);
    if (l === undefined) { l = this.gl.getUniformLocation(this.prog, n); this.locs.set(n, l); }
    return l;
  }
  f(n, v) { const l = this.loc(n); if (l) this.gl.uniform1f(l, v); return this; }
  i(n, v) { const l = this.loc(n); if (l) this.gl.uniform1i(l, v); return this; }
  v2(n, a, b) { const l = this.loc(n); if (l) { if (Array.isArray(a)) this.gl.uniform2f(l, a[0], a[1]); else this.gl.uniform2f(l, a, b); } return this; }
  v3(n, a, b, c) { const l = this.loc(n); if (l) { if (Array.isArray(a)) this.gl.uniform3f(l, a[0], a[1], a[2]); else this.gl.uniform3f(l, a, b, c); } return this; }
  v4(n, a, b, c, d) { const l = this.loc(n); if (l) { if (Array.isArray(a)) this.gl.uniform4f(l, a[0], a[1], a[2], a[3]); else this.gl.uniform4f(l, a, b, c, d); } return this; }
  v4a(n, arr) { const l = this.loc(n + '[0]'); if (l) this.gl.uniform4fv(l, arr); return this; }
  tex(n, unit, tex, target) {
    const gl = this.gl; gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(target || gl.TEXTURE_2D, tex);
    const l = this.loc(n); if (l) gl.uniform1i(l, unit); return this;
  }
}

export class RenderTarget {
  constructor(gl, w, h, { format = 'rgba16f', filter = 'linear', wrap = 'clamp' } = {}) {
    this.gl = gl; this.w = w; this.h = h; this.format = format;
    this.tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    if (format === 'rgba16f') gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    else if (format === 'rgba32f') gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, w, h, 0, gl.RGBA, gl.FLOAT, null);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const f = filter === 'nearest' ? gl.NEAREST : gl.LINEAR;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
    const wr = wrap === 'repeat' ? gl.REPEAT : wrap === 'mirror' ? gl.MIRRORED_REPEAT : gl.CLAMP_TO_EDGE;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wr);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wr);
    this.fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.tex, 0);
    const st = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    if (st !== gl.FRAMEBUFFER_COMPLETE) throw new Error('帧缓冲不完整: 0x' + st.toString(16) + ' (' + format + ' ' + w + 'x' + h + ')');
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  bind() { const gl = this.gl; gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo); gl.viewport(0, 0, this.w, this.h); return this; }
  dispose() { this.gl.deleteTexture(this.tex); this.gl.deleteFramebuffer(this.fbo); }
}

export function makeTexture(gl, { filter = 'linear', wrap = 'clamp' } = {}) {
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  const f = filter === 'nearest' ? gl.NEAREST : gl.LINEAR;
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
  const w = wrap === 'repeat' ? gl.REPEAT : gl.CLAMP_TO_EDGE;
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, w);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, w);
  return t;
}
