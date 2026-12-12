// 右侧检查器：信息 · 音乐 · 风格 · 调色 · 镜头 · 导出
import { h, clear, section, row, slider, textInput, numInput, selectBox, toggle, colorInput, segmented, button, makeSync, toast, fmtDur, basename, trackPointer } from '../dom.js';
import { iconButton } from '../icons.js';
import { LOOKS, LOOK_CATS, FILTER_MODES, getLook } from '../engine/grade.js';
import { TRANSITIONS, CAM_MOVES } from '../engine/scene.js';
import { TEMPLATES } from '../engine/templates/index.js';
import { bestWindow } from '../engine/motion.js';
import { getSeries } from './planner.js';
import { buildMusicSearch } from './music-search.js';

const getPath = (o, path) => path.split('.').reduce((a, k) => (a === undefined || a === null ? undefined : a[k]), o);
const setPath = (o, path, v) => { const ks = path.split('.'); let a = o; for (let i = 0; i < ks.length - 1; i++) { if (a[ks[i]] === undefined || a[ks[i]] === null) a[ks[i]] = {}; a = a[ks[i]]; } a[ks[ks.length - 1]] = v; };

export const RES_PRESETS = [
  { id: 'src', label: '跟随素材（原分辨率）', w: 0, h: 0 },
  { id: '4k', label: '4K  3840×2160', w: 3840, h: 2160 },
  { id: '2.7k', label: '2.7K  2688×1512', w: 2688, h: 1512 },
  { id: '2k', label: '2K  2560×1440', w: 2560, h: 1440 },
  { id: '1080', label: '1080p  1920×1080', w: 1920, h: 1080 },
  { id: '720', label: '720p  1280×720', w: 1280, h: 720 },
  { id: 'v1080', label: '竖屏  1080×1920', w: 1080, h: 1920 },
  { id: 'sq', label: '方形  1080×1080', w: 1080, h: 1080 },
  { id: 'cin', label: '宽银幕  2560×1080 (21:9)', w: 2560, h: 1080 },
  { id: 'custom', label: '自定义…', w: -1, h: -1 },
];
export const FPS_LIST = [24, 25, 30, 48, 50, 60, 120];
const ACCENTS = ['#8fd3ff', '#7ee0c3', '#a7b6ff', '#ffb3d1', '#ffd27a', '#ff9d7a', '#c3a6ff', '#9be15d'];
const BAND_LABELS = [['红', '#ff4d4d'], ['橙', '#ff9d3c'], ['黄绿', '#d7e04a'], ['绿', '#4ddc7a'], ['青', '#3fd8e6'], ['蓝', '#4a8bff'], ['紫', '#9b6bff'], ['品红', '#ff5fc8']];

export class Inspector {
  constructor({ store, api, rt, player, tabsEl, bodyEl, actions }) {
    Object.assign(this, { store, api, rt, player, tabsEl, bodyEl, actions });
    this.S = makeSync(); this.panels = {}; this.fonts = []; this.encoders = null; this.tab = 'info'; this.shotS = null;
    this.tabs = [['info', '信息'], ['music', '音乐'], ['style', '风格'], ['grade', '调色'], ['shot', '镜头'], ['export', '导出']];
  }

  async init() {
    try { const r = await fetch('fonts/fonts.json'); this.fonts = (await r.json()).families || []; } catch (e) { console.warn('fonts.json', e); }
    try { this.encoders = await this.api.invoke('sys:encoders'); } catch (_) { this.encoders = { libx264: true, hw: {} }; }
    for (const [id, label] of this.tabs) {
      const t = h('button', { type: 'button', class: 'tab', dataset: { id }, 'aria-controls': `inspector-${id}` }, label);
      t.addEventListener('click', () => this.show(id));
      this.tabsEl.append(t);
      const p = h('div', { id: `inspector-${id}`, class: 'panel', dataset: { id } }); this.panels[id] = p; this.bodyEl.append(p);
    }
    this.buildInfo(); this.buildMusic(); this.buildStyle(); this.buildGrade(); this.buildExport(); this.buildShot();
    this.show('info');
    this.store.on((kind, d) => {
      this.S.run();
      if (kind === 'load' || (kind === 'change' && (d.structure || d.history))) { this.buildShot(); this.refreshDynamic(); }
    });
  }

  show(id) {
    const changed = this.tab !== id;
    if (changed && this.tab === 'music') this.musicSearch.stopPreview();
    this.tab = id;
    for (const t of this.tabsEl.children) {
      const active = t.dataset.id === id;
      t.classList.toggle('on', active);
      t.setAttribute('aria-pressed', String(active));
    }
    for (const [k, p] of Object.entries(this.panels)) p.classList.toggle('on', k === id);
    if (id === 'shot') this.buildShot();
    if (changed) this.bodyEl.scrollTop = 0;
    this.store.ui.tab = id;
  }

  // ---------- 通用绑定 ----------
  T(path, opts = {}) { return textInput(this.S, { get: () => getPath(this.store.p, path), set: (v) => this.store.update((p) => setPath(p, path, v), { key: path }), ...opts }); }
  N(path, opts = {}) { return numInput(this.S, { get: () => getPath(this.store.p, path), set: (v) => this.store.update((p) => setPath(p, path, v), { key: path }), ...opts }); }
  SL(path, opts) { return slider(this.S, { get: () => getPath(this.store.p, path), set: (v) => this.store.update((p) => setPath(p, path, v), { key: path }), ...opts }); }
  TG(path, label, hint) { return toggle(this.S, { label, hint, get: () => getPath(this.store.p, path), set: (v) => this.store.update((p) => setPath(p, path, v), { key: path }) }); }
  CP(path, label) { return colorInput(this.S, { label, get: () => getPath(this.store.p, path), set: (v) => this.store.update((p) => setPath(p, path, v), { key: path }) }); }
  SEL(path, options) { return selectBox(this.S, { options, get: () => getPath(this.store.p, path), set: (v) => this.store.update((p) => setPath(p, path, v), { key: path }) }); }

