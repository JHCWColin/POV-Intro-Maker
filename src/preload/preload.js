'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

// 允许渲染进程调用的通道白名单
const INVOKE = new Set([
  'sys:info', 'sys:encoders', 'sys:openPath', 'sys:showItem', 'sys:cacheSize', 'sys:clearCache',
  'dialog:openFiles', 'dialog:saveFile', 'dialog:openDir',
  'netease:search', 'netease:preview', 'netease:download', 'netease:openDownloads',
  'fs:readText', 'fs:writeText', 'fs:exists', 'fs:stat', 'fs:listDir', 'fs:readBinary',
  'media:probe', 'media:prepareMusic', 'media:proxy', 'media:thumbs', 'media:sampleFrames', 'media:audioPcm', 'media:cover', 'media:frame',
  'decoder:open', 'decoder:frame', 'decoder:close',
  'export:start', 'export:push', 'export:finish', 'export:cancel', 'export:savePng', 'export:saveJpg',
  'render:start', 'render:cancel', 'test:capture', 'test:mouse', 'test:done', 'app:quit',
]);
const SEND = new Set(['render:ready', 'render:done', 'render:error', 'render:progress', 'render:log']);
const ON = new Set(['media:progress', 'render:progress', 'render:job', 'render:status']);

contextBridge.exposeInMainWorld('pov', {
  pathForFile: (f) => { try { return webUtils.getPathForFile(f); } catch (_) { return ''; } },
  invoke: (ch, ...args) => {
    if (!INVOKE.has(ch)) return Promise.reject(new Error('blocked channel: ' + ch));
    return ipcRenderer.invoke(ch, ...args);
  },
  send: (ch, payload) => { if (SEND.has(ch)) ipcRenderer.send(ch, payload); },
  on: (ch, cb) => {
    if (!ON.has(ch)) return () => {};
    const fn = (ev, payload) => cb(payload);
    ipcRenderer.on(ch, fn);
    return () => ipcRenderer.removeListener(ch, fn);
  },
  mediaUrl: (absPath) => {
    const ext = (absPath.match(/\.[A-Za-z0-9]+$/) || [''])[0];
    const b64 = btoa(String.fromCharCode(...new TextEncoder().encode(absPath))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return 'pov://app/m/' + b64 + ext;
  },
});
