// 全部 GLSL 着色器（WebGL2 / GLSL ES 3.00）
const HEAD = `#version 300 es
precision highp float; precision highp int; precision highp sampler3D;
`;

export const VS_FULL = `#version 300 es
out vec2 vUv;
void main(){
  vec2 p = vec2(float((gl_VertexID<<1)&2), float(gl_VertexID&2));
  vUv = p;
  gl_Position = vec4(p*2.0-1.0, 0.0, 1.0);
}`;

const COMMON = `
float luma(vec3 c){ return dot(c, vec3(0.2126,0.7152,0.0722)); }
float h11(float x){ return fract(sin(x*127.1+13.7)*43758.5453123); }
float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453123); }
vec2 h22(vec2 p){ return vec2(h21(p), h21(p+vec2(19.19,7.77))); }
float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
  return mix(mix(h21(i),h21(i+vec2(1,0)),f.x), mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x), f.y); }
float fbm(vec2 p){ float a=0.5, s=0.0; for(int i=0;i<5;i++){ s+=a*vnoise(p); p=p*2.03+vec2(7.1,3.3); a*=0.5; } return s; }
const float PI = 3.14159265359;
`;

// =============== 镜头：解码帧 → 相机运动 → 调色（线性空间输出） ===============
export const FS_SHOT = HEAD + COMMON + `
in vec2 vUv; out vec4 oCol;
uniform int uMode;                       // 0: RGB 纹理  1: YUV 三平面
uniform sampler2D uT0, uT1, uT2;         // 当前帧
uniform sampler2D uU0, uU1, uU2;         // 混合用的下一帧
uniform float uBlend;
uniform float uAspectOut;
uniform vec2 uCover;
uniform vec2 uPivot;
uniform float uZoom, uRot, uLens;
uniform vec2 uPan;

// ---- 调色参数 ----
uniform float uEV, uContrast, uSat, uVib, uHue, uHi, uSh, uWh, uBl, uFade, uSharp;
uniform vec3 uWB, uLift, uGammaC, uGain, uSplitS, uSplitH, uFilt;
uniform float uSplitAmt, uSplitBal, uFiltAmt;
uniform int uFiltMode, uHasLut, uUseBands;
uniform sampler3D uLut;
uniform float uLutAmt, uLutSize;
uniform vec4 uBand[8];
uniform float uHazeAmt; uniform vec3 uHazeCol;

vec3 yuv2rgb(sampler2D ty, sampler2D tu, sampler2D tv, vec2 uv){
  float y = texture(ty, uv).r; float u = texture(tu, uv).r - 0.5; float v = texture(tv, uv).r - 0.5;
  y = (y - 16.0/255.0) * (255.0/219.0); u *= 255.0/224.0; v *= 255.0/224.0;
  return vec3(y + 1.5748*v, y - 0.1873*u - 0.4681*v, y + 1.8556*u);
}
vec3 sampleSrc(vec2 uv){
  vec3 c;
  if (uMode == 0) { c = texture(uT0, uv).rgb; if (uBlend > 0.001) c = mix(c, texture(uU0, uv).rgb, uBlend); }
  else { c = yuv2rgb(uT0, uT1, uT2, uv); if (uBlend > 0.001) c = mix(c, yuv2rgb(uU0, uU1, uU2, uv), uBlend); }
  return max(c, 0.0);
}
vec3 hsv2rgb(vec3 c){ vec3 p = abs(fract(c.xxx + vec3(1.0,2.0/3.0,1.0/3.0))*6.0 - 3.0); return c.z*mix(vec3(1.0), clamp(p-1.0,0.0,1.0), c.y); }
vec3 rgb2hsv(vec3 c){
  vec4 K = vec4(0.0,-1.0/3.0,2.0/3.0,-1.0);
  vec4 p = mix(vec4(c.bg,K.wz), vec4(c.gb,K.xy), step(c.b,c.g));
  vec4 q = mix(vec4(p.xyw,c.r), vec4(c.r,p.yzx), step(p.x,c.r));
  float d = q.x - min(q.w,q.y); float e = 1.0e-10;
  return vec3(abs(q.z + (q.w-q.y)/(6.0*d+e)), d/(q.x+e), q.x);
}
vec3 softlight(vec3 b, vec3 s){ return mix(2.0*b*s + b*b*(1.0-2.0*s), sqrt(b)*(2.0*s-1.0) + 2.0*b*(1.0-s), step(0.5, s)); }
vec3 overlay(vec3 b, vec3 s){ return mix(2.0*b*s, 1.0-2.0*(1.0-b)*(1.0-s), step(0.5, b)); }
// 保持明度的上色（Photoshop 的 SetLum / ClipColor）：颜色取自滤镜，明暗取自画面；越界时向明度收缩，不会出现荧光色
vec3 clipColor(vec3 c){ float l = luma(c); float n = min(min(c.r,c.g),c.b); float x = max(max(c.r,c.g),c.b);
  if (n < 0.0) c = l + (c - l) * l / max(l - n, 1e-5);
  if (x > 1.0) c = l + (c - l) * (1.0 - l) / max(x - l, 1e-5);
  return c; }
vec3 setLum(vec3 c, float l){ return clipColor(c + (l - luma(c))); }

vec3 grade(vec3 lin){
  vec3 c = lin * exp2(uEV) * uWB;
  vec3 g = pow(max(c, 0.0), vec3(1.0/2.2));
  float l = luma(g);
  // 影调：阴影/高光/白/黑
  float msh = 1.0 - smoothstep(0.0, 0.55, l);
  float mhi = smoothstep(0.45, 1.0, l);
  g += uSh * 0.30 * msh + uHi * 0.30 * mhi;
  g *= 1.0 + uWh * 0.25 * smoothstep(0.65, 1.0, l);
  g += uBl * 0.12 * (1.0 - smoothstep(0.0, 0.3, l));
  // 对比度（围绕中灰）
  g = (g - 0.45) * (1.0 + uContrast) + 0.45;
  // 色轮：lift / gamma / gain
  g = g * (1.0 + uGain) + uLift * 0.25;
  g = pow(max(g, 0.0), exp2(-uGammaC));
  // 褪色（抬黑）
  g = g + uFade * 0.12 * (1.0 - g);
  // 饱和度 / 自然饱和度
  float l2 = luma(g);
  float mx = max(g.r, max(g.g, g.b)); float mn = min(g.r, min(g.g, g.b));
  g = mix(vec3(l2), g, 1.0 + uSat + uVib * (1.0 - clamp((mx-mn)*1.4, 0.0, 1.0)));
  // 色相偏移
  if (abs(uHue) > 1e-4) {
    float cs = cos(uHue), sn = sin(uHue);
    mat3 m = mat3(0.299 + 0.701*cs + 0.168*sn, 0.587 - 0.587*cs + 0.330*sn, 0.114 - 0.114*cs - 0.497*sn,
                  0.299 - 0.299*cs - 0.328*sn, 0.587 + 0.413*cs + 0.035*sn, 0.114 - 0.114*cs + 0.292*sn,
                  0.299 - 0.300*cs + 1.250*sn, 0.587 - 0.588*cs - 1.050*sn, 0.114 + 0.886*cs - 0.203*sn);
    g = clamp(g * m, 0.0, 4.0);
  }
  // 色彩混合器（8 个色相带）
  if (uUseBands > 0) {
    vec3 hsv = rgb2hsv(clamp(g, 0.0, 1.0));
    float hh = hsv.x * 8.0; float dh = 0.0, ds = 0.0, dl = 0.0, wsum = 0.0;
    for (int i = 0; i < 8; i++) {
      float cen = float(i);
      float d = abs(hh - cen); d = min(d, 8.0 - d);
      float w = max(0.0, 1.0 - d / 1.0); w = w*w*(3.0-2.0*w);
      dh += uBand[i].x * w; ds += uBand[i].y * w; dl += uBand[i].z * w; wsum += w;
    }
    float sw = smoothstep(0.02, 0.25, hsv.y);
    hsv.x = fract(hsv.x + dh * sw);
    hsv.y = clamp(hsv.y * (1.0 + ds * sw), 0.0, 1.0);
    hsv.z = clamp(hsv.z * (1.0 + dl * sw * 0.6), 0.0, 4.0);
    g = hsv2rgb(hsv);
  }
  // 分离色调
  float l3 = luma(g);
  if (uSplitAmt > 0.001) {
    float k = smoothstep(0.15, 0.85, l3 + uSplitBal * 0.35);
    vec3 tint = mix(uSplitS, uSplitH, k);
    g = mix(g, softlight(clamp(g,0.0,1.0), tint), uSplitAmt);
  }
  // 滤镜色层
  if (uFiltAmt > 0.001) {
    vec3 cg = clamp(g, 0.0, 1.0); vec3 f = uFilt; vec3 r;
    if (uFiltMode == 0) r = softlight(cg, f);
    else if (uFiltMode == 1) r = cg * (f / max(max(f.r, f.g), max(f.b, 0.02)));
    else if (uFiltMode == 2) r = 1.0 - (1.0 - cg) * (1.0 - f);
    else if (uFiltMode == 3) r = setLum(f, luma(cg));
    else if (uFiltMode == 4) r = overlay(cg, f);
    else if (uFiltMode == 5) { float depth = clamp(0.35 + 1.2 * luma(f), 0.5, 1.12); r = setLum(f, clamp(luma(cg) * depth, 0.0, 1.0)); }   // 染色：滤镜颜色越深，整体越沉
    else r = f;
    g = mix(g, r, uFiltAmt);
  }
  // 雾化（提亮发白，通透感）
  if (uHazeAmt > 0.001) g = mix(g, uHazeCol, uHazeAmt * (1.0 - smoothstep(0.0, 1.0, luma(g))*0.6));
  // 3D LUT
  if (uHasLut > 0) {
    vec3 lc = clamp(g, 0.0, 1.0);
    vec3 uvw = lc * ((uLutSize - 1.0) / uLutSize) + 0.5 / uLutSize;
    g = mix(g, texture(uLut, uvw).rgb, uLutAmt);
  }
  return pow(max(g, 0.0), vec3(2.2));
}

void main(){
  // 相机映射
  vec2 p = (vUv - uPivot) * vec2(uAspectOut, 1.0);
  float cr = cos(uRot), sr = sin(uRot);
  p = vec2(cr*p.x - sr*p.y, sr*p.x + cr*p.y);
  float r2 = dot(p, p);
  p *= 1.0 + uLens * r2;
  p /= uZoom;
  p -= uPan;
  p += (uPivot - 0.5) * vec2(uAspectOut, 1.0);
  p.x /= uAspectOut;
  vec2 src = 0.5 + p * uCover;
  vec2 suv = vec2(src.x, 1.0 - src.y);
  vec3 c = sampleSrc(suv);
  if (uSharp > 0.001) {
    vec2 px = vec2(1.0/2688.0, 1.0/1512.0) * 1.2;
    vec3 bl = (sampleSrc(suv + vec2(px.x,0.0)) + sampleSrc(suv - vec2(px.x,0.0)) + sampleSrc(suv + vec2(0.0,px.y)) + sampleSrc(suv - vec2(0.0,px.y))) * 0.25;
    c += (c - bl) * uSharp;
  }
  // 进入线性空间
  c = pow(max(c, 0.0), vec3(2.2));
  c = grade(c);
  oCol = vec4(c, 1.0);
}
`;