  // ================= 信息 =================
  buildInfo() {
    const P = this.panels.info; const S = this.S;
    const num = this.T('info.busNumber', { placeholder: '如 645', cls: 'big', maxLength: 6 });
    const suffix = h('input', { type: 'text', class: 'tx', style: { width: '64px' }, placeholder: '路' }); suffix.setAttribute('list', 'dlSuffix');
    const dl = h('datalist', { id: 'dlSuffix' }, ['路', '线', '号线', 'Line', 'Route', ''].map((v) => h('option', { value: v })));
    suffix.addEventListener('input', () => this.store.update((p) => { p.info.routeSuffix = suffix.value; }, { key: 'info.routeSuffix' }));
    S.add(() => { if (document.activeElement !== suffix) suffix.value = this.store.p.info.routeSuffix || ''; });
    P.append(
      section('线路', [
        h('div', { class: 'row' }, h('label', { class: 'rl' }, '线路号'), h('div', { class: 'rc' }, num, suffix, dl), h('div', { class: 'hint' }, '通常为 2~4 位数字；也可填 K1、快速2号 等')),
        row('起点站', this.T('info.routeFrom', { placeholder: '可留空：只显示终点' })),
        row('终点站', this.T('info.routeTo', { placeholder: '如 地铁朱辛庄站' })),
        row('途经', this.T('info.via', { placeholder: '可选，如 经 经十路' })),
        this.TG('info.applyToUntagged', '未单独标注的素材也使用以上线路信息'),
        h('div', { class: 'note' }, '一个片头里拍了多条线路？在素材库双击某个素材，为它单独标注线路；看不清的素材留空，并关闭上面的开关，那一段就不会出现文字。'),
      ]),
      section('车辆', [
        row('车型', this.T('info.model', { placeholder: '如 BJ6147SHEVCA-2', mono: true })),
        row('车牌', this.T('info.plate', { placeholder: '如 京A·08842F', mono: true })),
        row('车辆编号', this.T('info.fleetNo', { placeholder: '如 8844287', mono: true })),
        row('运营公司', this.T('info.company', { placeholder: '可选' })),
      ]),
      section('拍摄', [
        row('城市', this.T('info.city', { placeholder: '可选' })), row('地点', this.T('info.location', { placeholder: '可选' })),
        row('日期', this.T('info.date', { placeholder: '如 2026.11.28' })), row('拍摄者', this.T('info.shooter', { placeholder: '可选' })),
        row('系列名', this.T('info.series', { placeholder: 'POV' })), row('口号', this.T('info.tagline', { placeholder: '可选，片尾显示' })),
      ]),
      section('背景音乐', [
        row('歌名', this.T('info.songTitle', { placeholder: '日文歌名' })),
        row('歌手', this.T('info.songArtist', { placeholder: '如 メル / 初音ミク' })),
        row('专辑', this.T('info.album')),
        row('演唱', this.T('info.vocal')), row('作曲', this.T('info.composer')), row('作词', this.T('info.lyricist')), row('编曲', this.T('info.arranger')),
        h('div', { class: 'btns' }, button('从音乐文件 / 歌词自动读取', () => this.actions.readMusicInfo(), { cls: 'sm' })),
        h('div', { class: 'note' }, '旗舰模板竖排显示歌名，循线模板横排显示。可在「风格」里更换日文字体。'),
      ]),
      this.extraSection(),
    );
  }

  extraSection() {
    const box = h('div', { class: 'sb', style: { padding: 0 } });
    const render = () => {
      clear(box); const extra = this.store.p.info.extra || [];
      extra.forEach((ex, i) => {
        const k = h('input', { class: 'tx', placeholder: '名称', value: ex.k || '', style: { width: '90px' } }); const v = h('input', { class: 'tx', placeholder: '内容', value: ex.v || '' });
        k.addEventListener('input', () => this.store.update((p) => { p.info.extra[i].k = k.value; }, { key: 'extra' + i }));
        v.addEventListener('input', () => this.store.update((p) => { p.info.extra[i].v = v.value; }, { key: 'extra' + i }));
        box.append(h('div', { class: 'inline' }, k, v, iconButton('trash', '删除此信息卡', () => {
          this.store.update((p) => { p.info.extra.splice(i, 1); }, { structure: true });
          render();
        }, 'btn sm')));
      });
      box.append(h('div', { class: 'btns' }, iconButton('plus', '添加自定义信息卡', () => {
        this.store.update((p) => { (p.info.extra = p.info.extra || []).push({ k: '', v: '' }); }, { structure: true });
        render();
      }, 'btn sm')));
    };
    render(); this.S.add(() => { const n = (this.store.p.info.extra || []).length; if (box.querySelectorAll('.inline').length !== n) render(); });
    return section('自定义信息卡', [box, h('div', { class: 'note' }, '最多显示 5 张车辆信息卡（车牌/车型/编号/运营/地点/日期/自定义 按此顺序）。')]);
  }

