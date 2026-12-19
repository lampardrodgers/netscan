// 实时数据源：轮询本地服务的 /api/scan，把 macOS 扫描代理的结果整理成和模拟数据源一样的结构。
import { centerFreq, assignRoles, guessType, healthScore, impact } from './data.js';

const HIST_EVERY = 12; // 频谱历史每 12 次采样（3 秒）才往后推一格：扫描约 10 秒一次，窗口太短就只能看到平的
const STALE_MS = 30000; // 一次扫描漏掉某个网络很常见，30 秒没再出现才移除
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const getJson = async () => {
  const r = await fetch('/api/scan', { cache: 'no-store' });
  if (!r.ok) throw new Error('本地扫描服务不可用');
  return r.json();
};

export async function createLive(T) {
  let snap = await getJson();
  if (!snap.ok) throw new Error(snap.error || '扫描代理未运行');
  for (let i = 0; i < 30 && !snap.scanAt; i++) { await sleep(500); snap = await getJson(); } // 等第一次扫描结果
  if (!snap.scanAt) throw new Error(snap.error || '扫描没有返回结果');

  const byKey = new Map();
  let steps = 0;
  const src = {
    live: true, histEvery: HIST_EVERY, auth: 'notDetermined', guess: false, stale: false, error: null,
    country: null,
    aps: [], me: null, connHist: [],
    conn: { rssi: -60, noise: -94, snr: 34, rate: 0, score: 0 },
    on: {},
    step() {
      const shift = ++steps % HIST_EVERY === 0;
      for (const a of src.aps) { if (shift) a.hist.copyWithin(0, 1); a.hist[T - 1] = a.rssi; }
      if (src.me) { src.connHist.push(src.conn.rssi); if (src.connHist.length > 120) src.connHist.shift(); }
    },
  };

  // 没有名字也没有 BSSID 时，只能按“频段+信道+带宽+加密+协议”把结果归并成一条
  const keyOf = (n) => n.bssid || (n.ssid ? `${n.ssid}|${n.band}|${n.ch}` : `?|${n.band}|${n.ch}|${n.width}|${n.sec}|${n.phy}`);
  const nameOf = (n) => n.ssid || (n.bssid ? '（隐藏网络）' : `未命名网络 · 信道 ${n.ch}`);

  let lastScanAt = 0, lastIfaceAt = 0, hadIds = null;
  function apply(s) {
    const now = Date.now();
    const added = [], removed = [], changed = new Set();
    const iface = s.iface;
    src.auth = iface.auth;
    src.country = iface.country || (Intl.DateTimeFormat().resolvedOptions().timeZone === 'Asia/Shanghai' ? 'CN' : null);

    if (s.scanAt !== lastScanAt) {
      lastScanAt = s.scanAt;
      // 授权前后同一批网络的标识方式不同（授权后才有 BSSID），切换时清掉旧的，免得同一个网络出现两次
      const hasIds = s.networks.some((n) => n.bssid);
      if (hadIds !== null && hasIds !== hadIds) {
        for (const a of [...src.aps]) {
          if (a.synthetic) continue;
          byKey.delete(a.id);
          src.aps.splice(src.aps.indexOf(a), 1);
          removed.push(a);
        }
      }
      hadIds = hasIds;
      const merged = new Map();
      for (const n of s.networks) {
        if (!n.band || !n.ch) continue;
        n.ssid = (n.ssid || '').replace(/[\u0000-\u001f\u007f\u200b-\u200f\ufeff]/g, '').trim() || null; // 有的隐藏网络会报一串不可见字符当名字
        const k = keyOf(n), old = merged.get(k);
        // 同一个 BSSID 一次会报好几条：有名字的优先，其次取信号强的；两条各自带的信息互相补上
        if (!old) { merged.set(k, n); continue; }
        const [win, lose] = (!!n.ssid - !!old.ssid || n.rssi - old.rssi) > 0 ? [n, old] : [old, n];
        for (const key of ['sta', 'util', 'sec40']) win[key] ??= lose[key];
        merged.set(k, win);
      }
      for (const [k, n] of merged) {
        let a = byKey.get(k);
        const f = centerFreq(n.band, n.ch, n.width, n.sec40);
        if (!a) {
          a = { id: k, hist: new Float32Array(T).fill(n.rssi), sm: n.rssi, role: null, vendor: '', synthetic: false };
          byKey.set(k, a);
          src.aps.push(a);
          added.push(a);
        } else if (a.f !== f || a.w !== n.width || a.band !== n.band) changed.add(a);
        if (!n.ssid && n.bssid && a.named) n.ssid = a.raw; // 这次没报名字，但以前见过
        Object.assign(a, { raw: nameOf(n), named: !!n.ssid, bssid: n.bssid || '', band: n.band, ch: n.ch, w: n.width, f, rssi: n.rssi, sec: n.sec, gen: n.phy, type: guessType(n.ssid || ''), sta: n.sta ?? null, util: n.util || null, /* 有的路由器这一项恒为 0，当作没报 */ seen: now });
      }
      for (const a of [...src.aps]) {
        if (a.synthetic || now - a.seen < STALE_MS) continue;
        byKey.delete(a.id);
        src.aps.splice(src.aps.indexOf(a), 1);
        removed.push(a);
      }
    }

    // 找出“我连的是哪一个”
    let me = null;
    src.guess = false;
    if (iface.power && iface.ch) {
      const real = src.aps.filter((a) => !a.synthetic);
      me = (iface.bssid && byKey.get(iface.bssid)) || (iface.ssid && real.find((a) => a.ssid === iface.ssid && a.band === iface.band && a.ch === iface.ch)) || null;
      if (!me) {
        // 没有名字可对：取同信道里参数一致、强度最接近的那个
        const same = real.filter((a) => a.band === iface.band && a.ch === iface.ch && Math.abs(a.rssi - iface.rssi) < 15);
        same.sort((p, q) => (q.sec === iface.sec) - (p.sec === iface.sec) || Math.abs(p.rssi - iface.rssi) - Math.abs(q.rssi - iface.rssi));
        me = same[0] || null;
        src.guess = !!me;
      }
      let syn = byKey.get('__me__');
      if (!me) {
        if (!syn) {
          syn = { id: '__me__', synthetic: true, hist: new Float32Array(T).fill(iface.rssi || src.conn.rssi), sm: iface.rssi || src.conn.rssi, role: null, vendor: '', type: '', bssid: '' };
          byKey.set('__me__', syn);
          src.aps.push(syn);
          added.push(syn);
        }
        const f = centerFreq(iface.band, iface.ch, iface.width);
        if (syn.f !== undefined && (syn.f !== f || syn.w !== iface.width || syn.band !== iface.band || syn.ssid !== (iface.ssid || '你的 WiFi'))) changed.add(syn); // 换了网络
        Object.assign(syn, { ssid: iface.ssid || '你的 WiFi', named: !!iface.ssid, band: iface.band, ch: iface.ch, w: iface.width, f, sec: iface.sec, gen: iface.phy, seen: now });
        me = syn;
      } else if (syn) {
        byKey.delete('__me__');
        src.aps.splice(src.aps.indexOf(syn), 1);
        removed.push(syn);
      }
      const c = src.conn;
      // 漫游或刚连上的瞬间网卡会报 0，那不是真实读数，沿用上一次的
      if (iface.rssi) c.rssi = me.rssi = iface.rssi; // 网卡读数比扫描结果更新得快
      else me.rssi ||= c.rssi;
      if (iface.noise) c.noise = iface.noise;
      c.snr = c.rssi - c.noise; c.rate = Math.round(iface.txRate);
    } else {
      const syn = byKey.get('__me__');
      if (syn) { byKey.delete('__me__'); src.aps.splice(src.aps.indexOf(syn), 1); removed.push(syn); }
    }
    src.me = me;
    for (const a of src.aps) {
      if (a.synthetic) continue;
      const name = a === me && !a.named ? '你的 WiFi' : a.raw; // 自己连着的那个即使读不到名字也要认得出来
      if (a.ssid !== undefined && a.ssid !== name) changed.add(a);
      a.ssid = name;
    }
    for (const a of assignRoles(src.aps, me)) changed.add(a);
    if (me) src.conn.score = healthScore(src.conn, src.aps);

    for (const a of removed) src.on.remove?.(a);
    for (const a of added) src.on.add?.(a);
    // 模型不用重建、但详情面板上的内容变了
    for (const a of src.aps) {
      const sig = [a.ch, a.sec, a.gen, a.sta, a.util, a.type, a.overlap, a.onPrimary, a.how, impact(a)].join('|');
      if (a.sig !== undefined && a.sig !== sig) src.on.info?.(a);
      a.sig = sig;
    }
    for (const a of changed) if (!added.includes(a) && !removed.includes(a)) src.on.change?.(a);
  }

  apply(snap);
  setInterval(async () => {
    try {
      const s = await getJson();
      src.stale = !s.ok || s.now - s.ifaceAt > 8000 || s.now - s.scanAt > 45000;
      src.error = s.error && (!s.ok || s.now - s.scanAt > 20000) ? s.error : null; // 偶尔一次扫描失败很正常，持续失败才提示
      if (s.ok && (s.ifaceAt !== lastIfaceAt || s.scanAt !== lastScanAt)) { lastIfaceAt = s.ifaceAt; apply(s); }
    } catch { src.stale = true; src.error = '连不上本地扫描服务'; }
  }, 1000);
  return src;
}