// =============== 转场 ===============
export const FS_TRANS = HEAD + COMMON + `
in vec2 vUv; out vec4 oCol;
uniform sampler2D uA, uB;
uniform int uType;
uniform float uP, uAsp, uSeed, uPower;
uniform vec2 uDir, uCenter, uRes;
uniform vec3 uAccent;

vec3 sA(vec2 uv){ return texture(uA, uv).rgb; }
vec3 sB(vec2 uv){ return texture(uB, uv).rgb; }
float bellf(float p){ return sin(clamp(p,0.0,1.0)*PI); }
float eio(float x){ x = clamp(x,0.0,1.0); return x<0.5 ? 4.0*x*x*x : 1.0-pow(-2.0*x+2.0,3.0)*0.5; }
float eo(float x){ x = clamp(x,0.0,1.0); return 1.0 - pow(1.0-x, 3.0); }
float visf(float p){ return smoothstep(0.0,0.08,p) * (1.0 - smoothstep(0.9,1.0,p)); }

vec3 tr_dissolve(vec2 uv, float p){ return mix(sA(uv), sB(uv), smoothstep(0.0,1.0,p)); }

vec3 tr_flash(vec2 uv, float p){
  float k = smoothstep(0.40, 0.60, p);
  float zA = 1.0 + 0.10*eio(p*2.0), zB = 1.0 + 0.10*(1.0-eio(p*2.0-1.0));
  vec3 a = sA(vec2(0.5) + (uv-0.5)/zA);
  vec3 b = sB(vec2(0.5) + (uv-0.5)/(p<0.5?1.1:zB));
  vec3 c = mix(a, b, k);
  float f = exp(-pow((p-0.5)*4.4, 2.0));
  vec2 d = (uv-0.5)*vec2(uAsp,1.0); float r = length(d); float ang = atan(d.y, d.x);
  float rays = pow(abs(sin(ang*7.0 + uSeed*11.0)), 10.0) * exp(-r*2.0);
  c += uAccent * f * (0.55 + rays*1.7) * uPower + vec3(0.55) * pow(f, 4.0) * uPower;
  return c;
}

vec3 tr_whip(vec2 uv, float p){
  vec2 dir = normalize(uDir); vec2 ad = abs(dir);
  float e = eio(p); float blur = bellf(p) * 0.20;
  vec3 acc = vec3(0.0); const int N = 16;
  for (int i = 0; i < N; i++) {
    float s = float(i)/float(N-1) - 0.5;
    float ee = clamp(e + s*blur, 0.0, 1.0);
    vec2 uvA = uv + dir*ee; vec2 uvB = uv + dir*(ee - 1.0);
    float ca = dot(uvA, ad); float inA = step(0.0, ca) * step(ca, 1.0);
    acc += mix(sB(uvB), sA(uvA), inA);
  }
  vec3 c = acc / float(N);
  c += uAccent * bellf(p) * 0.10 * uPower;
  return c;
}

vec3 tr_zoom(vec2 uv, float p){
  vec2 c0 = vec2(0.5) + uCenter; float e = eio(p);
  float zA = 1.0 + e*1.15; float zB = 1.0 + (1.0-e)*0.95; float bl = bellf(p)*0.24;
  vec3 a = vec3(0.0), b = vec3(0.0); const int N = 14;
  for (int i = 0; i < N; i++) {
    float s = float(i)/float(N-1);
    a += sA(c0 + (uv-c0)/(zA*(1.0 - bl*s*0.5)));
    b += sB(c0 + (uv-c0)/(zB*(1.0 - bl*s*0.5)));
  }
  a /= float(N); b /= float(N);
  vec3 c = mix(a, b, smoothstep(0.38, 0.62, p));
  c += uAccent * bellf(p) * 0.35 * uPower;
  return c;
}

vec3 tr_glitch(vec2 uv, float p){
  float t = floor(p*16.0); float amt = bellf(p);
  float band = floor(uv.y*30.0);
  float rnd = h21(vec2(band, t));
  float on = step(0.52, h21(vec2(band+7.0, t)));
  float off = (rnd-0.5) * 0.28 * amt * on;
  float sel = step(0.5 + (h21(vec2(floor(uv.y*9.0), t))-0.5)*0.45, p);
  vec2 uvS = uv + vec2(off, 0.0);
  float sp = 0.014*amt;
  vec3 a = vec3(sA(uvS+vec2(sp,0.0)).r, sA(uvS).g, sA(uvS-vec2(sp,0.0)).b);
  vec3 b = vec3(sB(uvS+vec2(sp,0.0)).r, sB(uvS).g, sB(uvS-vec2(sp,0.0)).b);
  vec3 c = mix(a, b, sel);
  float blk = step(0.93, h21(floor(uv*vec2(14.0,9.0)) + t)) * amt;
  c = mix(c, c.bgr*1.4 + uAccent*0.3, blk*0.7);
  c *= 1.0 - 0.10*amt*sin(uv.y*uRes.y*1.6);
  c += uAccent * 0.10 * amt * uPower;
  return c;
}

vec3 tr_ring(vec2 uv, float p){
  vec2 c0 = vec2(0.5) + uCenter; vec2 d = (uv-c0)*vec2(uAsp,1.0); float r = length(d);
  float maxR = length(vec2(uAsp*0.5 + abs(uCenter.x*uAsp), 0.5 + abs(uCenter.y))) * 1.06;
  float R = eo(p) * maxR;
  float inside = smoothstep(R, R-0.004, r);
  float rim = exp(-pow((r-R)/0.016, 2.0)) * visf(p);
  vec2 dn = d / max(r, 1e-4);
  vec2 disp = dn * rim * 0.022 * vec2(1.0/uAsp, 1.0);
  vec2 uvB = c0 + (uv-c0)/(1.0 + (1.0-eo(p))*0.14);
  vec3 a = sA(uv + disp); vec3 b = sB(uvB - disp);
  vec3 c = mix(a, b, inside);
  c += (uAccent*rim*2.0 + vec3(1.0)*pow(rim,3.0)*0.8) * uPower;
  return c;
}

vec3 tr_sweep(vec2 uv, float p){
  vec2 dv = normalize(uDir); vec2 d = (uv-0.5)*vec2(uAsp,1.0);
  float L = abs(dv.x)*uAsp*0.5 + abs(dv.y)*0.5; float s = dot(d, dv); float e = eio(p);
  float front = mix(-L-0.14, L+0.14, e);
  float m = smoothstep(front-0.003, front+0.003, s);
  vec2 off = dv * vec2(1.0/uAsp, 1.0) * 0.05;
  vec3 a = sA(uv - off*e); vec3 b = sB(uv + off*(1.0-e));
  vec3 c = mix(b, a, m);
  float bar = exp(-pow((s-front)/0.011, 2.0)); float glow = exp(-abs(s-front)*7.0);
  c += (uAccent*(bar*2.8 + glow*0.5) + vec3(bar*1.5)) * visf(p) * uPower;
  return c;
}

vec3 tr_blinds(vec2 uv, float p){
  float n = 9.0; float cell = floor(uv.x*n); float f = fract(uv.x*n);
  float delay = cell/n*0.42; float pp = clamp((p - delay)/0.58, 0.0, 1.0); float e = eio(pp);
  float m = step(f, e);
  float edge = exp(-pow((f-e)/0.035, 2.0)) * step(0.001, e) * step(e, 0.999);
  vec3 c = mix(sA(uv), sB(uv), m);
  c += uAccent * edge * 0.9 * uPower;
  return c;
}

vec3 tr_halftone(vec2 uv, float p){
  float n = 34.0; vec2 g = vec2(uv.x*uAsp, uv.y)*n; vec2 gc = floor(g)+0.5; vec2 dd = g-gc; float rad = length(dd);
  float ph = (gc.x/(n*uAsp))*0.6 + (gc.y/n)*0.4;
  float local = clamp((p*1.5 - ph*0.5)/0.5, 0.0, 1.0);
  float R = eo(local) * 0.80; float m = smoothstep(R, R-0.12, rad);
  vec3 c = mix(sA(uv), sB(uv), m);
  float edge = smoothstep(0.07, 0.0, abs(rad-R)) * step(0.02, local) * step(local, 0.98);
  c += uAccent * edge * 0.8 * uPower;
  return c;
}

vec3 tr_noise(vec2 uv, float p){
  float n = fbm(uv*vec2(uAsp,1.0)*2.4 + uSeed*13.0); n = clamp((n-0.15)/0.7, 0.0, 1.0);
  float w = 0.08; float th = mix(-w, 1.0+w, p);
  float m = smoothstep(th-0.004, th+0.004, n);
  float edge = exp(-pow((n-th)/w*1.5, 2.0));
  vec3 c = mix(sB(uv), sA(uv), m);
  c += uAccent * edge * 1.4 * visf(p) * uPower + vec3(edge*edge)*0.5*visf(p);
  return c;
}

vec3 tr_split(vec2 uv, float p){
  float e = eio(p); float side = uv.y > 0.5 ? 1.0 : -1.0; float sg = uDir.x >= 0.0 ? 1.0 : -1.0;
  float blur = bellf(p) * 0.10; vec3 acc = vec3(0.0); const int N = 10;
  for (int i = 0; i < N; i++) {
    float s = float(i)/float(N-1) - 0.5; float ee = clamp(e + s*blur, 0.0, 1.0);
    vec2 uvA = vec2(uv.x - side*sg*ee, uv.y); float inA = step(0.0, uvA.x) * step(uvA.x, 1.0);
    vec2 uvB = vec2(0.5) + (uv-0.5)/(1.0 + (1.0-ee)*0.12);
    acc += mix(sB(uvB), sA(uvA), inA);
  }
  vec3 c = acc/float(N);
  c += uAccent * bellf(p) * 0.10 * uPower;
  return c;
}

vec3 tr_blur(vec2 uv, float p){
  float r = bellf(p)*0.022; vec3 a = vec3(0.0), b = vec3(0.0); const int N = 14;
  for (int i = 0; i < N; i++) {
    float ang = float(i)*2.39996; float rr = sqrt(float(i)/float(N))*r;
    vec2 o = vec2(cos(ang), sin(ang))*rr*vec2(1.0/uAsp, 1.0);
    a += sA(uv+o); b += sB(uv+o);
  }
  a /= float(N); b /= float(N);
  return mix(a, b, smoothstep(0.3, 0.7, p)) + uAccent*bellf(p)*0.08*uPower;
}

vec3 tr_lineopen(vec2 uv, float p){
  float e = eo(p); float h = e*0.5001; float y = abs(uv.y-0.5);
  float inside = smoothstep(h, h-0.0025, y);
  vec2 uvB = vec2(0.5) + (uv-0.5)/(1.0 + (1.0-e)*0.10);
  vec3 b = sB(uvB); vec3 a = sA(uv);
  float line = exp(-pow((y-h)/0.0035, 2.0)); float glow = exp(-abs(y-h)*16.0);
  float vis = 1.0 - smoothstep(0.75, 1.0, p);
  vec3 c = mix(a, b, inside);
  c += (uAccent*(line*2.4 + glow*0.55) + vec3(line*1.6)) * vis * uPower;
  return c;
}

vec3 tr_spin(vec2 uv, float p){
  float e = eio(p); float bl = bellf(p)*0.35; vec3 a = vec3(0.0), b = vec3(0.0); const int N = 12;
  for (int i = 0; i < N; i++) {
    float s = float(i)/float(N-1) - 0.5;
    float angA = (e + s*bl) * 0.55 * uSeed; float angB = (e - 1.0 + s*bl) * 0.55 * uSeed;
    vec2 d = (uv-0.5)*vec2(uAsp,1.0);
    float ca = cos(angA), sa = sin(angA), cb = cos(angB), sb = sin(angB);
    vec2 pa = vec2(ca*d.x - sa*d.y, sa*d.x + ca*d.y) / (1.0 + e*0.5);
    vec2 pb = vec2(cb*d.x - sb*d.y, sb*d.x + cb*d.y) / (1.0 + (1.0-e)*0.5);
    a += sA(vec2(pa.x/uAsp, pa.y) + 0.5); b += sB(vec2(pb.x/uAsp, pb.y) + 0.5);
  }
  a /= float(N); b /= float(N);
  return mix(a, b, smoothstep(0.35, 0.65, p)) + uAccent*bellf(p)*0.2*uPower;
}

void main(){
  vec2 uv = vUv; float p = clamp(uP, 0.0, 1.0); vec3 c;
  if (uType == 0) c = tr_dissolve(uv, p);
  else if (uType == 1) c = tr_flash(uv, p);
  else if (uType == 2) c = tr_whip(uv, p);
  else if (uType == 3) c = tr_zoom(uv, p);
  else if (uType == 4) c = tr_glitch(uv, p);
  else if (uType == 5) c = tr_ring(uv, p);
  else if (uType == 6) c = tr_sweep(uv, p);
  else if (uType == 7) c = tr_blinds(uv, p);
  else if (uType == 8) c = tr_halftone(uv, p);
  else if (uType == 9) c = tr_noise(uv, p);
  else if (uType == 10) c = tr_split(uv, p);
  else if (uType == 11) c = tr_blur(uv, p);
  else if (uType == 12) c = tr_lineopen(uv, p);
  else if (uType == 13) c = tr_spin(uv, p);
  else c = sB(uv);
  oCol = vec4(c, 1.0);
}
`;

