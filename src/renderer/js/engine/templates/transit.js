// 循线：以同一条基线为轴，字从线上升起、站名从线下展开，整组沿弧线让出画面。
import { anim, clamp, ease, lerp, rgba, smoothstep } from '../util.js';
import { has } from '../../project.js';
import { routeSegments } from './routes.js';

const shadow = { c: 'rgba(0,12,24,.72)', b: 14, y: 3 };
const join = (...items) => items.filter(has).join('  ·  ');

// 用同一把尺测量、绘制。长站名优先换行，单行仍放不下时再缩小。
function fit(g, text, font, width) {
  const scale = Math.min(1, width / Math.max(1, g.measure(text, font)));
  return { ...font, size: font.size * scale, tracking: (font.tracking || 0) * scale };
}

function mask(c, x, y, w, h, draw) {
  c.save(); c.beginPath(); c.rect(x, y, w, h); c.clip(); draw(); c.restore();
}

// 车辆、音乐各占一个乐段；同一作者的多个署名合并。
function credits(info) {
  const vehicle = [ ['车型', info.model], ['车牌', info.plate], ['车号', info.fleetNo], ['运营', info.company],
    ...(info.extra || []).filter(Boolean).map(e => [e.zh || e.k, e.v]) ].filter(([, v]) => has(v));
  const roles = new Map();
  for (const [role, name] of [['作词', info.lyricist], ['作曲', info.composer], ['编曲', info.arranger], ['演唱', info.vocal]]) {
    if (has(name)) roles.set(name.trim(), [...(roles.get(name.trim()) || []), role]);
  }
  const music = [];
  if (has(info.songTitle) || has(info.songArtist)) music.push([info.songTitle || info.songArtist, info.songTitle && info.songArtist]);
  const names = [...roles].map(([name, labels]) => `${labels.join('·')}  ${name}`);
  if (has(info.album)) names.push(`专辑  ${info.album}`);
  for (let i = 0; i < names.length; i += 2) music.push(names.slice(i, i + 2));
  // 资料较多时两项一页，避免快切时读不清。
  const items = [];
  if (vehicle.length > 3) {
    for (let i = 0; i < vehicle.length; i += 2) items.push(vehicle.slice(i, i + 2).map(([k, v]) => k ? `${k}  ${v}` : v));
  } else {
    for (const [label, value] of vehicle) items.push([value, label]);
  }
  return { items, music };
}