  // ================= 音乐 =================
  buildMusic() {
    const P = this.panels.music; const st = this.store; const S = this.S;
    this.musicSearch = buildMusicSearch({ api: this.api, store: st, player: this.player, apply: this.actions.applyOnlineMusic });
    const name = h('div', { class: 'kv' }); const upd = () => { const m = st.p.music; const g = this.player.assets && this.player.assets.grid; const an = this.player.assets && this.player.assets.analysis;
      clear(name); const kv = (a, b) => name.append(h('b', null, a), h('span', null, b));
      kv('文件', m.name || basename(m.path) || '（未选择）'); kv('节拍', g ? `${g.bpm.toFixed(2)} BPM · 首拍 ${g.t0.toFixed(3)}s${m.gridLocked ? '（已锁定）' : '（自动）'}` : '—');
      kv('歌词', m.lrc ? '已载入' : '无'); if (m.introEnd) kv('前奏结束', m.introEnd.toFixed(2) + 's'); const fd = m.fileDuration || (an && an.duration); if (fd) kv('音乐总长', fmtDur(fd)); };
    S.add(upd); this.musicUpd = upd; upd();
    const grid = () => this.player.assets && this.player.assets.grid;
    const lockGrid = (bpm, t0) => this.store.update((p) => { p.music.bpm = bpm; p.music.t0 = t0; p.music.gridLocked = true; }, { key: 'music.grid' });
    const chooseMusic = button('选择音频或视频…', async () => {
      chooseMusic.disabled = true;
      chooseMusic.textContent = '正在导入…';
      try { await this.actions.chooseMusic(); }
      finally {
        chooseMusic.disabled = false;
        chooseMusic.textContent = '选择音频或视频…';
      }
    }, { cls: 'sm' });
    P.append(
      this.musicSearch.el,
      section('音乐文件', [
        name,
        h('div', { class: 'btns' }, chooseMusic, button('默认音乐', () => this.actions.resetMusic(), { cls: 'sm' }), button('导入歌词 .lrc', () => this.actions.importLrc(), { cls: 'sm' })),
        row('音量', this.SL('music.volume', { min: 0, max: 1.5, step: 0.01, label: '音乐音量', def: 1, fmt: (v) => Math.round(v * 100) + '%' })),
      ]),
      section('片头时长', [
        row('时长(秒)', h('div', { class: 'inline' }, this.N('music.duration', { min: 2, max: 600, step: 0.01, w: 90 }), button('取前奏长度', () => this.actions.fitToIntro(), { cls: 'sm', title: '按歌词第一句出现的时间（前奏结束）设定时长' }), button('整小节', () => this.actions.snapToBars(), { cls: 'sm', title: '裁到完整小节数' }))),
        row('起点偏移', this.N('music.start', { min: 0, max: 600, step: 0.01, w: 90 }), '从音乐的第几秒开始使用'),
        this.SL('music.fadeOut', { min: 0, max: 3, step: 0.05, label: '音乐淡出(秒)', def: 0, fmt: (v) => v.toFixed(2) }),
        this.SL('music.fadeIn', { min: 0, max: 3, step: 0.05, label: '音乐淡入(秒)', def: 0, fmt: (v) => v.toFixed(2) }),
        h('div', { class: 'note' }, '默认音乐的前奏约 26.88 秒（据歌词时间轴判断）。切换音乐后可点「取前奏长度」。'),
      ]),
      section('节拍网格（卡点依据）', [
        row('BPM', numInput(S, { get: () => (grid() ? grid().bpm : 120), set: (v) => lockGrid(v, grid() ? grid().t0 : 0), min: 40, max: 300, step: 0.01, w: 90 })),
        row('首拍(秒)', numInput(S, { get: () => (grid() ? grid().t0 : 0), set: (v) => lockGrid(grid() ? grid().bpm : 120, v), min: -5, max: 60, step: 0.001, w: 90 })),
        h('div', { class: 'btns' },
          button('播放头设为首拍', () => lockGrid(grid() ? grid().bpm : 120, +this.player.t.toFixed(3)), { cls: 'sm' }),
          button('BPM ×2', () => lockGrid((grid() ? grid().bpm : 120) * 2, grid() ? grid().t0 : 0), { cls: 'sm' }),
          button('BPM ÷2', () => lockGrid((grid() ? grid().bpm : 120) / 2, grid() ? grid().t0 : 0), { cls: 'sm' }),
          button('重新检测', () => { this.store.update((p) => { p.music.gridLocked = false; p.music.bpm = null; p.music.t0 = null; }, { key: 'music.grid' }); }, { cls: 'sm' })),
        h('div', { class: 'note' }, '检测不准时可手动输入，或移动播放头到某个重拍后点击「播放头设为首拍」。节拍标记显示在时间线上。'),
      ]),
    );
  }

  // ================= 风格 =================
  fontOptions(groups, withInherit) {
    const list = this.fonts.filter((f) => groups.includes(f.group));
    return list.map((f) => ({ value: f.family, label: `${f.label || f.family}`, style: `font-family:"${f.family}"` }));
  }
  fontPicker(path, groups, sampleKey) {
    const fonts = this.fonts.filter((f) => groups.includes(f.group)); const box = h('div', { class: 'fontlist' });
    const draw = () => { clear(box); const cur = getPath(this.store.p, path);
      for (const f of fonts) {
        const sample = f.sample || (sampleKey === 'num' ? '375 645 899' : sampleKey === 'cn' ? '汽车东站 → 青岛科技大学' : 'さようなら、花泥棒さん');
        const el = h('div', { class: 'fontrow' + (cur === f.family ? ' on' : ''), title: f.family }, h('div', null, h('div', { class: 'fs', style: { fontFamily: `"${f.family}"` } }, sample), h('div', { class: 'fl' }, f.label || f.family)));
        el.addEventListener('click', () => { this.store.update((p) => setPath(p, path, f.family), { key: path }); draw(); });
        box.append(el);
      }
    };
    draw(); this.S.add(() => { const cur = getPath(this.store.p, path); const on = box.querySelector('.fontrow.on'); if (!on || on.title !== cur) draw(); });
    return box;
  }