// =============== 通用：拷贝 / 透明叠加 ===============
export const FS_BLIT = HEAD + `
in vec2 vUv; out vec4 oCol; uniform sampler2D uSrc; uniform float uGain;
void main(){ oCol = vec4(texture(uSrc, vUv).rgb * uGain, 1.0); }`;

// 把 2D 画布(sRGB, 预乘)作为自发光加到线性场景里（让亮色文字产生辉光）
export const FS_GFXGLOW = HEAD + `
in vec2 vUv; out vec4 oCol; uniform sampler2D uGfx; uniform float uGain;
void main(){
  vec4 g = texture(uGfx, vec2(vUv.x, 1.0 - vUv.y));
  vec3 lin = pow(max(g.rgb, 0.0), vec3(2.2));
  oCol = vec4(lin * uGain, 0.0);
}`;

export const FS_SOLID = HEAD + `
in vec2 vUv; out vec4 oCol; uniform vec4 uColor;
void main(){ oCol = uColor; }`;

// =============== Bloom（双重滤波） ===============
export const FS_PRE = HEAD + `
in vec2 vUv; out vec4 oCol; uniform sampler2D uSrc; uniform vec2 uTexel;
void main(){
  vec3 c = texture(uSrc, vUv + vec2(-1.0,-1.0)*uTexel).rgb + texture(uSrc, vUv + vec2(1.0,-1.0)*uTexel).rgb
         + texture(uSrc, vUv + vec2(-1.0, 1.0)*uTexel).rgb + texture(uSrc, vUv + vec2(1.0, 1.0)*uTexel).rgb;
  oCol = vec4(c*0.25, 1.0);
}`;
export const FS_THRESH = HEAD + `
in vec2 vUv; out vec4 oCol; uniform sampler2D uSrc; uniform float uThresh, uKnee;
void main(){
  vec3 c = texture(uSrc, vUv).rgb;
  float br = max(c.r, max(c.g, c.b));
  float soft = clamp(br - uThresh + uKnee, 0.0, 2.0*uKnee); soft = soft*soft/(4.0*uKnee + 1e-4);
  float contrib = max(soft, br - uThresh) / max(br, 1e-4);
  oCol = vec4(c*contrib, 1.0);
}`;
export const FS_DOWN = HEAD + `
in vec2 vUv; out vec4 oCol; uniform sampler2D uSrc; uniform vec2 uTexel;
void main(){
  vec3 c = texture(uSrc, vUv).rgb*4.0;
  c += texture(uSrc, vUv + vec2(-1.0,-1.0)*uTexel).rgb; c += texture(uSrc, vUv + vec2(1.0,-1.0)*uTexel).rgb;
  c += texture(uSrc, vUv + vec2(-1.0, 1.0)*uTexel).rgb; c += texture(uSrc, vUv + vec2(1.0, 1.0)*uTexel).rgb;
  oCol = vec4(c/8.0, 1.0);
}`;
export const FS_UP = HEAD + `
in vec2 vUv; out vec4 oCol; uniform sampler2D uSrc, uBase; uniform vec2 uTexel; uniform float uW;
void main(){
  vec2 h = uTexel;
  vec3 s = texture(uSrc, vUv + vec2(-h.x*2.0, 0.0)).rgb;
  s += texture(uSrc, vUv + vec2(-h.x, h.y)).rgb*2.0; s += texture(uSrc, vUv + vec2(0.0, h.y*2.0)).rgb;
  s += texture(uSrc, vUv + vec2(h.x, h.y)).rgb*2.0; s += texture(uSrc, vUv + vec2(h.x*2.0, 0.0)).rgb;
  s += texture(uSrc, vUv + vec2(h.x, -h.y)).rgb*2.0; s += texture(uSrc, vUv + vec2(0.0, -h.y*2.0)).rgb;
  s += texture(uSrc, vUv + vec2(-h.x, -h.y)).rgb*2.0;
  oCol = vec4(texture(uBase, vUv).rgb + s/12.0*uW, 1.0);
}`;
export const FS_STREAK = HEAD + `
in vec2 vUv; out vec4 oCol; uniform sampler2D uSrc; uniform vec2 uTexel; uniform float uSpacing, uFall;
void main(){
  vec3 s = vec3(0.0); float ws = 0.0;
  for (int i = -20; i <= 20; i++) {
    float fi = float(i); float w = exp(-abs(fi)*uFall);
    s += texture(uSrc, vUv + vec2(fi*uSpacing*uTexel.x, 0.0)).rgb * w; ws += w;
  }
  oCol = vec4(s/ws, 1.0);
}`;

