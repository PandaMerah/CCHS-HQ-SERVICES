const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const https = require('https');
const net = require('net');
const crypto = require('crypto');

const DATA_FILE = path.join(process.cwd(), 'data', 'uptime-monitors.json');
const FALLBACK_FILE = path.join(os.tmpdir(), 'cchs_uptime_monitors.json');
const FIREBASE_RTDB_URL = process.env.FIREBASE_DATABASE_URL || 'https://cchsmeetingdashboard-default-rtdb.asia-southeast1.firebasedatabase.app';
const MAX_HISTORY = 30;

function firebaseRequest(method, bodyObj = null, timeoutMs = 3500) {
  return new Promise((resolve) => {
    if (!FIREBASE_RTDB_URL || FIREBASE_RTDB_URL === 'disabled' || process.env.CCHS_DISABLE_FIREBASE_HYDRATION === '1') {
      return resolve(null);
    }
    let settled = false;
    const finish = (val) => { if (!settled) { settled = true; resolve(val); } };
    try {
      const secret = process.env.FIREBASE_DATABASE_SECRET || process.env.FIREBASE_AUTH_TOKEN || '';
      const baseUrl = FIREBASE_RTDB_URL.replace(/\/+$/, '');
      const targetUrl = `${baseUrl}/uptimeMonitors.json${secret ? `?auth=${encodeURIComponent(secret)}` : ''}`;
      const parsed = new URL(targetUrl);
      const client = parsed.protocol === 'http:' ? http : https;
      const bodyStr = bodyObj ? JSON.stringify(bodyObj) : null;
      const req = client.request({
        hostname: parsed.hostname,
        port: parsed.port || undefined,
        path: parsed.pathname + parsed.search,
        method,
        headers: bodyStr ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(bodyStr) } : {},
        timeout: timeoutMs
      }, (res) => {
        let raw = '';
        res.on('data', (c) => { raw += c; });
        res.on('end', () => {
          try { finish(raw ? JSON.parse(raw) : null); } catch (_) { finish(null); }
        });
      });
      req.on('timeout', () => { try { req.destroy(); } catch (_) {} finish(null); });
      req.on('error', () => finish(null));
      if (bodyStr) req.write(bodyStr);
      req.end();
    } catch (_) { finish(null); }
  });
}

function ensureStore() {
  try {
    const dir = path.dirname(DATA_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    if (!fs.existsSync(DATA_FILE)) {
      fs.writeFileSync(DATA_FILE, JSON.stringify({ monitors: [] }, null, 2), 'utf8');
    }
    return DATA_FILE;
  } catch (e) {
    if (!fs.existsSync(FALLBACK_FILE)) {
      fs.writeFileSync(FALLBACK_FILE, JSON.stringify({ monitors: [] }, null, 2), 'utf8');
    }
    return FALLBACK_FILE;
  }
}

async function readStore() {
  const remote = await firebaseRequest('GET');
  if (remote && Array.isArray(remote.monitors)) {
    try {
      const file = ensureStore();
      fs.writeFileSync(file, JSON.stringify(remote, null, 2), 'utf8');
    } catch (_) {}
    return remote;
  }
  const file = ensureStore();
  try {
    const raw = fs.readFileSync(file, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.monitors)) return parsed;
  } catch (e) {}
  return { monitors: [] };
}

async function writeStore(data) {
  const file = ensureStore();
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
  await firebaseRequest('PUT', data);
}

function pushHistory(monitor, status, latencyMs, timestamp) {
  if (!Array.isArray(monitor.history)) monitor.history = [];
  monitor.history.push({
    t: timestamp,
    s: status,
    ms: typeof latencyMs === 'number' ? Math.round(latencyMs) : null
  });
  if (monitor.history.length > MAX_HISTORY) {
    monitor.history = monitor.history.slice(monitor.history.length - MAX_HISTORY);
  }
}

