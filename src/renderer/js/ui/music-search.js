import { button, h, section, toast } from '../dom.js';

const errorText = (error) => (error.message || String(error)).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');

export function buildMusicSearch({ api, store, player, apply }) {
  const input = h('input', { type: 'search', class: 'tx', placeholder: '输入歌名或歌手', 'aria-label': '歌名或歌手', maxLength: 100, required: true });
  const submit = h('button', { type: 'submit', class: 'btn pri' }, '搜索');
  const form = h('form', { class: 'music-search-form', role: 'search', 'aria-label': '搜索网易云音乐' }, input, submit);
  const searchStatus = h('div', { class: 'note', role: 'status', hidden: true });
  const downloadStatus = h('div', { class: 'note', role: 'status', hidden: true });
  const progress = h('progress', { class: 'music-download-progress', 'aria-label': '歌曲下载中', hidden: true });
  const list = h('ul', { class: 'music-results', 'aria-label': '歌曲搜索结果', hidden: true });
  const pageLabel = h('span', { class: 'note' });
  const prev = button('上一页', () => search(query, page - 1), { cls: 'sm' });
  const next = button('下一页', () => search(query, page + 1), { cls: 'sm' });
  const pagination = h('div', { class: 'music-pagination', hidden: true }, prev, pageLabel, next);
  const quality = h('select', { class: 'sel' },
    h('option', { value: 'standard' }, '128 kbps'),
    h('option', { value: 'higher' }, '192 kbps'),
    h('option', { value: 'exhigh' }, '320 kbps'),
    h('option', { value: 'lossless' }, '无损'));
  quality.value = 'exhigh';
  const openFolder = button('打开下载文件夹', async () => {
    try { await api.invoke('netease:openDownloads'); }
    catch (error) { toast(errorText(error), 'err'); }
  }, { cls: 'sm' });

  const previewTitle = h('strong', { class: 'music-track-title' });
  const previewNotice = h('span', { class: 'note', role: 'status' });
  const audio = h('audio', { controls: true, controlsList: 'nodownload noplaybackrate', hidden: true, preload: 'none', 'aria-label': '网易云歌曲试听' });
  const preview = h('div', { class: 'music-preview', hidden: true }, previewTitle, previewNotice, audio);
  const rows = [];
  let query = '';
  let page = 1;
  let hasNext = false;
  let searching = false;
  let downloading = null;
  let playing = null;
  let previewRequest = 0;

  function announce(element, message, kind = '') {
    element.textContent = message;
    element.hidden = !message;
    element.classList.toggle('bad', kind === 'error');
    element.classList.toggle('good', kind === 'success');
  }

  function updateTrackButtons() {
    for (const { song, listen, use } of rows) {
      const active = playing?.id === song.id;
      listen.textContent = active ? '停止试听' : '试听';
      listen.setAttribute('aria-label', (active ? '停止试听 ' : '试听 ') + song.title);
      use.disabled = downloading !== null;
      use.textContent = downloading === song.id ? '下载中…' : '下载并使用';
    }
  }

  function stopPreview() {
    ++previewRequest;
    playing = null;
    audio.pause();
    if (audio.hasAttribute('src')) {
      audio.removeAttribute('src');
      audio.load();
    }
    audio.hidden = true;
    preview.hidden = true;
    updateTrackButtons();
  }

  function previewError(message) {
    stopPreview();
    preview.hidden = false;
    announce(previewNotice, message, 'error');
  }

  async function listenTo(song) {
    const wasPlaying = playing?.id === song.id;
    stopPreview();
    if (wasPlaying) return;
    const request = previewRequest;
    playing = song;
    updateTrackButtons();
    previewTitle.textContent = song.title;
    previewTitle.title = song.title;
    announce(previewNotice, '正在加载试听…');
    preview.hidden = false;
    try {
      const result = await api.invoke('netease:preview', song.id);
      if (request !== previewRequest) return;
      player.pause();
      audio.src = result.url;
      audio.hidden = false;
      await audio.play();
      if (request === previewRequest) announce(previewNotice, result.trial ? '试听片段' : '正在试听');
    } catch (error) {
      if (request === previewRequest) previewError(error.name === 'NotSupportedError' ? '试听播放失败，请重试。' : errorText(error));
    }
  }

  async function downloadAndApply(song) {
    if (downloading !== null) return;
    const project = store.p;
    const originalMusic = project.music;
    const originalPath = originalMusic.path;
    downloading = song.id;
    quality.disabled = true;
    updateTrackButtons();
    progress.hidden = false;
    announce(downloadStatus, `正在下载《${song.title}》…`);
    try {
      const file = await api.invoke('netease:download', song, quality.value);
      if (project === store.p && originalMusic === project.music && originalPath === project.music.path) {
        stopPreview();
        player.pause();
        apply(file, song);
        const message = `已将《${song.title}》用作背景音乐（${file.quality}）。`;
        announce(downloadStatus, message, 'success');
        toast(message, 'ok');
      } else {
        const message = `已下载《${song.title}》（${file.quality}）。当前音乐已更换，点击「下载并使用」可应用这首歌。`;
        announce(downloadStatus, message, 'success');
        toast(message, 'ok');
      }
    } catch (error) {
      announce(downloadStatus, errorText(error), 'error');
      toast(errorText(error), 'err');
    } finally {
      downloading = null;
      quality.disabled = false;
      progress.hidden = true;
      updateTrackButtons();
    }
  }

  function showSongs(songs) {
    rows.length = 0;
    for (const song of songs) {
      const listen = button('试听', () => listenTo(song), { cls: 'sm' });
      const use = button('下载并使用', () => downloadAndApply(song), { cls: 'sm pri' });
      use.setAttribute('aria-label', '下载并使用 ' + song.title);
      const byline = [song.artist || '未知歌手', song.album].filter(Boolean).join(' · ');
      const seconds = Math.floor(song.duration);
      const time = seconds > 0 ? Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0') : '';
      const item = h('li', { class: 'music-track' },
        h('div', { class: 'music-track-heading' },
          h('strong', { class: 'music-track-title', title: song.title }, song.title),
          h('span', { class: 'note' }, time)),
        h('div', { class: 'music-track-byline', title: byline }, byline),
        h('div', { class: 'btns' }, listen, use));
      rows.push({ song, item, listen, use });
    }
    list.replaceChildren(...rows.map(({ item }) => item));
    list.scrollTop = 0;
    list.hidden = rows.length === 0;
    updateTrackButtons();
  }

  async function search(keywords, targetPage) {
    if (searching) return;
    if (!keywords) {
      announce(searchStatus, '请输入歌名或歌手。', 'error');
      input.focus();
      return;
    }
    searching = true;
    submit.disabled = prev.disabled = next.disabled = true;
    stopPreview();
    announce(searchStatus, '正在搜索…');
    try {
      const result = await api.invoke('netease:search', keywords, targetPage);
      query = keywords;
      page = targetPage;
      hasNext = result.hasNext;
      showSongs(result.songs);
      pagination.hidden = page === 1 && !hasNext;
      pageLabel.textContent = `第 ${page} 页`;
      announce(searchStatus, result.songs.length ? '' : '没有找到歌曲，试试其他歌名或歌手。');
    } catch (error) {
      announce(searchStatus, errorText(error), 'error');
    } finally {
      searching = submit.disabled = false;
      prev.disabled = page === 1;
      next.disabled = !hasNext;
    }
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    search(input.value.trim(), 1);
  });
  audio.addEventListener('error', () => {
    if (playing) previewError('试听播放失败，请检查网络后重试。');
  });
  audio.addEventListener('play', () => player.pause());
  store.on((kind) => { if (kind === 'load') stopPreview(); });

  return {
    el: section('网易云音乐', [
      form,
      h('div', { class: 'music-download-options' }, h('label', { class: 'music-quality' }, '下载音质', quality), openFolder),
      searchStatus, downloadStatus, progress, preview, list, pagination,
    ]),
    stopPreview,
  };
}