// =============== 粒子 ===============
export const VS_PART = `#version 300 es
precision highp float;
layout(location=0) in vec4 aSeed;
uniform float uTime, uKind, uSize, uSpeed, uSeedOff, uGate;
uniform vec2 uRes;
uniform vec4 uP0, uP1;
uniform sampler2D uGateTex;
out vec2 vQ; out vec4 vD; out float vA;
const float PI = 3.14159265;
float hh(float x){ return fract(sin(x*127.1 + uSeedOff)*43758.5453); }
void main(){
  vec2 q = vec2((gl_VertexID & 1) == 0 ? -1.0 : 1.0, (gl_VertexID & 2) == 0 ? -1.0 : 1.0);
  vQ = q; vD = vec4(0.0);
  float asp = uRes.x / uRes.y;
  vec2 pos = vec2(0.5); float size = 0.01; float rot = 0.0; float a = 1.0; vec2 stretch = vec2(1.0);
  int kind = int(uKind + 0.5);
  if (kind == 0) { // 光斑 bokeh
    float life = fract(aSeed.x + uTime*(0.020 + aSeed.y*0.030)*uSpeed);
    pos = vec2(aSeed.z + 0.04*sin(uTime*0.4 + aSeed.x*30.0), life*1.3 - 0.15);
    size = (0.012 + aSeed.y*aSeed.y*0.075) * uSize;
    a = smoothstep(0.0, 0.2, life) * smoothstep(1.0, 0.75, life) * (0.25 + 0.75*aSeed.w);
    vD.x = aSeed.w;
  } else if (kind == 1) { // 星芒
    float rate = (0.30 + aSeed.y*0.5) * uSpeed; float tt = uTime*rate + aSeed.x*10.0;
    float cyc = floor(tt); float ph = fract(tt);
    pos = vec2(hh(aSeed.z*91.0 + cyc*7.1), hh(aSeed.w*57.0 + cyc*3.7));
    float env = pow(sin(ph*PI), 3.0);
    size = (0.007 + aSeed.y*0.018) * uSize * (0.55 + 0.45*env);
    rot = ph*1.2 + aSeed.x*6.28; a = env; vD.x = aSeed.w;
    if (uGate > 0.0) {
      float L = 0.0; vec2 o = vec2(0.012);
      vec3 s0 = textureLod(uGateTex, pos, 0.0).rgb + textureLod(uGateTex, pos + vec2(o.x, o.y), 0.0).rgb
              + textureLod(uGateTex, pos - vec2(o.x, o.y), 0.0).rgb + textureLod(uGateTex, pos + vec2(o.x, -o.y), 0.0).rgb;
      L = dot(s0*0.25, vec3(0.2126,0.7152,0.0722));
      a *= mix(1.0, smoothstep(0.30, 1.0, L), uGate);
    }
  } else if (kind == 2) { // 花瓣
    float spd = (0.16 + aSeed.y*0.26) * uSpeed;
    float t = uTime*spd + aSeed.x*3.0;
    vec2 wind = uP0.xy;
    pos = vec2(fract(aSeed.z + t*wind.x*1.0), fract(aSeed.w + t*wind.y));
    pos.x += 0.035*sin(uTime*1.3 + aSeed.x*20.0); pos.y += 0.025*cos(uTime*1.7 + aSeed.y*20.0);
    float edge = smoothstep(0.0, 0.06, pos.x) * smoothstep(1.0, 0.94, pos.x) * smoothstep(0.0, 0.06, pos.y) * smoothstep(1.0, 0.94, pos.y);
    size = (0.010 + aSeed.y*0.022) * uSize;
    rot = uTime*(0.5 + aSeed.y*1.6) + aSeed.x*6.28;
    float flip = cos(uTime*(1.0 + aSeed.z)*1.9 + aSeed.w*6.28);
    stretch = vec2(1.0, max(0.18, abs(flip)));
    vD = vec4(flip, aSeed.w, aSeed.y, 0.0);
    a = edge * (0.55 + 0.45*aSeed.w);
  } else if (kind == 3) { // 尘埃
    float life = fract(aSeed.x + uTime*0.006*uSpeed*(0.4 + aSeed.y));
    pos = vec2(fract(aSeed.z + uTime*0.004*uSpeed*(aSeed.w - 0.5)*4.0 + 0.02*sin(uTime*0.7 + aSeed.x*40.0)), fract(aSeed.w + life));
    size = (0.0016 + aSeed.y*0.0035) * uSize;
    a = (0.35 + 0.65*abs(sin(uTime*(0.5 + aSeed.x*2.0) + aSeed.y*30.0)));
  } else if (kind == 4) { // 速度线
    float dir = uP0.x >= 0.0 ? 1.0 : -1.0;
    float sp = (0.9 + aSeed.y*1.9) * uSpeed;
    float x = fract(aSeed.x - dir*uTime*sp*0.55);
    pos = vec2(x, aSeed.z*0.9 + 0.05);
    size = (0.0010 + aSeed.w*0.0022) * uSize;
    stretch = vec2((0.05 + aSeed.y*0.28) / size, 1.0);
    a = 0.3 + 0.7*aSeed.w;
  } else { // 5: 爆发火花
    float age = uTime - uP0.z; float life = 0.7 + aSeed.w*0.9; float k = age / life;
    a = (age < 0.0 || k > 1.0) ? 0.0 : (1.0 - k)*(1.0 - k);
    float ang = aSeed.x*6.2831853; vec2 dir = vec2(cos(ang), sin(ang));
    float spd = (0.20 + aSeed.y*0.95) * uP1.x;
    float dist = spd * (1.0 - exp(-max(age,0.0)*3.0)) / 3.0;
    pos = uP0.xy + dir * dist * vec2(1.0/asp, 1.0) + vec2(0.0, -0.04*k*k*uP1.y);
    rot = ang; size = (0.0035 + aSeed.z*0.009) * uSize * (1.0 - k*0.7);
    stretch = vec2(1.0 + spd*exp(-max(age,0.0)*3.0)*7.0, 1.0);
    vD.x = aSeed.w;
  }
  vA = a;
  vec2 off = q * size * stretch;
  float c = cos(rot), s = sin(rot);
  off = vec2(c*off.x - s*off.y, s*off.x + c*off.y);
  off.x /= asp;
  gl_Position = vec4((pos + off)*2.0 - 1.0, 0.0, 1.0);
}`;