function evaluateHeartbeatTimeouts(monitors, now) {
  let changed = false;
  for (const m of monitors) {
    if (m.mode !== 'heartbeat') continue;
    const timeoutMs = (Number(m.timeoutSec) || 180) * 1000;
    if (m.lastSeenAt && now - m.lastSeenAt > timeoutMs) {
      if (m.status !== 'down') {
        m.status = 'down';
        m.lastError = `No heartbeat for >${Math.round(timeoutMs / 1000)}s`;
        pushHistory(m, 'down', null, now);
        changed = true;
      }
    }
  }
  return changed;
}

function checkActiveTarget(target, timeoutMs = 8000) {
  return new Promise((resolve) => {
    const start = Date.now();
    if (!target || typeof target !== 'string') {
      return resolve({ ok: false, latencyMs: null, error: 'Missing target' });
    }

    const trimmed = target.trim();
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
      const client = trimmed.startsWith('https://') ? https : http;
      const req = client.get(trimmed, { timeout: timeoutMs }, (res) => {
        res.resume();
        const latencyMs = Date.now() - start;
        const ok = res.statusCode >= 200 && res.statusCode < 500;
        resolve({
          ok,
          latencyMs,
          error: ok ? null : `HTTP ${res.statusCode}`
        });
      });
      req.on('timeout', () => {
        req.destroy();
        resolve({ ok: false, latencyMs: null, error: 'Timeout' });
      });
      req.on('error', (err) => {
        resolve({ ok: false, latencyMs: null, error: err.message || 'Request failed' });
      });
      return;
    }

    // TCP host:port check (default port 80)
    const [host, portStr] = trimmed.split(':');
    const port = Number(portStr) || 80;
    const socket = new net.Socket();
    let settled = false;

    const done = (ok, error) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({
        ok,
        latencyMs: ok ? Date.now() - start : null,
        error: error || null
      });
    };

    socket.setTimeout(timeoutMs);
    socket.on('connect', () => done(true, null));
    socket.on('timeout', () => done(false, 'TCP Timeout'));
    socket.on('error', (err) => done(false, err.message || 'TCP Error'));
    socket.connect(port, host);
  });
}

async function runActiveChecks(targetId = null) {
  const store = await readStore();
  const now = Date.now();
  const targets = store.monitors.filter(
    (m) => m.mode === 'active' && (!targetId || m.id === targetId)
  );
  if (targets.length === 0) return store;

  await Promise.all(
    targets.map(async (m) => {
      // Built-in free DDNS: if target is empty, ping the last public IP reported by the clinic PC
      const effectiveTarget = (m.target && m.target.trim()) || (m.lastIp ? `${m.lastIp}` : '');
      const result = await checkActiveTarget(effectiveTarget);
      m.lastCheckedAt = now;
      m.status = result.ok ? 'up' : 'down';
      m.latencyMs = result.latencyMs;
      m.lastError = result.error;
      if (result.ok) m.lastSeenAt = now;
      pushHistory(m, m.status, m.latencyMs, now);
    })
  );

  await writeStore(store);
  return store;
}

function buildSummary(monitors) {
  let up = 0;
  let down = 0;
  let pending = 0;
  for (const m of monitors) {
    if (m.status === 'up') up++;
    else if (m.status === 'down') down++;
    else pending++;
  }
  const activeCount = up + down;
  const availabilityPct = activeCount > 0 ? Number(((up / activeCount) * 100).toFixed(2)) : 100;
  return { total: monitors.length, up, down, pending, availabilityPct };
}

function createMonitorRecord({ name, code, mode, target, group }) {
  return {
    id: `mon-${crypto.randomBytes(4).toString('hex')}`,
    name,
    code,
    group: String(group || '').trim(),
    mode: mode === 'active' ? 'active' : 'heartbeat',
    target: String(target || '').trim(),
    token: crypto.randomBytes(6).toString('hex'),
    intervalSec: 60,
    timeoutSec: 180,
    status: 'pending',
    latencyMs: null,
    lastSeenAt: null,
    lastCheckedAt: null,
    lastIp: null,
    lastError: null,
    history: []
  };
}

function getClientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) {
    return fwd.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || null;
}