  buildStyle() {
    const P = this.panels.style; const st = this.store;
    const sw = h('div', { class: 'swatches' }); const drawSw = () => { clear(sw); for (const c of ACCENTS) { const el = h('div', { class: 'sw' + (st.p.theme.accent.toLowerCase() === c ? ' on' : ''), style: { background: c }, title: c }); el.addEventListener('click', () => { st.update((p) => { p.theme.accent = c; }, { key: 'theme.accent' }); drawSw(); }); sw.append(el); } };
    drawSw(); this.S.add(drawSw);
    const hud = this.TG('theme.hud', '取景框 HUD（REC / 时码 / 节拍进度）');
    const tint = this.TG('theme.coverTint', '唱片封面套用主题色');
    const scrim = this.SL('theme.scrim', { min: 0, max: 1, step: 0.01, label: '文字衬底暗化', def: 0.5, fmt: (v) => Math.round(v * 100) + '%' });
    const note = h('div', { class: 'note' }, '线路号逐字升起，站名沿线展开。车辆与音乐信息随节拍换页，不使用粒子。');
    const particles = section('粒子', [
      this.SL('theme.particles.petal', { min: 0, max: 2, step: 0.05, label: '花瓣', def: 1, fmt: (v) => v.toFixed(2) }), this.SL('theme.particles.bokeh', { min: 0, max: 2, step: 0.05, label: '光斑', def: 1, fmt: (v) => v.toFixed(2) }),
      this.SL('theme.particles.sparkle', { min: 0, max: 2, step: 0.05, label: '星芒', def: 1, fmt: (v) => v.toFixed(2) }), this.SL('theme.particles.dust', { min: 0, max: 2, step: 0.05, label: '尘埃', def: 1, fmt: (v) => v.toFixed(2) }),
    ]);
    const syncTemplate = () => {
      const id = st.p.template.id;
      hud.hidden = tint.hidden = particles.hidden = id !== 'signature';
      scrim.hidden = id === 'basic';
      note.hidden = id !== 'transit';
    };
    this.S.add(syncTemplate); syncTemplate();
    P.append(
      section('片头主题色', [sw, this.CP('theme.accent', '自定义主题色'), h('div', { class: 'note' }, '主题色用于文字、引导线与转场，具体效果取决于片头模板。')]),
      section('片头模板', [row('模板', this.SEL('template.id', TEMPLATES.map(t => ({ value: t.id, label: t.name })))), note, hud, scrim, tint]),
      section('光效与质感', [
        this.SL('theme.glow', { min: 0, max: 2, step: 0.01, label: '辉光 / 星芒强度', def: 1, fmt: (v) => v.toFixed(2) }),
        this.SL('theme.grain', { min: 0, max: 1.5, step: 0.01, label: '胶片颗粒', def: 0.3, fmt: (v) => v.toFixed(2) }),
        this.SL('theme.vignette', { min: 0, max: 1, step: 0.01, label: '暗角', def: 0.4, fmt: (v) => v.toFixed(2) }),
        this.SL('theme.aberration', { min: 0, max: 2, step: 0.01, label: '色散（RGB 分离）', def: 0.5, fmt: (v) => v.toFixed(2) }),
      ]),
      particles,
      section('字体（已离线打包）', [
        h('div', { class: 'note' }, '线路号数字字体'), this.fontPicker('theme.fonts.number', ['latin'], 'num'),
        this.TG('theme.fonts.numberItalic', '线路号使用斜体'),
        row('线路号粗细', this.SEL('theme.fonts.numberWeight', [600, 700, 800, 900].map((w) => ({ value: w, label: String(w) })))),
        h('div', { class: 'hint' }, '部分字体只有单一字重，此时粗细选项无效。'),
        h('div', { class: 'divider' }), h('div', { class: 'note' }, '日文字体（歌名 / 作者）— 建议明朝体'), this.fontPicker('theme.fonts.jp', ['jp-serif', 'jp-sans', 'jp-display'], 'jp'),
        h('div', { class: 'divider' }), h('div', { class: 'note' }, '中文字体（站名 / 信息卡，含简体）'), this.fontPicker('theme.fonts.cn', ['cn', 'jp-sans'], 'cn'),
        h('div', { class: 'divider' }), h('div', { class: 'note' }, '标签字体（REC / FROM / TO …）'), this.fontPicker('theme.fonts.label', ['latin'], 'num'),
      ]),
    );
  }