export const FS_PART = HEAD + `
const float PI = 3.14159265359;
in vec2 vQ; in vec4 vD; in float vA; out vec4 oCol;
uniform float uKind, uAlpha; uniform vec3 uColor, uColor2;
void main(){
  int kind = int(uKind + 0.5); vec2 q = vQ; float d = length(q); vec3 col = uColor; float alpha = 0.0; float premulA = 0.0;
  if (kind == 0) {
    float disc = smoothstep(1.0, 0.82, d); float rim = smoothstep(0.62, 0.98, d) * 0.45;
    alpha = disc * (0.34 + 0.30*(1.0 - d) + rim) * 0.5; col = mix(uColor, uColor2, vD.x);
  } else if (kind == 1) {
    float core = exp(-d*d*16.0);
    float cx = pow(max(0.0, 1.0 - abs(q.x)), 14.0) * exp(-abs(q.y)*16.0);
    float cy = pow(max(0.0, 1.0 - abs(q.y)), 14.0) * exp(-abs(q.x)*16.0);
    alpha = core*0.9 + (cx + cy)*1.3; col = mix(uColor, uColor2, vD.x*0.7);
  } else if (kind == 2) {
    // 花瓣：一端尖、一端圆润的卵形，渐变 + 叶脉 + 半透明
    float u = clamp(q.x*0.5 + 0.5, 0.0, 1.0);
    float hw = 0.64 * pow(max(sin(PI*u), 0.0), 0.62) * (0.62 + 0.62*u);
    float body = smoothstep(hw, hw - 0.20, abs(q.y)) * step(0.0, hw);
    float notch = 1.0 - 0.55*exp(-pow((u - 0.985)*14.0, 2.0))*step(abs(q.y), 0.22);
    body *= notch;
    float vein = smoothstep(0.045, 0.0, abs(q.y)) * 0.20 * (1.0 - u);
    vec3 pc = mix(uColor2, uColor, smoothstep(0.0, 1.0, u));
    pc = mix(pc, vec3(1.0), 0.25 + 0.35*abs(vD.x));
    pc *= 0.82 + 0.18*abs(vD.x) + vein;
    premulA = body * vA * uAlpha * (0.62 + 0.30*abs(vD.x)); col = pc; alpha = 0.0;
    oCol = vec4(col*premulA, premulA); return;
  } else if (kind == 3) {
    alpha = exp(-d*d*3.5) * 0.7;
  } else if (kind == 4) {
    alpha = exp(-q.y*q.y*10.0) * smoothstep(1.0, 0.0, abs(q.x)) * 0.8;
  } else {
    alpha = exp(-q.y*q.y*6.0) * smoothstep(1.0, 0.1, abs(q.x)) * 1.2; col = mix(uColor, uColor2, vD.x);
  }
  oCol = vec4(col * alpha * vA * uAlpha, 0.0);
}`;

