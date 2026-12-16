// Automatically scrolls only the WeChat groups that still have thumbnail-only (_t.dat) images for a target date,
// prompting WeChat 4.x Mac to download full standard (.dat) images to disk before decoding.
// Zero dylib injection, zero protocol hooks; uses native macOS CGEvent scroll + Cmd+F search, restores clipboard & focus.
//
// Usage:
//   WX_ACTIVITY_HOME=/path/to/account-home node "$PIPELINE/warm-wechat-media.mjs" YYYY-MM-DD [--batch BATCH_DIR] [--prompt] [--dry-run]
import { createHash } from 'node:crypto';
import { execFile as execFileCb, spawn } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { chatGroups } from './chat-groups.mjs';
import { imageFileHash } from './wechat-images.mjs';

const execFile = promisify(execFileCb);
const md5 = s => createHash('md5').update(s).digest('hex');
const here = path.dirname(fileURLToPath(import.meta.url));
const swiftSource = path.join(here, 'warm-wechat-ui.swift');
const binaryPath = path.join(os.tmpdir(), 'agenthub-warm-wechat-ui');

async function ensureBinary() {
  const srcStat = await stat(swiftSource);
  const binStat = await stat(binaryPath).catch(() => null);
  if (!binStat || binStat.mtimeMs < srcStat.mtimeMs) {
    await execFile('swiftc', ['-O', swiftSource, '-o', binaryPath], { timeout: 60000 });
  }
  return binaryPath;
}

function groupDisplayNames(cache, groups) {
  const names = new Map();
  const contactEntry = cache['contact/contact.db'];
  if (!contactEntry?.path || !existsSync(contactEntry.path)) return names;
  const db = new DatabaseSync(contactEntry.path, { readOnly: true });
  try {
    const query = db.prepare('SELECT nick_name, remark FROM contact WHERE username = ?');
    for (const g of groups) {
      const row = query.get(g.username);
      const label = (row?.remark || row?.nick_name || '').trim();
      if (label) names.set(g.id, label);
    }
  } finally {
    db.close();
  }
  return names;
}

async function collectPendingTargets(date, { home, batchDir, groups }) {
  const cfg = JSON.parse(await readFile(path.join(home, '.wx-cli/config.json'), 'utf8'));
  const cache = JSON.parse(await readFile(path.join(home, '.wx-cli/cache/_mtimes.json'), 'utf8'));
  const accountDir = realpathSync(path.dirname(cfg.db_dir));
  const attachRoot = path.join(accountDir, 'msg', 'attach');
  const displayNames = groupDisplayNames(cache, groups);
  const shards = Object.entries(cache).filter(([k]) => /^message\/message_\d+\.db$/.test(k)).map(([, v]) => v.path);

  const dayStart = Math.floor(Date.parse(`${date}T00:00:00+08:00`) / 1000);
  const dayEnd = dayStart + 86400;
  const month = date.slice(0, 7);
  const targets = [];

  for (const g of groups) {
    const name = displayNames.get(g.id);
    if (!name) continue;
    const imgDir = path.join(attachRoot, md5(g.username), month, 'Img');
    const existing = new Set(await readdir(imgDir).catch(() => []));
    const table = `Msg_${md5(g.username)}`;
    const hashes = new Set();
    let msgCount = 0;

    // If a batch already ran collect-images, check only thumbnail/missing entries; else scan the date window in DB.
    const batchImagesPath = batchDir ? path.join(path.resolve(batchDir), date, `${g.id}.images.json`) : null;
    if (batchImagesPath && existsSync(batchImagesPath)) {
      const records = JSON.parse(await readFile(batchImagesPath, 'utf8'));
      const needIds = new Set(records.filter(r => r.quality === 'thumbnail' || r.quality === 'missing').map(r => r.local_id));
      if (!needIds.size) continue;
      for (const shard of shards) {
        const db = new DatabaseSync(shard, { readOnly: true });
        try {
          if (!db.prepare('SELECT 1 FROM sqlite_master WHERE name = ?').get(table)) continue;
          const q = db.prepare(`SELECT local_id, packed_info_data FROM [${table}] WHERE local_type = 3 AND create_time >= ?`);
          for (const row of q.all(dayStart)) {
            if (!needIds.has(row.local_id)) continue;
            const h = imageFileHash(row.packed_info_data);
            if (h && !existing.has(`${h}.dat`) && !existing.has(`${h}_h.dat`)) hashes.add(h);
          }
        } finally { db.close(); }
      }
      msgCount = records.length * 8;
    } else {
      for (const shard of shards) {
        const db = new DatabaseSync(shard, { readOnly: true });
        try {
          if (!db.prepare('SELECT 1 FROM sqlite_master WHERE name = ?').get(table)) continue;
          const totalRow = db.prepare(`SELECT COUNT(*) AS n FROM [${table}] WHERE create_time >= ? AND create_time < ?`).get(dayStart, dayEnd);
          msgCount += totalRow?.n || 0;
          const rows = db.prepare(`SELECT packed_info_data FROM [${table}] WHERE local_type = 3 AND create_time >= ? AND create_time < ?`).all(dayStart, dayEnd);
          for (const row of rows) {
            const h = imageFileHash(row.packed_info_data);
            if (h && !existing.has(`${h}.dat`) && !existing.has(`${h}_h.dat`)) hashes.add(h);
          }
        } finally { db.close(); }
      }
    }

    if (hashes.size) {
      // Estimate scroll depth from message count (roughly 12–15 messages per 8-line scroll, capped at 35).
      const maxScrolls = Math.min(35, Math.max(8, Math.ceil(msgCount / 10) + 6));
      targets.push({ id: g.id, name, imgDir, hashes: [...hashes], maxScrolls });
    }
  }
  return targets;
}