  // ================= 调色 =================
  buildGrade() {
    const P = this.panels.grade; const st = this.store; const A = 'grade.adjust.';
    const ensureAdj = (p) => { p.grade.adjust = p.grade.adjust || {}; return p.grade.adjust; };
    const AS = (key, label, min = -1, max = 1, def = 0) => slider(this.S, { label, min, max, step: 0.005, def, get: () => (st.p.grade.adjust && st.p.grade.adjust[key]) || 0, set: (v) => st.update((p) => { ensureAdj(p)[key] = v; }, { key: 'grade.' + key }) });
    // 风格
    const looksBox = h('div'); const drawLooks = () => {
      clear(looksBox); const cat = this.lookCat || '全部';
      const chips = h('div', { class: 'chips', style: { marginBottom: '8px' } }, ['全部', ...LOOK_CATS].map((c) => { const el = h('div', { class: 'chip' + (c === cat ? ' on' : '') }, c); el.addEventListener('click', () => { this.lookCat = c; drawLooks(); }); return el; }));
      const grid = h('div', { class: 'looks' });
      for (const l of LOOKS.filter((x) => cat === '全部' || x.cat === cat)) {
        const el = h('div', { class: 'look' + (st.p.grade.look === l.id ? ' on' : ''), title: l.cat }, h('div', { class: 'lt', style: { background: this.lookSwatch(l) } }), h('div', { class: 'ln' }, l.name));
        el.addEventListener('click', () => { st.update((p) => { p.grade.look = l.id; }, { key: 'grade.look' }); drawLooks(); }); grid.append(el);
      }
      looksBox.append(chips, grid);
    };
    drawLooks(); this.S.add(() => { const on = looksBox.querySelector('.look.on .ln'); const cur = getLook(st.p.grade.look); if (!on || on.textContent !== cur.name) drawLooks(); });

    const fm = FILTER_MODES.map((m) => ({ value: m.id, label: m.label }));
    const ft = (k, def) => (st.p.grade.adjust && st.p.grade.adjust.filter ? st.p.grade.adjust.filter[k] : def);
    const setF = (k, v) => st.update((p) => { const a = ensureAdj(p); a.filter = a.filter || { color: '#1f7a4d', amount: 0, mode: 'tint' }; a.filter[k] = v; }, { key: 'grade.filter.' + k });
    const filterSec = section('颜色滤镜层（任意叠一层颜色）', [
      h('div', { class: 'note' }, '想要「深绿滤镜」「橙色夕阳」「蓝紫夜景」这类整体色调？选一个颜色、调浓度即可。'),
      h('div', { class: 'swatches' }, ['#0d5a34', '#1f7a4d', '#0b3a85', '#2b2f9e', '#6a1030', '#ff8a3d', '#ffb3cf', '#7fe5d2', '#8a5cff', '#b8854e'].map((c) => { const el = h('div', { class: 'sw', style: { background: c }, title: c }); el.addEventListener('click', () => { setF('color', c); if (!(ft('amount', 0) > 0)) setF('amount', 0.5); this.S.run(); }); return el; })),
      row('颜色', colorInput(this.S, { get: () => ft('color', '#1f7a4d'), set: (v) => setF('color', v) })),
      row('混合', selectBox(this.S, { options: fm, get: () => ft('mode', 'tint'), set: (v) => setF('mode', v) })),
      slider(this.S, { label: '浓度', min: 0, max: 1, step: 0.01, def: 0, get: () => ft('amount', 0), set: (v) => setF('amount', v), fmt: (v) => Math.round(v * 100) + '%' }),
    ]);

    const hz = (k, def) => (st.p.grade.adjust && st.p.grade.adjust.haze ? st.p.grade.adjust.haze[k] : def);
    const setH = (k, v) => st.update((p) => { const a = ensureAdj(p); a.haze = a.haze || { color: '#d9efff', amount: 0 }; a.haze[k] = v; }, { key: 'grade.haze.' + k });
    const sp = (k, def) => (st.p.grade.adjust && st.p.grade.adjust.split ? st.p.grade.adjust.split[k] : def);
    const setS = (k, v) => st.update((p) => { const a = ensureAdj(p); a.split = a.split || { shadow: '#3b6cff', highlight: '#ffd7a0', amount: 0, balance: 0 }; a.split[k] = v; }, { key: 'grade.split.' + k });

    const bandsBox = h('div', { class: 'bands' });
    BAND_LABELS.forEach(([lab, col], i) => {
      const bs = (j, name, min, max) => slider(this.S, { label: name, min, max, step: 0.005, def: 0, fmt: (v) => v.toFixed(2), get: () => (st.p.grade.adjust && st.p.grade.adjust.bands && st.p.grade.adjust.bands[i] ? st.p.grade.adjust.bands[i][j] : 0) || 0, set: (v) => st.update((p) => { const a = ensureAdj(p); a.bands = a.bands || Array.from({ length: 8 }, () => [0, 0, 0]); a.bands[i][j] = v; }, { key: `grade.band${i}.${j}` }) });
      const dot = h('span', { class: 'band-dot', style: { background: col }, 'aria-hidden': 'true' });
      bandsBox.append(h('div', { class: 'band' },
        h('h3', { class: 'band-title' }, dot, lab),
        bs(0, '色相偏移', -0.12, 0.12), bs(1, '饱和度', -1, 1), bs(2, '明度', -1, 1)));
    });

    P.append(
      section('色彩风格', [looksBox, this.SL('grade.intensity', { min: 0, max: 1.6, step: 0.01, label: '风格强度', def: 1, fmt: (v) => Math.round(v * 100) + '%' })]),
      section('自动调色', [
        this.TG('grade.auto.enabled', '自动校正（统一各镜头曝光与色温）'),
        this.SL('grade.auto.strength', { min: 0, max: 1, step: 0.01, label: '校正强度', def: 0.8, fmt: (v) => Math.round(v * 100) + '%' }),
        this.TG('grade.auto.match', '让所有镜头向同一基准看齐', '更统一'),
        h('div', { class: 'note' }, '自动分析每段素材的亮度分布与白平衡，再叠加上方风格。想要纯粹的颜色滤镜时可把强度调低。'),
      ]),
      filterSec,
      section('基础', [AS('ev', '曝光 EV', -2, 2), AS('temp', '色温（冷 ← → 暖）'), AS('tint', '色调（绿 ← → 品红）'), AS('contrast', '对比度'), AS('saturation', '饱和度'), AS('vibrance', '自然饱和度'), AS('hue', '色相旋转', -180, 180)]),
      section('光影', [AS('highlights', '高光'), AS('shadows', '阴影'), AS('whites', '白色色阶'), AS('blacks', '黑色色阶'), AS('fade', '褪色（抬黑）', 0, 1), AS('sharpen', '锐化', 0, 1.5)]),
      section('分离色调', [
        row('阴影色', colorInput(this.S, { get: () => sp('shadow', '#3b6cff'), set: (v) => setS('shadow', v) })), row('高光色', colorInput(this.S, { get: () => sp('highlight', '#ffd7a0'), set: (v) => setS('highlight', v) })),
        slider(this.S, { label: '强度', min: 0, max: 1, step: 0.01, def: 0, get: () => sp('amount', 0), set: (v) => setS('amount', v), fmt: (v) => Math.round(v * 100) + '%' }),
        slider(this.S, { label: '平衡', min: -1, max: 1, step: 0.01, def: 0, get: () => sp('balance', 0), set: (v) => setS('balance', v) }),
      ]),
      section('通透 / 雾化', [
        row('雾化色', colorInput(this.S, { get: () => hz('color', '#d9efff'), set: (v) => setH('color', v) })),
        slider(this.S, { label: '雾化强度', min: 0, max: 0.6, step: 0.005, def: 0, get: () => hz('amount', 0), set: (v) => setH('amount', v), fmt: (v) => Math.round(v * 100) + '%' }),
      ]),
      section('色彩混合器（分色相）', [bandsBox]),
      section('3D LUT', [
        h('div', { class: 'btns' }, button('导入 .cube', () => this.actions.importLut(), { cls: 'sm' }),
          iconButton('close', '清除 LUT', () => { st.update((p) => { p.grade.lutPath = ''; }, { key: 'grade.lutPath' }); }, 'btn sm')),
        h('div', { class: 'kv' }, h('b', null, '当前'), h('span', { id: 'lutName' }, '无')),
        this.SL('grade.lutAmount', { min: 0, max: 1, step: 0.01, label: 'LUT 强度', def: 1, fmt: (v) => Math.round(v * 100) + '%' }),
      ]),
      h('div', { class: 'btns' }, button('重置所有微调', () => { st.update((p) => { p.grade.adjust = {}; p.grade.look = 'none'; p.grade.intensity = 1; }, { key: 'grade.reset' }); this.S.run(); }, { cls: 'sm' })),
    );
    this.S.add(() => { const el = P.querySelector('#lutName'); if (el) el.textContent = st.p.grade.lutPath ? basename(st.p.grade.lutPath) : '无'; });
  }
  lookSwatch(l) {
    const a = l.p; const f = a.filter && a.filter.amount > 0.05 ? a.filter.color : null; const sh = a.split && a.split.amount > 0.05 ? [a.split.shadow, a.split.highlight] : null;
    const base = a.temp > 0.1 ? ['#ffe7c2', '#ff9d5c'] : a.temp < -0.1 ? ['#e3f4ff', '#6fb4ff'] : ['#dfe7f0', '#6f86a3'];
    if (sh) return `linear-gradient(135deg, ${sh[0]}, ${sh[1]})`; if (f) return `linear-gradient(135deg, ${f}, ${base[0]})`; if (a.saturation <= -0.8) return 'linear-gradient(135deg,#111,#ddd)'; return `linear-gradient(135deg, ${base[0]}, ${base[1]})`;
  }

