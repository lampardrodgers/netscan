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

// 由主信道和带宽推算实际占用频段的中心频率（MHz）。
// sec40：2.4 GHz 40 MHz 的副信道方向（1 上 / -1 下），路由器信标里有；拿不到时按信道推断（1–4 只能向上，10 以上只能向下，中间取常见用法）
export function centerFreq(band, ch, w, sec40) {
  const n = Math.max(1, Math.round(w / 20));
  if (band === '2.4') return BANDS['2.4'].cf(ch) + (w >= 40 ? 10 * (sec40 || (ch <= 7 ? 1 : -1)) : 0);
  if (band === '5') {
    const start = ch >= 149 ? 149 : ch >= 100 ? 100 : 36;
    const g = Math.floor(Math.floor((ch - start) / 4) / n);
    return 5000 + 5 * (start + g * n * 4 + (n - 1) * 2);
  }
  const g = Math.floor(Math.floor((ch - 1) / 4) / n);
  return 5950 + 5 * (1 + g * n * 4 + (n - 1) * 2);
}

const overlapMHz = (f1, w1, f2, w2) => Math.max(0, Math.min(f1 + w1 / 2, f2 + w2 / 2) - Math.max(f1 - w1 / 2, f2 - w2 / 2));
// 重叠部分占较窄那一方的比例：判断“是不是在同一段上”用
export const overlapFrac = (f1, w1, f2, w2) => overlapMHz(f1, w1, f2, w2) / Math.min(w1, w2);
// 网络 a 占掉了 [f, w] 这段频谱的多大比例
const shareOf = (a, f, w) => overlapMHz(a.f, a.w, f, w) / w;

const baseName = (ssid) => ssid.replace(/([-_ ]*((2\.4|5(\.\d)?|6)\s?g(hz)?|plus|wi-?fi\s?[4-7]e?))+$/i, '').toLowerCase() || ssid.toLowerCase();

// 同一台路由器会用几乎相同的 BSSID 发出多个网络（访客网络、Mesh 回程、另一个频段），它们不算干扰。
// 常见派生方式两种：末尾加减一个小数；或把首字节改成“本地管理”地址（0x02 位），有的还顺带改第 4 字节。
// 同一批次的邻居光猫前 5 字节也可能一样，所以末尾只允许差 16 以内。
function sameDevice(a, b) {
  const [p, q] = [a, b].map((x) => (x.bssid || '').split(':').map((h) => parseInt(h, 16)));
  if (p.length !== 6 || q.length !== 6 || [...p, ...q].some(Number.isNaN)) return false;
  const local = !!((p[0] | q[0]) & 2);
  if (p[1] !== q[1] || p[2] !== q[2] || (p[0] !== q[0] && !local)) return false;
  const tail = (m, from) => m.slice(from).reduce((t, v) => t * 256 + v, 0);
  const from = local ? 4 : 3;
  return Math.abs(tail(p, from) - tail(q, from)) <= 16;
}

// 给每个网络标上与“我”的关系；返回关系发生变化的网络
export function assignRoles(aps, me) {
  const changed = [];
  for (const a of aps) {
    const overlap = !me || a === me || a.band !== me.band ? 0 : shareOf(a, me.f, me.w); // 占了我多少带宽
    const sibling = me && a !== me && (sameDevice(a, me) || (a.named && me.named && baseName(a.ssid) === baseName(me.ssid)));
    const role = a === me ? 'mine' : sibling ? 'sib' : overlap > 0 ? 'int' : 'oth';
    if (role !== a.role) changed.push(a);
    a.role = role;
    a.overlap = role === 'int' ? overlap : 0;
    // 干扰权重：压在我的主信道（20 MHz，收发都要先等它空闲）上的最伤；只碰到副信道的，按占掉的带宽比例算
    const primary = role === 'int' ? shareOf(a, BANDS[me.band].cf(me.ch), 20) : 0;
    a.onPrimary = primary >= 0.5;
    a.weight = Math.max(a.overlap, primary);
    // 怎么干扰：wait 听得懂对方，要轮流发；part 只压住我的副信道，逼我用更窄的带宽；noise 压到我的主信道但频率错开一点（只有 2.4 GHz 会这样），听起来就是噪声
    a.how = role !== 'int' ? '' : primary === 0 ? 'part' : me.band === '2.4' && a.ch !== me.ch ? 'noise' : primary >= 0.5 ? 'wait' : 'part';
    // 影响可能有多大：信号 × 压住的比例；路由器报了占用率的，再按忙闲加减
    a.score = role !== 'int' ? 0 : norm(a.rssi) * a.weight * (a.util == null ? 1 : 0.6 + 0.008 * a.util);
    a.connected = a === me;
    // 和我同一信道、没有名字的“同机网络”是路由器自己的附属信号（Mesh 回程、管理用等），并进我的网络里，不单独显示
    a.shadow = role === 'sib' && !a.named && a.band === me.band && a.ch === me.ch;
  }
  return changed;
}