export function createTransit({ project, assets, scene }) {
  const { info, theme } = project; const F = theme.fonts;
  const { grid } = assets; const beat = grid.spb; const D = scene.duration;
  // 乐段吸附到小节。极短片头 / 首拍在片尾时限制偏移，优先保证线路可读。
  function cue(fraction) {
    const target = D * fraction;
    const snapped = grid.beatTime(Math.round(grid.beatAt(target) / grid.bpbar) * grid.bpbar);
    return Math.abs(snapped - target) < D * 0.035 ? snapped : target;
  }
  const start = D < 4 ? 0 : cue(0.115);
  const finish = cue(0.86);
  const segments = routeSegments(info, scene).map(s => ({ ...s, t0: Math.max(start, s.t0) }))
    .filter(s => s.tag && s.t1 - s.t0 >= Math.min(0.72, D * 0.25));
  const series = has(info.series) ? info.series.trim() : 'POV';
  const opener = join(info.city, info.location, info.date);
  const closer = join(info.tagline, has(info.shooter) && `拍摄  ${info.shooter}`);
  const { items, music } = credits(info);
  const pages = [];
  function chapter(rows, a, b, isMusic) {
    if (!rows.length) return;
    const span = (b - a) / rows.length;
    const boundary = i => {
      if (!i || i === rows.length) return i ? b : a;
      const target = a + i * span;
      const snapped = grid.snap(target);
      return Math.abs(snapped - target) < span * 0.2 ? snapped : target;
    };
    rows.forEach(([main, sub], i) => pages.push({ main, sub, isMusic, a: boundary(i), b: boundary(i + 1) }));
  }
  const mid = cue(0.54);
  chapter(items, cue(0.29), music.length ? mid : cue(0.68), false);
  chapter(music, items.length ? mid : cue(0.46), cue(0.79), true);

  // 标题与线路号共用的字轨。分字错峰，出场时倒序沉回遮罩；不依赖上一帧。
  function headline(g, text, suffix, seriesMode, width, dock, enter, exit, color) {
    const o = seriesMode ? { family: F.label, weight: 700, size: 188, tracking: 30 }
      : { family: F.number, weight: F.numberWeight, italic: F.numberItalic, size: 320, tracking: 4 };
    const so = { family: F.cn, weight: 700, size: 82 };
    const run = g.glyphs(text, o);
    const total = run.width + (suffix ? 32 + g.measure(suffix, so) : 0);
    const scale = Math.min(width / (total + o.size * 0.12), lerp(1, 0.46, dock));
    const c = g.ctx; c.save(); c.scale(scale, scale);
    c.translate(-total * 0.5 * (1 - dock), 0);
    const glyphs = run.list;
    if (suffix) glyphs.push({ ch: suffix, x: run.width + 32, suffix: true });
    mask(c, -total - 100, -460, total * 2 + 200, 460, () => {
      glyphs.forEach((glyph, i) => {
        const offset = i / Math.max(1, glyphs.length - 1);
        const rise = anim(enter, offset * 0.38, 0.62, ease.outQuart);
        const sink = anim(exit, (1 - offset) * 0.28, 0.72, ease.inCubic);
        const style = glyph.suffix ? so : o;
        const y = -o.size * 0.135 + (1 - rise + sink) * o.size * 1.25;
        const x = glyph.x + (offset - 0.5) * o.size * 0.22 * (1 - rise);
        g.text(glyph.ch, x, y, { ...style, tracking: 0, shadow, fill: glyph.suffix ? color : '#fff' });
      });
    });
    c.restore();
    return total * scale;
  }

  function stations(g, tag, width, dock, progress, exit, pal) {
    const { from, to, via, bidir } = tag;
    const left = from || (to ? `开往  ${to}` : ''); const right = from && to;
    const font = { family: F.cn, weight: 700, size: lerp(54, 42, dock), shadow };
    const arrow = font.size * 2.3;
    const natural = g.measure(left, font) + (right ? arrow + g.measure(right, font) : 0);
    // 按停靠后的可用宽度决定整段行数，避免动画途中突然换行。
    const small = { ...font, size: 42 };
    const stack = right && g.measure(left, small) + g.measure(right, small) + 42 * 2.3 > Math.min(width, 880) * 1.13;
    const scale = Math.min(1, width / Math.max(1, natural));
    const size = stack ? 34 : font.size * scale;
    const len = natural * scale;
    const x = -len * 0.5 * (1 - dock);
    const c = g.ctx;
    function reveal(text, X, y, style, delay) {
      const p = anim(progress, delay, 0.58, ease.outCubic);
      if (!text || !p) return;
      mask(c, -width, y - style.size * 1.1, width * 2.2, style.size * 1.52, () => {
        g.text(text, X, y - (1 - p) * style.size * 1.5, { ...style, alpha: p * (1 - exit) });
      });
    }
    const base = size + lerp(24, 16, dock);
    const style = { ...font, size };
    if (stack) {
      const line = (text, y, delay) => {
        const o = fit(g, text, style, width);
        reveal(text, -(1 - dock) * g.measure(text, o) / 2, y, o, delay);
      };
      line(`${bidir ? '往返' : '起点'}  ${left}`, base, 0);
      line(`${bidir ? '往返' : '终点'}  ${right}`, base + 46, 0.22);
    } else if (left) {
      reveal(left, x, base, style, 0);
      if (right) {
        const p = anim(progress, 0.12, 0.48, ease.inOutCubic) * (1 - exit);
        const ax = x + g.measure(left, style) + size * 0.48; const ay = base - size * 0.38;
        const end = ax + size * 1.34 * p;
        const head = (xx, dir) => {
          for (const sign of [-1, 1]) g.line(xx, ay, xx - dir * size * 0.24 * p, ay + sign * size * 0.21 * p, pal.accent, size * 0.086);
        };
        if (p > 0) { g.line(ax, ay, end, ay, pal.accent, size * 0.086); head(end, 1); if (bidir) head(ax, -1); }
        reveal(right, ax + size * 1.82, base, style, 0.28);
      }
    }
    if (has(via)) {
      const text = `途经  ${via}`;
      const o = fit(g, text, { ...font, size: 27, weight: 500, fill: pal.pale }, width);
      reveal(text, -(1 - dock) * g.measure(text, o) / 2, (left ? base : 0) + (stack ? 46 : 0) + 44, o, 0.42);
    }
  }

  function title(f, a, b, tag, hero, subtitle) {
    const { g, t, dw, pal } = f; const c = g.ctx;
    const hold = b - a; const step = Math.min(hold * 0.24, clamp(beat, 0.28, 0.55));
    const enter = clamp((t - a) / (step * 1.65));
    const exit = clamp(1 - (b - t) / step);
    const finale = tag && b === D && D >= 6 ? anim(t, finish, step * 2, ease.inOutCubic) : 0;
    // 短主镜头只做完整的居中入退场，不在读站名时强行缩放。
    const travel = hold >= step * 7 ? anim(t, a + step * 4, step * 2.2, ease.inOutCubic) : 0;
    const dock = tag ? (hero ? travel : 1) * (1 - finale) : 0;
    const margin = Math.min(dw * 0.068, 124);
    const width = Math.min(dw - margin * 2, lerp(1280, 880, dock));
    const text = tag ? tag.number : series;
    const y = lerp(text ? (tag ? 608 : 580) : 484, 844, dock);
    const x = lerp(dw / 2, margin, dock);
    const alpha = smoothstep(0, 0.32, enter) * (1 - smoothstep(0.56, 1, exit));
    c.save(); c.globalAlpha *= alpha;
    const darkness = (theme.scrim ?? 0.45) * 0.95;
    c.fillStyle = g.rad(x, y - 62, 0, Math.max(660, width * 0.93), [[0, rgba('#071422', darkness)], [1, rgba('#071422', 0)]]);
    c.fillRect(0, 0, dw, f.dh);
    c.translate(x, y - 58 * dock * (1 - dock) * 4);
    const titleWidth = text ? headline(g, text, tag?.suffix, !tag, width, dock, enter, exit, pal.accent) : 0;
    const length = Math.min(width, Math.max(152, titleWidth));
    const edge = -length * (1 - dock) / 2;
    const draw = anim(enter, 0, 0.55, ease.outCubic);
    const retract = ease.inOutCubic(exit);
    const thickness = lerp(7, 5, dock);
    g.line(edge + length * retract, 0, edge + length * draw, 0, pal.accent, thickness);
    // 停靠后基线变成进度条。每一拍先快后慢，跨拍时位置连续。
    if (dock > 0 && hold > beat * 4) {
      const position = time => Math.floor(grid.beatAt(time)) + ease.inOutSine(grid.phase(time));
      const played = (position(t) - position(a)) / (position(b) - position(a));
      if (played > retract) g.line(edge + length * retract, 0, edge + length * Math.min(draw, played), 0, rgba('#fff', dock * 0.88), thickness);
    }
    const progress = clamp((t - a - step * 0.7) / (step * 1.65));
    if (tag) stations(g, tag, width, dock, progress, exit, pal);
    else if (subtitle) {
      const o = fit(g, subtitle, { family: F.cn, weight: 600, size: 40, tracking: 6 }, width);
      const p = ease.outQuart(progress) * (1 - ease.inCubic(exit));
      mask(c, -width / 2 - 10, 0, width + 20, 120, () => g.text(subtitle, 0, 68 - 90 * (1 - p), { ...o, align: 'center', shadow, alpha: p }));
    }
    c.restore();
  }

  // 上方信息沿相同的竖向轨道换页，横向裁切从左到右交接。
  function credit(f, page) {
    const { g, dw, t, pal } = f; const c = g.ctx;
    const { main, sub, isMusic, a, b } = page;
    const step = Math.min(beat * 1.3, (b - a) * 0.3);
    const p = anim(t, a, step, ease.outQuart); const q = anim(t, b - step, step, ease.inCubic);
    const x = Math.min(dw * 0.068, 124); const width = Math.min(1100, dw - x * 2);
    const font = { family: isMusic ? F.jp : F.cn, weight: 700, size: 56, shadow };
    const o = fit(g, main, font, width);
    c.save(); c.globalAlpha *= p * (1 - q);
    c.fillStyle = g.lin(0, 0, 0, 340, [[0, rgba('#071422', theme.scrim ?? 0.45)], [1, rgba('#071422', 0)]]);
    c.fillRect(0, 0, dw, 340);
    const w = Math.min(width, g.measure(main, o));
    mask(c, x - 20 + (w + 40) * q, 36, (width + 40) * p, 224, () => {
      g.text(main, x, 135 + 42 * (1 - p), o);
      g.line(x, 160, x + w * p, 160, pal.accent, 5);
      if (sub) {
        const r = anim(t, a + step * 0.42, step);
        const small = fit(g, sub, { ...font, size: 34, weight: 600, tracking: 2 }, width);
        g.text(sub, x + 46 * (1 - r), 212, { ...small, alpha: r, fill: pal.pale });
      }
    });
    c.restore();
  }

  return {
    id: 'transit',
    async init() {},
    update(f) {
      const { t, fx } = f;
      fx.gfxGlow = 0; fx.streak = 0; fx.bloom *= 0.32;
      if (t < 0 || t >= D) return;
      const segment = segments.find(s => t >= s.t0 && t < s.t1);
      if (t < start) title(f, 0, start, null, false, opener);
      else if (segment) {
        const hero = segment === segments[0] && segment.t0 < D * 0.35 && segment.t1 - segment.t0 >= Math.min(1.1, D * 0.25);
        title(f, segment.t0, segment.t1, segment.tag, hero, '');
      }
      const page = pages.find(p => t >= p.a && t < p.b);
      if (page) credit(f, page);
      if (D >= 4 && t >= finish) {
        const last = segments.at(-1);
        if (!last || last.t1 <= finish) title(f, finish, D, null, false, closer);
        else if (closer) credit(f, { main: series, sub: closer, a: finish, b: D });
      }
    },
  };
}