  // ================= 导出 =================
  buildExport() {
    const P = this.panels.export; const st = this.store; const S = this.S; const R = () => st.p.render;
    const resId = () => { const r = R(); const m = RES_PRESETS.find((x) => x.w === r.width && x.h === r.height); return r.followSource ? 'src' : (m ? m.id : 'custom'); };
    const resSel = selectBox(S, { options: RES_PRESETS.map((r) => ({ value: r.id, label: r.label })), get: resId, set: (id) => {
      const pr = RES_PRESETS.find((x) => x.id === id);
      st.update((p) => { if (id === 'src') { p.render.followSource = true; const s = this.actions.sourceResolution(); p.render.width = s.w; p.render.height = s.h; } else if (id === 'custom') { p.render.followSource = false; } else { p.render.followSource = false; p.render.width = pr.w; p.render.height = pr.h; } }, { key: 'render.res', structure: true }); } });
    const wIn = numInput(S, { get: () => R().width, set: (v) => st.update((p) => { p.render.width = Math.round(v / 2) * 2; p.render.followSource = false; }, { key: 'render.w', structure: true }), min: 320, max: 7680, step: 2, w: 84 });
    const hIn = numInput(S, { get: () => R().height, set: (v) => st.update((p) => { p.render.height = Math.round(v / 2) * 2; p.render.followSource = false; }, { key: 'render.h', structure: true }), min: 240, max: 4320, step: 2, w: 84 });
    const fpsSel = selectBox(S, { options: FPS_LIST.map((f) => ({ value: f, label: f + ' fps' })), get: () => R().fps, set: (v) => st.update((p) => { p.render.fps = parseFloat(v); }, { key: 'render.fps' }) });
    const hw = (this.encoders && this.encoders.hw) || {};
    const codecs = [
      { value: 'h264', label: 'H.264 (x264) · 兼容性最好' }, { value: 'h265', label: 'H.265 10bit (x265) · 体积小' }, { value: 'h265-8', label: 'H.265 8bit (x265)' },
      { value: 'prores', label: 'Apple ProRes 422 HQ · 后期用' },
      ...(hw.h264_qsv ? [{ value: 'h264_qsv', label: 'H.264 · Intel 硬件加速' }] : []), ...(hw.hevc_qsv ? [{ value: 'hevc_qsv', label: 'H.265 · Intel 硬件加速' }] : []),
      ...(hw.h264_nvenc ? [{ value: 'h264_nvenc', label: 'H.264 · NVIDIA 硬件加速' }] : []), ...(hw.hevc_nvenc ? [{ value: 'hevc_nvenc', label: 'H.265 · NVIDIA 硬件加速' }] : []),
      ...(hw.h264_amf ? [{ value: 'h264_amf', label: 'H.264 · AMD 硬件加速' }] : []), ...(hw.hevc_amf ? [{ value: 'hevc_amf', label: 'H.265 · AMD 硬件加速' }] : []),
    ];
    const out = h('input', { class: 'tx', placeholder: '导出位置（点击「导出视频」时可选择）', readOnly: true }); S.add(() => { out.value = R().outPath || ''; });
    const info = h('div', { class: 'note' }); S.add(() => { const r = R(); const n = Math.round(st.duration * r.fps); const mp = (r.width * r.height / 1e6).toFixed(1); info.innerHTML = `共 <b>${n}</b> 帧 · ${r.width}×${r.height}（${mp} MP）@ ${r.fps}fps · ${st.duration.toFixed(2)}s`; });
    P.append(
      section('画面', [
        row('分辨率', resSel), h('div', { class: 'row' }, h('label', { class: 'rl' }, '宽 × 高'), h('div', { class: 'rc' }, wIn, '×', hIn)), row('帧率', fpsSel), info,
        h('div', { class: 'note' }, '「跟随素材」会采用素材库里最大的素材分辨率；预览窗口分辨率只影响预览速度，不影响导出。'),
      ]),
      section('编码', [
        row('编码器', selectBox(S, { options: codecs, get: () => R().codec, set: (v) => st.update((p) => { p.render.codec = v; }, { key: 'render.codec' }) })),
        slider(S, { label: '画质 CRF（越小越清晰）', min: 8, max: 32, step: 1, def: 16, get: () => R().quality, set: (v) => st.update((p) => { p.render.quality = v; }, { key: 'render.q' }), fmt: (v) => v + (v <= 12 ? ' · 近无损' : v <= 17 ? ' · 高' : v <= 22 ? ' · 标准' : ' · 小体积') }),
        row('编码速度', selectBox(S, { options: ['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium', 'slow', 'slower'].map((v) => ({ value: v, label: v })), get: () => R().preset, set: (v) => st.update((p) => { p.render.preset = v; }, { key: 'render.preset' }) }), 'CPU 编码器有效；越慢体积越小'),
        this.TG('render.hw', '尽量使用显卡解码素材（失败自动回退）'),
      ]),
      section('音频', [
        h('div', { class: 'note' }, h('b', null, '成片音轨：'), '默认只有背景音乐，不保留拍摄素材的原声。'),
        this.TG('render.keepOriginalAudio', '保留素材原声（风声 / 引擎声 / 报站）', '默认关闭'),
        this.SL('render.originalVolume', { min: 0, max: 2, step: 0.01, label: '原声音量', def: 0.6, fmt: (v) => Math.round(v * 100) + '%' }),
        this.SL('render.duckMusic', { min: 0, max: 1, step: 0.01, label: '原声出现时压低音乐', def: 0.5, fmt: (v) => Math.round(v * 100) + '%' }),
        row('音频码率', this.SEL('render.audioBitrate', ['192k', '256k', '320k'].map((v) => ({ value: v, label: v })))),
      ]),
      section('输出', [row('文件', out), h('div', { class: 'btns' }, button('选择导出位置…', () => this.actions.pickOutput(), { cls: 'sm' }), button('打开所在文件夹', () => this.actions.openOutputDir(), { cls: 'sm' })), h('div', { class: 'btns' }, button('导出视频', () => this.actions.startExport(), { cls: 'pri' }))]),
    );
  }

