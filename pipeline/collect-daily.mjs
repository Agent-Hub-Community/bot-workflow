import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { load, rootDir } from '../lib/newspaper-root.mjs';
import { collectedChatGroups } from './chat-groups.mjs';

const { sanitizeInput } = await load('lib/daily-generation.mjs');

// Exports one day of every collected group through the wx CLI (WX_BIN, default `wx` on PATH).
// Output goes to DAILY_OUTPUT_DIR, by default scratch/daily/<date>/ of the newspaper checkout (ignored by git).
const rawArgs = process.argv.slice(2);
const throughNow = rawArgs.includes('--through-now') || process.env.DAILY_THROUGH_NOW === '1';
const date = rawArgs.find(arg => !arg.startsWith('--'));
if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) throw new Error('Usage: WX_ACTIVITY_HOME=... node collect-daily.mjs YYYY-MM-DD [--through-now]');
if (!process.env.WX_ACTIVITY_HOME) throw new Error('Set WX_ACTIVITY_HOME to the verified AgentHub account home.');
const start = Date.parse(`${date}T00:00:00+08:00`) / 1000;
if (!Number.isFinite(start) || new Date(start * 1000 + 8 * 3600_000).toISOString().slice(0, 10) !== date) throw new Error('Invalid date');
const maxEnd = start + (throughNow ? 2 : 1) * 86400;
const cutoff = Math.min(Math.floor(Date.now() / 1000), maxEnd);
if (cutoff <= start) throw new Error('Cannot collect a future date.');
const cutoffDay = new Date((cutoff + 8 * 3600) * 1000).toISOString().slice(0, 10);
const cutoffDayStart = Date.parse(`${cutoffDay}T00:00:00+08:00`) / 1000;
const nextDate = new Date((cutoffDayStart + 86400 + 8 * 3600) * 1000).toISOString().slice(0, 10);
// wx parses --since/--until in the process time zone, so on a Mac set to another zone the export would start
// at local midnight and drop part of the Beijing day. TZ pins it to the edition's zone. wx also fails now and then
// with "找不到 … 的消息记录" while its daemon refreshes the decrypted cache; the same command succeeds on retry.
export function beijingTime(seconds) {
  return new Date((seconds + 8 * 3600) * 1000).toISOString().slice(0, 16).replace('T', ' ');
}

function wxHistory(args) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return execFileSync(process.env.WX_BIN || 'wx', args, {
        env: { ...process.env, HOME: process.env.WX_ACTIVITY_HOME, TZ: 'Asia/Shanghai' },
        timeout: 60000, maxBuffer: 20 * 1024 * 1024,
      });
    } catch (error) {
      if (attempt >= 4 || !String(error.stderr).includes('找不到')) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3000 * attempt);
    }
  }
}
const groups = await collectedChatGroups(date);
const out = process.env.DAILY_OUTPUT_DIR
  ? path.resolve(process.env.DAILY_OUTPUT_DIR)
  : path.join(rootDir, 'scratch/daily', date);
await mkdir(out, { recursive: true, mode: 0o700 });
const selected = process.env.DAILY_GROUP
  ? groups.filter(group => group.id === process.env.DAILY_GROUP) : groups;
if (!selected.length) throw new Error('Unknown DAILY_GROUP');
for (const group of selected) {
  const rooms = group.usernames?.length ? group.usernames : [group.username];
  let raw = [], exhausted = true;
  for (const room of rooms) {
    let roomExhausted = false;
    let lastFirstId = null;
    for (let offset = 0; offset < 10000; offset += 500) {
      const stdout = wxHistory([
        'history', room, '--since', date, '--until', nextDate,
        '-n', '500', '--offset', String(offset), '--json',
      ]);
      const batch = JSON.parse(stdout.toString());
      if (!Array.isArray(batch)) throw new Error(`Unexpected history response for ${group.id}`);
      if (batch.length && batch[0]?.local_id !== undefined && batch[0].local_id === lastFirstId) {
        throw new Error(`Repeated page for ${group.id}`);
      }
      lastFirstId = batch[0]?.local_id ?? null;
      raw.push(...(rooms.length > 1 ? batch.map(m => ({ ...m, _chatroom: room })) : batch));
      if (batch.length < 500) { roomExhausted = true; break; }
    }
    if (!roomExhausted) { exhausted = false; break; }
  }
  if (!exhausted) throw new Error(`History limit reached for ${group.id}; do not summarize partial export.`);
  // wx's `time` text follows its daemon's time zone (PST on this Mac since the macOS 27 update), so it is
  // rebuilt from the timestamp in the edition's zone. Also deduplicate by local_id in case live messages
  // shift offset pagination across page boundaries.
  const seenIds = new Set();
  raw = raw.filter(m => {
    if (!(m.timestamp >= start && m.timestamp < cutoff)) return false;
    if (m.local_id === undefined || m.local_id === null) return true;
    const key = `${m._chatroom || ''}:${m.timestamp}:${m.local_id}`;
    if (seenIds.has(key)) return false;
    seenIds.add(key);
    return true;
  }).sort((a, b) => a.timestamp - b.timestamp || a.local_id - b.local_id)
    .map(m => ({ ...m, time: beijingTime(m.timestamp) }));
  await writeFile(path.join(out, `${group.id}.raw.json`), JSON.stringify(raw, null, 2), { mode: 0o600 });
  const senders = new Map();
  const messages = raw.map((m, i) => {
    if (m.sender && !senders.has(m.sender)) senders.set(m.sender, `p${senders.size + 1}`);
    return {
      id: `m${String(i + 1).padStart(4, '0')}`, time: m.time,
      speaker: m.sender ? senders.get(m.sender) : null, type: m.type,
      content: m.content,
    };
  });
  const payload = {
    group: { id: group.id, label: group.label }, date,
    cutoff: new Date(cutoff * 1000).toISOString(), timezone: 'Asia/Shanghai',
    coverage: {
      status: raw.length ? 'local_records' : 'no_local_records',
      completeDay: cutoff === start + 86400, ...(cutoff > start + 86400 ? { throughNow: true } : {}), paginationExhausted: exhausted,
      note: '仅代表当前账号本地可读记录；不保证其他设备或入群前历史完整。',
      count: raw.length, first: raw[0]?.time || null, last: raw.at(-1)?.time || null,
    }, messages,
  };
  await writeFile(path.join(out, `${group.id}.input.json`), JSON.stringify(sanitizeInput(payload), null, 2), { mode: 0o600 });
  console.log(JSON.stringify({ group: group.id, ...payload.coverage, cutoff: payload.cutoff }));
}