// ---------- 谁在影响我、影响了多少 ----------
export const impact = (a) => (a.score >= 0.4 ? 2 : a.score >= 0.2 ? 1 : 0);
export const IMPACT = ['较小', '中等', '较大'];
export const HOW = { wait: '和你轮流发，它忙时你要等', part: '占住你一部分带宽，它忙时你的路变窄', noise: '频率和你错开一点，听起来像噪声' };
export const rivals = (aps) => aps.filter((a) => a.role === 'int').sort((p, q) => q.score - p.score || (p.id < q.id ? -1 : 1));

// 根据到路由器的延迟判断“现在有没有受影响”。samples：每秒一个 { ms（null = 没回来）, scan（当时正在扫描） }。
// 扫描时网卡会离开当前信道，延迟能冲到上百毫秒，那是我们自己造成的，要排除。
export function linkHealth(samples, aps, rssi) {
  const use = samples.filter((s) => !s.scan).slice(-60), ok = use.filter((s) => s.ms != null).map((s) => s.ms).sort((p, q) => p - q);
  const h = { state: 'wait', base: null, slow: 0, count: use.length, title: '正在测…', text: '' };
  if (use.length < 15) return h;
  if (!ok.length) return { ...h, state: 'none', title: '测不到', text: '路由器没有回应，可能是它关闭了 ping。' };
  h.base = ok[Math.floor((ok.length - 1) / 4)]; // 平时的延迟：取靠前四分之一处，不会被一阵阵的变慢带偏
  const limit = h.base + Math.max(4, h.base);
  h.slow = use.filter((s) => s.ms == null || s.ms > limit).length;
  const rate = h.slow / use.length;
  h.state = rate >= 0.3 || h.base >= 40 ? 'bad' : rate >= 0.08 ? 'some' : 'steady';
  h.title = { steady: '平稳', some: '偶尔变慢', bad: '明显变慢' }[h.state];
  const top = rivals(aps)[0];
  h.text = h.state === 'steady' ? '现在没有受到明显影响。'
    : rssi < -75 ? '信号偏弱，更可能是离路由器太远。'
    : top && impact(top) > 0 ? `可能和“${top.ssid}”抢信道有关。`
    : '附近没有明显抢信道的网络，更可能是路由器忙，或者电脑在省电。';
  return h;
}

export function guessType(ssid) {
  if (/iphone|android|热点|hotspot|的手机|honor|redmi|galaxy/i.test(ssid)) return '手机热点';
  if (/^direct-|printer|laserjet|epson|canon/i.test(ssid)) return '打印机直连';
  if (/cam|iot|smart|plug|tuya|esp[_-]/i.test(ssid)) return 'IoT 设备';
  return '';
}

const range = (a, b) => Array.from({ length: (b - a) / 4 + 1 }, (_, i) => a + i * 4);
const CH5 = [...range(36, 64), ...range(100, 144), ...range(149, 165)];
const isDfs = (ch) => ch >= 52 && ch <= 144;
const FULL6 = ['US', 'CA', 'KR', 'BR']; // 其余开放 6 GHz 的地区大多只到信道 93

