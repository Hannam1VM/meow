'use strict';
/* ============================================================
 * MEOW · 存储策略（storage-policy.js）
 * Agent 归属：core-agent
 *
 * 【全局原则】产品（提取结果）不写入 bin/，写入独立的「提取文件夹」。
 * 首次安装指向一个默认目录（用户文档/MEOW-提取），之后允许用户在设置里自定义。
 * bin/ 仅保留应用内部数据（反馈反馈等），不再作为产品目录。
 * ============================================================ */
const path = require('path');
const fs = require('fs');

function getConfigPath(app, ENV_FILE) { return ENV_FILE; }

function create(app, readEnvCfg, writeEnvCfg) {
  const DEFAULT_DIR = path.join(app.getPath('documents'), 'MEOW-提取');
  const KEY = 'extractDir';

  function get() {
    const custom = readEnvCfg()[KEY];
    const dir = (custom && String(custom).trim()) || DEFAULT_DIR;
    return { dir, isDefault: !custom || !String(custom).trim(), defaultDir: DEFAULT_DIR };
  }
  function set(dir) {
    if (!dir || !String(dir).trim()) return { ok: false, message: 'empty path' };
    let d = String(dir).trim();
    try {
      fs.mkdirSync(d, { recursive: true });
      writeEnvCfg({ [KEY]: d });
      return { ok: true, dir: d };
    } catch (e) { return { ok: false, message: e.message }; }
  }
  // 首次安装：确保默认目录存在并落库（用户随后可改）
  function ensureFirstRun() {
    const cur = get();
    try { fs.mkdirSync(cur.dir, { recursive: true }); } catch (_) {}
    if (cur.isDefault) writeEnvCfg({ [KEY]: cur.dir });
    return cur.dir;
  }
  // 结果写盘：按分类建子目录，绝不覆盖源文件
  function writeResults(files) {
    const root = get().dir;
    const written = [];
    const groups = { '课程例题': '课程例题', '作业': '作业', '考试': '考试', '章节测试': '章节测试' };
    files.forEach((f, i) => {
      const sub = groups[f.kind] || '其它';
      const dir = path.join(root, sub);
      fs.mkdirSync(dir, { recursive: true });
      let safe = String(f.name || '').replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 60);
      if (!safe) safe = `结果_${String(i + 1).padStart(2, '0')}`;
      if (!/\.md$/i.test(safe)) safe += '.md';
      const p = path.join(dir, `${String(i + 1).padStart(2, '0')}_${safe}`);
      fs.writeFileSync(p, f.content || '', 'utf8');
      written.push(p);
    });
    return { root, written };
  }
  return { get, set, ensureFirstRun, writeResults, DEFAULT_DIR };
}

module.exports = { create };