  // ================= 镜头 =================
  async buildShot() {
    const P = this.panels.shot; if (!P) return; clear(P); this.shotS = makeSync();
    const st = this.store; const s = st.shot(st.ui.selShot);
    if (!s) { P.append(h('div', { class: 'note', style: { padding: '14px 4px' } }, h('b', null, '尚未选择镜头'), h('br'), '在时间线中选择镜头，调整入点、速度、运镜、转场与构图。', h('br'), '可在素材库使用「一键编排」生成镜头。')); return; }
    const clip = st.clip(s.clipId); const r = clip ? this.rt.get(clip.id) : null; const SS = this.shotS; const idx = st.shotsSorted().findIndex((q) => q.id === s.id);
    const U = (fn, key) => st.update((p) => { const q = p.shots.find((x) => x.id === s.id); if (q) fn(q, p); }, { key: key || ('shot:' + s.id) });
    const G = (fn) => () => { const q = st.shot(s.id); return q ? fn(q) : 0; };

    // 入点条
    const strip = h('canvas', { class: 'score', width: 640, height: 44 });
    let drawCount = 0;
    const drawStrip = async () => {
      const q = st.shot(s.id);
      if (!q || !clip) return;
      const drawId = ++drawCount;
      const c = strip.getContext('2d');
      const { width: W, height: H } = strip;
      const dur = clip.info.duration;
      const ui = getComputedStyle(strip);
      const accent = ui.getPropertyValue('--acc').trim();
      let ser = r && r.series;
      c.clearRect(0, 0, W, H);
      if (!ser) {
        c.fillStyle = ui.getPropertyValue('--tx3').trim();
        c.font = '12px sans-serif';
        c.fillText('正在分析画面…', 10, 26);
        try { ser = await getSeries(this.api, this.rt, clip); } catch (_) { /* noop */ }
        if (drawId !== drawCount) return;
        c.clearRect(0, 0, W, H);
      }
      c.fillStyle = c.strokeStyle = accent;
      if (ser) {
        c.globalAlpha = 0.55;
        for (let i = 0; i < ser.count; i++) {
          const x = (i / ser.fps) / dur * W;
          const hh = Math.min(1, ser.frac[i]) * (H - 6);
          c.fillRect(x, H - hh, Math.max(1, W / ser.count), hh);
        }
      }
      const x0 = q.srcIn / dur * W;
      const w = Math.max(3, (q.dur * q.speed) / dur * W);
      c.globalAlpha = 0.28;
      c.fillRect(x0, 0, w, H);
      c.globalAlpha = 1;
      c.lineWidth = 2;
      c.strokeRect(x0 + 1, 1, w - 2, H - 2);
    };
    SS.add(drawStrip); const seekStrip = (e) => { const rc = strip.getBoundingClientRect(); const q = st.shot(s.id); const dur = clip.info.duration; const t = Math.max(0, Math.min(dur - q.dur * q.speed, ((e.clientX - rc.left) / rc.width) * dur - (q.dur * q.speed) / 2)); U((x) => { x.srcIn = +t.toFixed(3); }, 'srcIn:' + s.id); };
    strip.addEventListener('pointerdown', (e) => { seekStrip(e); trackPointer(e, { move: seekStrip }); });

    // 焦点板
    const pad = h('div', { class: 'focus-pad' }); const dot = h('div', { class: 'dot' }); pad.append(dot);
    if (r && r.poster) pad.style.backgroundImage = `url("${this.api.mediaUrl(r.poster)}")`;
    SS.add(() => { const q = st.shot(s.id); if (q) { dot.style.left = (q.focus ? q.focus[0] : 0.5) * 100 + '%'; dot.style.top = (q.focus ? q.focus[1] : 0.5) * 100 + '%'; } });
    const setFocus = (e) => { const rc = pad.getBoundingClientRect(); const fx = Math.max(0, Math.min(1, (e.clientX - rc.left) / rc.width)); const fy = Math.max(0, Math.min(1, (e.clientY - rc.top) / rc.height)); U((x) => { x.focus = [+fx.toFixed(3), +fy.toFixed(3)]; }, 'focus:' + s.id); };
    pad.addEventListener('pointerdown', (e) => { setFocus(e); trackPointer(e, { move: setFocus }); });

    const transOpts = [{ value: 'none', label: '无（硬切）' }, ...TRANSITIONS.map((t) => ({ value: t.id, label: t.name }))];
    const curTrans = () => { const q = st.shot(s.id); return q && q.trans ? q.trans.type : 'none'; };
    const lookOpts = [{ value: 'inherit', label: '跟随全局' }, ...LOOKS.map((l) => ({ value: l.id, label: `${l.cat} · ${l.name}` }))];

    P.append(
      h('div', { class: 'kv shot-info' }, h('b', null, '镜头'), h('span', null, `#${idx + 1}  ·  ${clip ? clip.name : '素材丢失'}`)),
      section('取景', [
        h('div', { class: 'note' }, '曲线表示画面中车辆的占屏比例，高处表示公交更大。拖动选框改变入点。'), strip,
        h('div', { class: 'btns' }, button('✦ 自动选最佳窗口', async () => { const q = st.shot(s.id); const ser = await getSeries(this.api, this.rt, clip); const w = bestWindow(ser, q.dur * q.speed + 0.1, { from: 0 }); if (w) U((x) => { x.srcIn = +w.start.toFixed(3); x.focus = [Math.min(0.7, Math.max(0.3, w.focus[0])), Math.min(0.68, Math.max(0.36, w.focus[1]))]; }, 'best'); else toast('素材太短', 'warn'); this.shotS.run(); }, { cls: 'sm' })),
        h('div', { class: 'note' }, '构图焦点：点击画面中公交所在位置，镜头推拉会以此为中心。'), pad,
      ]),
      section('时间', [
        row('入点(秒)', numInput(SS, { get: G((q) => q.srcIn), set: (v) => U((x) => { x.srcIn = Math.max(0, Math.min(clip.info.duration - 0.1, v)); }, 'srcIn:' + s.id), min: 0, max: clip ? clip.info.duration : 999, step: 0.01, w: 90 })),
        row('时长(秒)', numInput(SS, { get: G((q) => q.dur), set: (v) => this.actions.setShotDur(s.id, v), min: 0.1, max: 60, step: 0.01, w: 90 })),
        slider(SS, { label: '速度', min: 0.25, max: 3, step: 0.01, def: 1, get: G((q) => q.speed || 1), set: (v) => U((x) => { x.speed = v; }, 'speed:' + s.id), fmt: (v) => v.toFixed(2) + '×' }),
        h('div', { class: 'note' }, '速度 < 1 时自动帧混合，慢放更顺滑。'),
      ]),
      section('运镜', [
        row('运动', selectBox(SS, { options: CAM_MOVES.map((m) => ({ value: m.id, label: m.name })), get: G((q) => (q.cam && q.cam.move) || 'push'), set: (v) => U((x) => { x.cam = { ...(x.cam || {}), move: v }; }, 'cam:' + s.id) })),
        slider(SS, { label: '幅度', min: 0, max: 2.5, step: 0.01, def: 1, get: G((q) => (q.cam && q.cam.amount !== undefined ? q.cam.amount : 1)), set: (v) => U((x) => { x.cam = { ...(x.cam || {}), amount: v }; }, 'cam:' + s.id) }),
        slider(SS, { label: '手持抖动', min: 0, max: 2, step: 0.01, def: 0.32, get: G((q) => (q.cam && q.cam.shake !== undefined ? q.cam.shake : 0.35)), set: (v) => U((x) => { x.cam = { ...(x.cam || {}), shake: v }; }, 'cam:' + s.id) }),
        slider(SS, { label: '基础缩放', min: 1, max: 1.8, step: 0.005, def: 1, get: G((q) => (q.cam && q.cam.zoom) || 1), set: (v) => U((x) => { x.cam = { ...(x.cam || {}), zoom: v }; }, 'cam:' + s.id), fmt: (v) => v.toFixed(2) + '×' }),
      ]),
      section('转场（本镜头入场）', idx === 0 ? [h('div', { class: 'note' }, '第一个镜头固定为「光线开幕」从黑场淡入。')] : [
        row('类型', selectBox(SS, { options: transOpts, get: curTrans, set: (v) => U((x) => { x.trans = v === 'none' ? null : { ...(x.trans || {}), type: v, dur: (x.trans && x.trans.dur) || (TRANSITIONS.find((t) => t.id === v) || { dur: 0.3 }).dur }; }, 'trans:' + s.id) })),
        slider(SS, { label: '时长(秒)', min: 0.08, max: 1.2, step: 0.01, def: 0.3, get: G((q) => (q.trans && q.trans.dur) || 0.3), set: (v) => U((x) => { if (x.trans) x.trans.dur = v; }, 'trans:' + s.id), fmt: (v) => v.toFixed(2) }),
        slider(SS, { label: '光效强度', min: 0, max: 2, step: 0.01, def: 1, get: G((q) => (q.trans && q.trans.power !== undefined ? q.trans.power : 1)), set: (v) => U((x) => { if (x.trans) x.trans.power = v; }, 'trans:' + s.id) }),
        row('方向', segmented(SS, { options: [{ value: -1, label: '←' }, { value: 1, label: '→' }], get: G((q) => (q.trans && q.trans.dir && q.trans.dir[0] < 0 ? -1 : 1)), set: (v) => U((x) => { if (x.trans) x.trans.dir = [v, 0]; }, 'trans:' + s.id) })),
        h('div', { class: 'btns' }, button('套用此转场到全部镜头', () => { const q = st.shot(s.id); if (!q || !q.trans) return; st.update((p) => { const arr = [...p.shots].sort((a, b) => a.cut - b.cut); arr.forEach((x, i) => { if (i > 0) x.trans = { ...q.trans }; }); }, { structure: true }); }, { cls: 'sm' })),
      ]),
      section('此镜头调色（覆盖全局）', [
        row('风格', selectBox(SS, { options: lookOpts, get: G((q) => (q.grade && q.grade.look) || 'inherit'), set: (v) => U((x) => { if (v === 'inherit') delete x.grade; else x.grade = { ...(x.grade || {}), look: v }; }, 'sgrade:' + s.id) })),
        slider(SS, { label: '强度', min: 0, max: 1.6, step: 0.01, def: 1, get: G((q) => (q.grade && q.grade.intensity !== undefined ? q.grade.intensity : 1)), set: (v) => U((x) => { if (x.grade) x.grade.intensity = v; }, 'sgrade:' + s.id), fmt: (v) => Math.round(v * 100) + '%' }),
      ]),
      h('div', { class: 'btns', style: { marginTop: '6px' } },
        iconButton('scissors', '在播放头处分割', () => this.actions.split(), 'btn sm'),
        iconButton('trash', '删除镜头', () => this.actions.deleteShot(), 'btn sm')),
    );
    SS.run();
  }

  refreshDynamic() { if (this.musicUpd) this.musicUpd(); }
}
