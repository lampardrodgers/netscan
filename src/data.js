// 模拟数据源和实时数据源共用的常量与计算。

export const BANDS = {
  '2.4': { name: '2.4 GHz', f0: 2400, f1: 2495, cf: (c) => (c === 14 ? 2484 : 2407 + 5 * c), ticks: [1, 6, 11] },
  '5': { name: '5 GHz', f0: 5150, f1: 5895, cf: (c) => 5000 + 5 * c, ticks: [36, 52, 64, 100, 132, 149, 165] },
  '6': { name: '6 GHz', f0: 5945, f1: 7125, cf: (c) => 5950 + 5 * c, ticks: [1, 33, 65, 97, 129, 161, 193, 225] },
};

export const norm = (rssi) => Math.max(0, Math.min(1, (rssi + 95) / 60));

// 把 dBm 翻译成人话
export const quality = (rssi) =>
  rssi >= -55 ? { word: '很强', lv: 3 } : rssi >= -67 ? { word: '良好', lv: 2 } : rssi >= -75 ? { word: '一般', lv: 1 } : { word: '很弱', lv: 0 };

// 由主信道和带宽推算实际占用频段的中心频率（MHz）
export function centerFreq(band, ch, w) {
  const n = Math.max(1, Math.round(w / 20));
  if (band === '2.4') return BANDS['2.4'].cf(ch);
  if (band === '5') {
    const start = ch >= 149 ? 149 : ch >= 100 ? 100 : 36;
    const g = Math.floor(Math.floor((ch - start) / 4) / n);
    return 5000 + 5 * (start + g * n * 4 + (n - 1) * 2);
  }
  const g = Math.floor(Math.floor((ch - 1) / 4) / n);
  return 5950 + 5 * (1 + g * n * 4 + (n - 1) * 2);
}

export const overlapFrac = (f1, w1, f2, w2) => {
  const lo = Math.max(f1 - w1 / 2, f2 - w2 / 2);
  const hi = Math.min(f1 + w1 / 2, f2 + w2 / 2);
  return Math.max(0, hi - lo) / Math.min(w1, w2);
};

const baseName = (ssid) => ssid.replace(/[-_ ]?(2\.4g|5g|6g|5ghz|plus|wifi6)$/i, '').toLowerCase();

// 同一台路由器会用几乎相同的 BSSID 发出多个网络（访客网络、Mesh 回程、另一个频段），它们不算干扰
function sameDevice(a, b) {
  if (!a.bssid || !b.bssid) return false;
  const p = a.bssid.toLowerCase().split(':'), q = b.bssid.toLowerCase().split(':');
  if (p.length !== 6 || q.length !== 6) return false;
  const diff = [0, 1, 2, 3, 4, 5].filter((i) => p[i] !== q[i]);
  return diff.length <= 1 || (diff.length === 2 && diff[0] === 0);
}

// 给每个网络标上与“我”的关系；返回关系发生变化的网络
export function assignRoles(aps, me) {
  const changed = [];
  for (const a of aps) {
    const overlap = !me || a === me || a.band !== me.band ? 0 : overlapFrac(a.f, a.w, me.f, me.w);
    const sibling = me && a !== me && (sameDevice(a, me) || (a.named && me.named && baseName(a.ssid) === baseName(me.ssid)));
    const role = a === me ? 'mine' : sibling ? 'sib' : overlap > 0 ? 'int' : 'oth';
    if (role !== a.role) changed.push(a);
    a.role = role;
    a.overlap = role === 'int' ? overlap : 0;
    a.connected = a === me;
    // 和我同一信道、没有名字的“同机网络”是路由器自己的附属信号（Mesh 回程、管理用等），并进我的网络里，不单独显示
    a.shadow = role === 'sib' && !a.named && a.band === me.band && a.ch === me.ch;
  }
  return changed;
}

export function guessType(ssid) {
  if (/iphone|android|热点|hotspot|的手机|honor|redmi|galaxy/i.test(ssid)) return '手机热点';
  if (/^direct-|printer|laserjet|epson|canon/i.test(ssid)) return '打印机直连';
  if (/cam|iot|smart|plug|tuya|esp[_-]/i.test(ssid)) return 'IoT 设备';
  return '';
}