// =============== 合成输出 ===============
export const FS_COMP = HEAD + COMMON + `
in vec2 vUv; out vec4 oCol;
uniform sampler2D uScene, uBloom, uStreak, uStreak2, uGfx, uBlurBg;
uniform float uAsp, uFlip, uBloomI, uStreakI, uAberr, uVig, uGrain, uTime, uExposure, uFlash, uFadeA, uGfxOn, uSat, uContrast, uLeak;
uniform vec3 uBloomTint, uStreakTint, uFlashColor, uFadeColor, uLeakColor;
uniform vec2 uRes, uLeakPos;
uniform int uGlassN;
uniform vec4 uGlassRect[8]; uniform vec4 uGlassTint[8]; uniform vec4 uGlassP[8];

float sdRoundBox(vec2 p, vec2 b, float r){ vec2 q = abs(p) - b + r; return length(max(q,0.0)) + min(max(q.x,q.y),0.0) - r; }
vec3 shoulder(vec3 x){
  vec3 t = (x - 0.8) / 0.2;
  vec3 hi = 0.8 + 0.2 * (1.0 - exp(-max(t, 0.0)));
  return mix(x, hi, step(0.8, x));
}

void main(){
  vec2 uv = vUv; if (uFlip > 0.5) uv.y = 1.0 - uv.y;
  vec2 d = uv - 0.5; vec2 da = d * vec2(uAsp, 1.0); float r2 = dot(da, da);
  vec2 ab = d * uAberr * r2 * 0.022;
  vec3 col;
  col.r = texture(uScene, uv + ab).r; col.g = texture(uScene, uv).g; col.b = texture(uScene, uv - ab).b;
  // 辉光 + 变形宽银幕拉丝
  col += texture(uBloom, uv).rgb * uBloomTint * uBloomI;
  col += (texture(uStreak, uv).rgb + texture(uStreak2, uv).rgb) * uStreakTint * uStreakI;
  // 漏光
  if (uLeak > 0.001) {
    vec2 lp = (uv - uLeakPos) * vec2(uAsp, 1.0);
    float lk = exp(-dot(lp, lp) * 2.2) + 0.35*exp(-length(lp)*1.4);
    col += uLeakColor * lk * uLeak;
  }
  // 毛玻璃面板
  vec2 uvi = vec2(uv.x, 1.0 - uv.y);
  for (int i = 0; i < 8; i++) {
    if (i >= uGlassN) break;
    vec2 c = uGlassRect[i].xy; vec2 hs = uGlassRect[i].zw * vec2(uAsp, 1.0);
    vec2 q = (uvi - c) * vec2(uAsp, 1.0);
    float rad = uGlassP[i].x; float sd = sdRoundBox(q, hs, min(rad, min(hs.x, hs.y)));
    float inside = smoothstep(0.0015, -0.0015, sd) * uGlassP[i].z;
    float shadow = smoothstep(0.045, 0.0, sd) * (1.0 - inside) * 0.30 * uGlassP[i].z;
    col *= 1.0 - shadow;
    vec3 bg = texture(uBlurBg, uv).rgb;
    vec3 gl = mix(bg, pow(uGlassTint[i].rgb, vec3(2.2)), uGlassTint[i].a);
    col = mix(col, gl, inside);
    float rim = smoothstep(0.0035, 0.0, abs(sd)) * uGlassP[i].z;
    float dirk = 0.5 + 0.5*dot(normalize(q + 1e-4), normalize(vec2(-1.0, -0.8)));
    col += pow(vec3(uGlassP[i].y), vec3(2.2)) * rim * (0.25 + 0.75*dirk) * 0.9;
  }
  // 曝光 / 闪白 / 暗角
  col = col * exp2(uExposure) + uFlashColor * uFlash;
  float vig = 1.0 - uVig * smoothstep(0.30, 1.05, length(da * 1.12));
  col *= vig;
  col = shoulder(col);
  vec3 g = pow(max(col, 0.0), vec3(1.0/2.2));
  // 画面级饱和 / 对比
  float lg = luma(g); g = mix(vec3(lg), g, 1.0 + uSat); g = (g - 0.45) * (1.0 + uContrast) + 0.45;
  // 2D 图形层（预乘 alpha，sRGB 空间）
  vec4 gf = texture(uGfx, vec2(uv.x, 1.0 - uv.y));
  g = g * (1.0 - gf.a * uGfxOn) + gf.rgb * uGfxOn;
  g = mix(g, uFadeColor, uFadeA);
  // 胶片颗粒 + 三角分布抖动
  vec2 fc = gl_FragCoord.xy; float ft = fract(uTime*0.713);
  float n1 = h21(fc + ft*vec2(113.0, 57.0)); float n2 = h21(fc*1.37 + ft*vec2(31.0, 97.0) + 11.0);
  float grain = (n1 - 0.5) * uGrain * 0.07 * (0.35 + 0.65*(1.0 - luma(g)));
  g += grain + (n1 + n2 - 1.0) / 255.0;
  oCol = vec4(clamp(g, 0.0, 1.0), 1.0);
}`;