// 我所在频段里，按我当前带宽划分的可选信道组及其拥挤度
export function blocks(src) {
  if (src.blocks) return src.blocks; // macOS App 里已经算好了
  const { aps, me, country } = src;
  if (!me) return [];
  let cands = [];
  if (me.band === '2.4') {
    // 40 MHz 时要连副信道一起算。1 只能向上、11 只能向下，6 沿用我现在的方向
    const w = me.w >= 40 ? 40 : 20, side = Math.sign(me.f - BANDS['2.4'].cf(me.ch));
    cands = [1, 6, 11].map((c) => ({ label: String(c), f: centerFreq('2.4', c, w, c === 6 ? side : 0), w, dfs: false }));
  } else {
    const five = me.band === '5', n = Math.max(1, Math.round(me.w / 20));
    const chs = five
      ? CH5.filter((ch) => country !== 'CN' || ch < 100 || ch > 144 || (me.ch >= 100 && me.ch <= 144)) // 中国大陆不开放 5 GHz 的 100–144 信道，除非路由器已经在用
      : range(1, FULL6.includes(country) || me.ch > 93 ? 233 : 93);
    const groups = new Map();
    for (const ch of chs) {
      const f = centerFreq(me.band, ch, me.w);
      if (!groups.has(f)) groups.set(f, []);
      groups.get(f).push(ch);
    }
    for (const [f, g] of groups) {
      if (g.length < n) continue; // 凑不满这个带宽的尾巴不能选（例如 160 MHz 的 149–165）
      const last = g[g.length - 1];
      cands.push({ label: n === 1 ? String(g[0]) : `${g[0]}–${last}`, f, w: me.w, dfs: five && g.some(isDfs) });
    }
  }
  if (!cands.length) return [];

  for (const c of cands) {
    c.raw = aps.filter((a) => a.band === me.band && a !== me && a.role !== 'sib').reduce((s, a) => s + norm(a.rssi) * shareOf(a, c.f, c.w), 0);
    c.load = 1 - Math.exp(-c.raw); // 只用来画条：越挤越接近满格，但不会几个信道都顶满分不出高下
    c.mine = overlapFrac(me.f, me.w, c.f, c.w);
  }
  const cur = cands.reduce((p, c) => (c.mine > p.mine || (c.mine === p.mine && Math.abs(c.f - me.f) < Math.abs(p.f - me.f)) ? c : p));
  // 比较用没封顶的原始值；差不多空时优先非 DFS（DFS 遇雷达会断开让出，开机还要先静听）
  const cost = (c) => c.raw + (c.dfs && c !== cur ? 0.15 : 0);
  let best = cands.reduce((p, c) => (cost(c) < cost(p) ? c : p));
  if (cur.raw - cost(best) < Math.max(0.1, cur.raw * 0.15)) best = cur; // 差别不大就不折腾
  for (const c of cands) { c.current = c === cur; c.best = c === best; }
  if (cands.length > 6) {
    const keep = new Set([cur, best, ...[...cands].sort((a, b) => a.raw - b.raw).slice(0, 4)]);
    cands = cands.filter((c) => keep.has(c));
  }
  return cands;
}
// 换过去能少多少干扰（%）
export const gain = (cur, best) => Math.round((1 - best.raw / cur.raw) * 100);
export const ONLY_BLOCK = (w) => `${w} MHz 在这个频段只有这一段可用，嫌挤可以把路由器的带宽调小一档。`;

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
  if (ints.length && bl.length === 1) return { level: 'good', title: `信号${q.word}`, text: `有 ${ints.length} 个邻居和你共用信道。${ONLY_BLOCK(me.w)}` };
  if (ints.length) return { level: 'good', title: `信号${q.word}`, text: `有 ${ints.length} 个邻居和你共用信道，但其他信道也不更空，保持现状即可。` };
  return { level: 'good', title: `信号${q.word}，信道也干净`, text: '当前不需要调整。' };
}

export function healthScore(conn, aps) {
  const snrScore = Math.max(0, Math.min(1, (conn.snr - 10) / 35));
  const pen = Math.min(0.35, aps.filter((a) => a.role === 'int').reduce((s, a) => s + norm(a.rssi) * a.weight * 0.15, 0));
  return Math.max(0, Math.round(100 * (0.25 + 0.75 * snrScore) - 100 * pen));
}