export async function warmWechatMedia(date, {
  home = process.env.WX_ACTIVITY_HOME || os.homedir(),
  batchDir = null,
  bundleId = 'com.tencent.xinWeChat',
  prompt = false,
  dryRun = false,
  log = console.log,
} = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) throw new Error('Usage: warm-wechat-media.mjs YYYY-MM-DD [--batch DIR] [--prompt] [--dry-run]');
  const groups = await chatGroups();
  const targets = await collectPendingTargets(date, { home, batchDir, groups });
  if (!targets.length) {
    const res = { ok: true, skipped: true, reason: 'all_original', date, results: [] };
    log(JSON.stringify(res, null, 2));
    return res;
  }
  if (dryRun) {
    const res = {
      ok: true, dryRun: true, date,
      pendingGroups: targets.map(t => ({ id: t.id, name: t.name, thumbnailImages: t.hashes.length, maxScrolls: t.maxScrolls })),
    };
    log(JSON.stringify(res, null, 2));
    return res;
  }

  const bin = await ensureBinary();
  const payload = JSON.stringify({ bundleId, prompt, groups: targets });
  const raw = await new Promise((resolve, reject) => {
    const child = spawn(bin, [], { stdio: ['pipe', 'pipe', 'pipe'] });
    const out = [], err = [];
    child.stdout.on('data', chunk => out.push(chunk));
    child.stderr.on('data', chunk => err.push(chunk));
    child.on('error', reject);
    child.on('close', code => {
      if (code !== 0) reject(new Error(Buffer.concat(err).toString('utf8').trim() || `exit ${code}`));
      else resolve(Buffer.concat(out).toString('utf8').trim());
    });
    child.stdin.end(payload);
  });
  const parsed = JSON.parse(raw);
  log(JSON.stringify({ date, ...parsed }, null, 2));
  return parsed;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const date = args[0];
  const opt = flag => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : null; };
  await warmWechatMedia(date, {
    batchDir: opt('--batch'),
    bundleId: opt('--bundle-id') || 'com.tencent.xinWeChat',
    prompt: args.includes('--prompt'),
    dryRun: args.includes('--dry-run'),
  });
}
