// 开发工具：对所有 .js/.mjs 做语法检查（主进程为 CommonJS，src/renderer 为 ES Module；tools/uitest 里的片段按 async 函数体检查）
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const files = [];
(function walk(d) {
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    if (f.name === 'node_modules' || f.name === 'dist' || f.name === 'fonts' || f.name.startsWith('.')) continue;
    const p = path.join(d, f.name);
    if (f.isDirectory()) walk(p); else if (/\.(m?js)$/.test(f.name)) files.push(p);
  }
})(root);

let bad = 0;
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
for (const f of files) {
  const rel = path.relative(root, f).split(path.sep).join('/');
  if (rel.startsWith('tools/uitest/')) {
    try { new AsyncFunction(fs.readFileSync(f, 'utf8')); } catch (e) { bad++; console.log('FAIL', rel, '\n  ', String(e.message)); }
    continue;
  }
  const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
  if (r.status !== 0) { bad++; console.log('FAIL', rel, '\n', (r.stderr || '').split('\n').slice(0, 5).join('\n')); }
}
console.log(bad ? `${bad} file(s) failed` : `syntax OK (${files.length} files)`);
process.exit(bad ? 1 : 0);