module.exports = async function handler(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const queryAction = url.searchParams.get('action');

  // Support GET heartbeat: /api/uptime?action=heartbeat&id=CLN-001
  if (req.method === 'GET' && queryAction === 'heartbeat') {
    const id = url.searchParams.get('id') || url.searchParams.get('clinicId');
    const token = url.searchParams.get('token');
    const latencyMs = url.searchParams.get('latencyMs') ? Number(url.searchParams.get('latencyMs')) : null;
    return handleHeartbeat(req, res, { id, token, latencyMs, ip: url.searchParams.get('ip') });
  }

  // Support GET check_now (for Vercel Cron or external cron-job.org to trigger active checks)
  if (req.method === 'GET' && queryAction === 'check_now') {
    const store = await runActiveChecks(url.searchParams.get('id') || null);
    return res.status(200).json({
      ok: true,
      monitors: store.monitors,
      summary: buildSummary(store.monitors)
    });
  }

  if (req.method === 'GET') {
    const store = await readStore();
    const now = Date.now();
    if (evaluateHeartbeatTimeouts(store.monitors, now)) {
      await writeStore(store);
    }
    return res.status(200).json({
      monitors: store.monitors,
      summary: buildSummary(store.monitors),
      serverTime: now
    });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const body = req.body || {};
  const action = body.action || queryAction;

  if (action === 'heartbeat') {
    return handleHeartbeat(req, res, body);
  }

  if (action === 'provision') {
    const count = Math.min(250, Math.max(1, Number(body.count) || 1));
    const mode = body.mode === 'active' ? 'active' : 'heartbeat';
    const store = await readStore();
    const existingCodes = new Set(store.monitors.map((m) => (m.code || '').toUpperCase()));
    let seq = store.monitors.length + 1;
    const created = [];

    for (let i = 0; i < count; i++) {
      let code = `CLN-${String(seq).padStart(3, '0')}`;
      while (existingCodes.has(code)) {
        seq++;
        code = `CLN-${String(seq).padStart(3, '0')}`;
      }
      existingCodes.add(code);
      const monitor = createMonitorRecord({
        name: `Clinic Node #${String(seq).padStart(3, '0')}`,
        code,
        mode,
        target: '',
        group: body.group || 'Unassigned'
      });
      store.monitors.push(monitor);
      created.push(monitor);
      seq++;
    }

    await writeStore(store);
    return res.status(200).json({
      ok: true,
      createdCount: created.length,
      monitors: created,
      summary: buildSummary(store.monitors)
    });
  }

  if (action === 'update') {
    const id = String(body.id || '').trim();
    if (!id) return res.status(400).json({ error: 'Monitor id is required' });
    const store = await readStore();
    const monitor = store.monitors.find((m) => m.id === id);
    if (!monitor) return res.status(404).json({ error: 'Monitor not found' });

    if (typeof body.name === 'string' && body.name.trim()) {
      monitor.name = body.name.trim();
    }
    if (typeof body.code === 'string' && body.code.trim()) {
      monitor.code = body.code.trim();
    }
    if (typeof body.group === 'string') {
      monitor.group = body.group.trim();
    }
    if (body.mode === 'active' || body.mode === 'heartbeat') {
      monitor.mode = body.mode;
    }
    if (typeof body.target === 'string') {
      monitor.target = body.target.trim();
    }

    await writeStore(store);
    return res.status(200).json({ ok: true, monitor, summary: buildSummary(store.monitors) });
  }

  if (action === 'add') {
    const name = String(body.name || '').trim();
    if (!name) return res.status(400).json({ error: 'Clinic name is required' });

    const store = await readStore();
    const code = String(body.code || '').trim() || `CLN-${String(store.monitors.length + 1).padStart(3, '0')}`;
    const mode = body.mode === 'active' ? 'active' : 'heartbeat';
    const monitor = {
      id: `mon-${crypto.randomBytes(4).toString('hex')}`,
      name,
      code,
      mode,
      target: String(body.target || '').trim(),
      token: String(body.token || '').trim() || crypto.randomBytes(6).toString('hex'),
      intervalSec: Math.max(15, Number(body.intervalSec) || 60),
      timeoutSec: Math.max(30, Number(body.timeoutSec) || 180),
      status: 'pending',
      latencyMs: null,
      lastSeenAt: null,
      lastCheckedAt: null,
      lastIp: null,
      lastError: null,
      history: []
    };

    store.monitors.push(monitor);
    await writeStore(store);
    return res.status(200).json({ ok: true, monitor, summary: buildSummary(store.monitors) });
  }

  if (action === 'bulk_import') {
    const items = Array.isArray(body.clinics) ? body.clinics : [];
    if (items.length === 0) return res.status(400).json({ error: 'No clinics provided' });

    const store = await readStore();
    const added = [];
    for (const item of items) {
      const name = String(item.name || '').trim();
      if (!name) continue;
      const code = String(item.code || '').trim() || `CLN-${String(store.monitors.length + 1).padStart(3, '0')}`;
      const mode = item.mode === 'active' ? 'active' : 'heartbeat';
      const monitor = {
        id: `mon-${crypto.randomBytes(4).toString('hex')}`,
        name,
        code,
        mode,
        target: String(item.target || '').trim(),
        token: crypto.randomBytes(6).toString('hex'),
        intervalSec: 60,
        timeoutSec: 180,
        status: 'pending',
        latencyMs: null,
        lastSeenAt: null,
        lastCheckedAt: null,
        lastIp: null,
        lastError: null,
        history: []
      };
      store.monitors.push(monitor);
      added.push(monitor);
    }
    await writeStore(store);
    return res.status(200).json({ ok: true, addedCount: added.length, summary: buildSummary(store.monitors) });
  }

  if (action === 'delete') {
    const id = String(body.id || '').trim();
    const store = await readStore();
    const before = store.monitors.length;
    store.monitors = store.monitors.filter((m) => m.id !== id);
    if (store.monitors.length === before) {
      return res.status(404).json({ error: 'Monitor not found' });
    }
    await writeStore(store);
    return res.status(200).json({ ok: true, summary: buildSummary(store.monitors) });
  }

  if (action === 'check_now') {
    const store = await runActiveChecks(body.id || null);
    return res.status(200).json({
      ok: true,
      monitors: store.monitors,
      summary: buildSummary(store.monitors)
    });
  }

  return res.status(400).json({ error: 'Unknown action' });
};

async function handleHeartbeat(req, res, payload) {
  const rawId = String(payload.id || payload.clinicId || '').trim();
  const idOrCode = rawId.toLowerCase();
  if (!idOrCode) {
    return res.status(400).json({ error: 'Missing clinic id or code' });
  }

  const store = await readStore();
  let monitor = store.monitors.find(
    (m) => m.id.toLowerCase() === idOrCode || (m.code && m.code.toLowerCase() === idOrCode)
  );

  // Auto-register unknown clinic node on first heartbeat so 200 clinics can self-onboard
  if (!monitor) {
    monitor = createMonitorRecord({
      name: `Clinic Node (${rawId})`,
      code: rawId.toUpperCase(),
      mode: 'heartbeat',
      target: '',
      group: 'Auto-Registered'
    });
    store.monitors.push(monitor);
  } else if (monitor.token && payload.token && payload.token !== 'YOUR_TOKEN' && payload.token !== monitor.token) {
    return res.status(403).json({ error: 'Invalid heartbeat token' });
  }

  const now = Date.now();
  monitor.status = 'up';
  monitor.lastSeenAt = now;
  monitor.lastCheckedAt = now;
  monitor.lastIp = payload.ip || getClientIp(req);
  monitor.lastError = null;
  if (typeof payload.latencyMs === 'number' && !Number.isNaN(payload.latencyMs)) {
    monitor.latencyMs = Math.round(payload.latencyMs);
  }
  pushHistory(monitor, 'up', monitor.latencyMs, now);
  await writeStore(store);

  return res.status(200).json({
    ok: true,
    id: monitor.id,
    code: monitor.code,
    status: monitor.status,
    serverTime: now
  });
}

module.exports.runActiveChecks = runActiveChecks;