const B5_80 = [['36–48', 42, false], ['52–64', 58, true], ['100–112', 106, true], ['116–128', 122, true], ['132–144', 138, true], ['149–161', 155, false]];
const CH5 = [36, 40, 44, 48, 52, 56, 60, 64, 100, 104, 108, 112, 116, 120, 124, 128, 132, 136, 140, 144, 149, 153, 157, 161, 165];
const isDfs = (ch) => ch >= 52 && ch <= 144;

// 我所在频段里，按我当前带宽划分的可选信道组及其拥挤度
export function blocks(src) {
  const { aps, me, country } = src;
  if (!me) return [];
  const cn = country === 'CN'; // 中国大陆不开放 5 GHz 的 100–144 信道
  let cands = [];
  if (me.band === '2.4') {
    cands = [1, 6, 11].map((c) => ({ label: String(c), f: 2407 + 5 * c, w: 20, dfs: false }));
  } else if (me.band === '5') {
    if (me.w >= 80) {
      cands = B5_80.filter((b) => !cn || b[1] < 100 || b[1] > 144).map(([label, c, dfs]) => ({ label, f: 5000 + 5 * c, w: 80, dfs }));
    } else {
      const seen = new Map();
      for (const ch of CH5) {
        if (cn && ch >= 100 && ch <= 144) continue;
        const f = centerFreq('5', ch, me.w);
        if (!seen.has(f)) seen.set(f, { first: ch, last: ch, f, w: me.w, dfs: isDfs(ch) });
        else seen.get(f).last = ch;
      }
      cands = [...seen.values()].map((c) => ({ label: c.first === c.last ? String(c.first) : `${c.first}–${c.last}`, f: c.f, w: c.w, dfs: c.dfs }));
    }
  } else return [];

  for (const c of cands) {
    const load = aps.filter((a) => a.band === me.band && a !== me && a.role !== 'sib').reduce((s, a) => s + norm(a.rssi) * overlapFrac(a.f, a.w, c.f, c.w), 0);
    c.load = Math.min(1, load / 1.2);
    c.mine = overlapFrac(me.f, me.w, c.f, c.w);
  }
  const cur = cands.reduce((p, c) => (c.mine > p.mine || (c.mine === p.mine && Math.abs(c.f - me.f) < Math.abs(p.f - me.f)) ? c : p));
  let best = cands.reduce((p, c) => (c.load < p.load ? c : p));
  if (best.load > cur.load - 0.08) best = cur; // 差别不大就不折腾
  for (const c of cands) { c.current = c === cur; c.best = c === best; }
  if (cands.length > 6) {
    const keep = new Set([cur, best, ...[...cands].sort((a, b) => a.load - b.load).slice(0, 4)]);
    cands = cands.filter((c) => keep.has(c));
  }
  return cands;
}

// 一句话结论：先说结果，再说怎么办
export function verdict(src) {
  const { me, aps, conn } = src;
  if (!me) return { level: 'warn', title: '还没有连上 WiFi', text: `周围发现 ${aps.length} 个网络。` };
  const q = quality(conn.rssi);
  const ints = aps.filter((a) => a.role === 'int');
  const bl = blocks(src), cur = bl.find((b) => b.current), best = bl.find((b) => b.best);
  if (q.lv === 0) return { level: 'bad', title: '信号很弱', text: '离路由器太远或隔墙太多。靠近一些，或者加一台中继 / Mesh 节点。' };
  if (ints.length && best && cur && best !== cur) {
    return { level: 'warn', title: `信号${q.word}，但信道拥挤`, text: `有 ${ints.length} 个邻居的 WiFi 和你挤在同一段信道，把路由器换到信道 ${best.label} 会更清净。` };
  }
  if (q.lv === 1) return { level: 'warn', title: '信号一般', text: '位置离路由器稍远，靠近一些会更稳。' };
  if (ints.length) return { level: 'good', title: `信号${q.word}`, text: `有 ${ints.length} 个邻居和你共用信道，但其他信道也不更空，保持现状即可。` };
  return { level: 'good', title: `信号${q.word}，信道也干净`, text: '当前不需要调整。' };
}

export function healthScore(conn, aps) {
  const snrScore = Math.max(0, Math.min(1, (conn.snr - 10) / 35));
  const pen = Math.min(0.35, aps.filter((a) => a.role === 'int').reduce((s, a) => s + norm(a.rssi) * a.overlap * 0.15, 0));
  return Math.max(0, Math.round(100 * (0.25 + 0.75 * snrScore) - 100 * pen));
}
