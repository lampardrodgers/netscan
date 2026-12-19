// 总览页：把连接状态、信噪比趋势、链路质量、信道拥挤程度和走动采点的信号地图放在一页里。
// 数据和 3D 视图用同一个来源（source.js），这个页面是独立的，不改动 index.html / main.js。
import { BANDS, norm, quality, blocks, verdict, overlapFrac, rivals, impact, IMPACT, HOW, linkHealth } from './data.js';
import { createSource } from './source.js';
import { createLink } from './link.js';

const $ = (s) => document.querySelector(s);
// 网络名是别人起的，可能带任何字符，写进页面前一律转义
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
// 图表里只有两种颜色带含义：我的（青）和抢信道的（红），已用配色校验脚本在深色底上验过（色弱也分得开）；
// 其他网络是背景信息，用中性灰，不和前两种抢眼
const GRAY = '#8e8e96';
const COL = { mine: '#3fa9d9', int: '#ec5b56', oth: { '2.4': GRAY, '5': GRAY, '6': GRAY }, good: '#30d158', warn: '#ffb340', bad: '#ff6961' };
const HIST = 120; // 趋势图保留最近 120 秒

const src = await createSource(40);
const state = { band: null, layer: 'sig', view: 'tilt', hover: {} };
const snrHist = [], link = createLink(src, HIST); // 每秒一格；没有读数的格子是 null

// ---------- 提示框 ----------
const tip = $('#tip');
function showTip(html, x, y) {
  tip.innerHTML = html;
  tip.hidden = false;
  const w = tip.offsetWidth, h = tip.offsetHeight;
  tip.style.left = clamp(x + 14, 8, innerWidth - w - 8) + 'px';
  tip.style.top = clamp(y - h - 12, 8, innerHeight - h - 8) + 'px';
}
const hideTip = () => { tip.hidden = true; };

// ---------- 当前连接 ----------
const grade = (v, good, ok) => (v >= good ? COL.good : v >= ok ? COL.warn : COL.bad);
function renderConn() {
  const me = src.me, c = src.conn || {};
  $('#statusText').textContent = src.live ? (src.stale ? '扫描中断' : `实时扫描 · ${src.aps.filter((a) => !a.shadow).length} 个网络`) : '模拟数据';
  $('#statusDot').classList.toggle('warn', !src.live || !!src.stale);
  $('#simBadge').hidden = src.live;
  $('#ssid').textContent = me ? me.ssid : '未连接';
  $('#sub').textContent = me ? `信道 ${me.ch} · ${me.w} MHz${me.gen ? ' · ' + me.gen : ''}` : '';
  const v = verdict(src);
  $('#vTitle').textContent = v.title;
  $('#vText').textContent = v.text;
  $('#score').textContent = me ? c.score : '--';
  $('#arc').style.strokeDashoffset = me ? 213.6 * (1 - c.score / 100) : 213.6;
  $('#arc').style.stroke = c.score >= 75 ? COL.good : c.score >= 50 ? COL.warn : COL.bad;
  $('#tRssi').textContent = me ? Math.round(c.rssi) : '--'; $('#tRssi').style.color = me ? grade(c.rssi, -67, -75) : '';
  $('#tSnr').textContent = me ? Math.round(c.snr) : '--'; $('#tSnr').style.color = me ? grade(c.snr, 25, 15) : '';
  $('#tRate').textContent = me ? c.rate : '--';
  $('#tNoise').textContent = me ? Math.round(c.noise) : '--';
}

// ---------- 折线趋势图（信噪比、延迟共用） ----------
// vals：长度 HIST 的数组，最右边是现在；null 表示那一秒没有读数
const charts = {};
function lineChart(key, el, vals, o) {
  const W = el.clientWidth || 260, H = o.h || 92, pl = 26, pr = 6, pt = 8, pb = 16;
  const iw = W - pl - pr, ih = H - pt - pb;
  const x = (i) => pl + (i / (HIST - 1)) * iw, y = (v) => pt + (1 - clamp((v - o.lo) / (o.hi - o.lo))) * ih;
  let d = '', area = '', pen = false, first = null, last = null;
  vals.forEach((v, i) => {
    if (v === undefined) return; // 正在扫描，读数不算，线直接连过去
    if (v == null) { if (pen) area += `L${x(last).toFixed(1)} ${pt + ih}Z`; pen = false; return; }
    d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`;
    area += pen ? `L${x(i).toFixed(1)} ${y(v).toFixed(1)}` : `M${x(i).toFixed(1)} ${pt + ih}L${x(i).toFixed(1)} ${y(v).toFixed(1)}`;
    pen = true; last = i; first ??= i;
  });
  if (pen) area += `L${x(last).toFixed(1)} ${pt + ih}Z`;
  const grid = o.ticks.map((t) => `<line x1="${pl}" x2="${W - pr}" y1="${y(t)}" y2="${y(t)}" stroke="rgba(255,255,255,.08)"/><text x="${pl - 6}" y="${y(t) + 3.5}" text-anchor="end">${t}</text>`).join('');
  const ref = o.ref ? `<line x1="${pl}" x2="${W - pr}" y1="${y(o.ref.v)}" y2="${y(o.ref.v)}" stroke="rgba(255,255,255,.28)" stroke-dasharray="3 4"/><text class="mid" x="${W - pr}" y="${y(o.ref.v) - 4}" text-anchor="end">${o.ref.label}</text>` : '';
  const lost = (o.lost || []).map((i) => `<line x1="${x(i)}" x2="${x(i)}" y1="${pt + ih - 7}" y2="${pt + ih}" stroke="${COL.bad}" stroke-width="2"/>`).join('');
  const h = state.hover[key];
  let cross = '';
  if (h != null && vals[h] != null) cross = `<line x1="${x(h)}" x2="${x(h)}" y1="${pt}" y2="${pt + ih}" stroke="rgba(255,255,255,.35)"/><circle cx="${x(h)}" cy="${y(vals[h])}" r="4" fill="${o.color}" stroke="#16161a" stroke-width="2"/>`;
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="${esc(o.title)}">
    <defs><linearGradient id="g-${key}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${o.color}" stop-opacity=".26"/><stop offset="1" stop-color="${o.color}" stop-opacity="0"/></linearGradient></defs>
    ${grid}${ref}<path d="${area}" fill="url(#g-${key})"/><path d="${d}" fill="none" stroke="${o.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>${lost}
    ${last != null ? `<circle cx="${x(last)}" cy="${y(vals[last])}" r="3.5" fill="${o.color}" stroke="#16161a" stroke-width="2"/>` : ''}${cross}
    <text x="${pl}" y="${H - 2}">${HIST / 60} 分钟前</text><text x="${W - pr}" y="${H - 2}" text-anchor="end">现在</text></svg>`;
  charts[key] = { pl, iw, vals, fmt: o.fmt };
}
const padded = (arr) => [...Array(Math.max(0, HIST - arr.length)).fill(null), ...arr.slice(-HIST)];

function renderSnr() {
  const vals = padded(snrHist), have = snrHist.filter((v) => v != null);
  const now = have.length ? have[have.length - 1] : null;
  $('#snrNow').textContent = now == null ? '--' : now.toFixed(0);
  $('#snrNow').style.color = now == null ? '' : grade(now, 25, 15);
  const old = snrHist.slice(-90, -45).filter((v) => v != null), recent = snrHist.slice(-10).filter((v) => v != null);
  const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
  const dl = old.length >= 20 && recent.length ? mean(recent) - mean(old) : null;
  $('#snrDelta').textContent = dl == null ? '' : Math.abs(dl) < 1 ? '和一分钟前持平' : `比一分钟前${dl > 0 ? '高' : '低'} ${Math.abs(dl).toFixed(0)} dB`;
  const lo = Math.min(10, Math.floor(Math.min(...have, 10) - 2)), hi = Math.max(45, Math.ceil(Math.max(...have, 45) + 2));
  lineChart('snr', $('#snrChart'), vals, { lo, hi, ticks: [15, 25, 40], color: COL.mine, title: '信噪比趋势', ref: null, fmt: (v) => `${v.toFixed(0)} dB` });
}

function renderLink() {
  const list = link.samples, vals = padded(list.map((s) => (s.scan ? undefined : s.ms))), stamped = padded(list.map((s) => s.ms == null && !s.scan));
  const lost = stamped.map((v, i) => (v === true ? i : -1)).filter((i) => i >= 0);
  const win = list.filter((s) => !s.scan).slice(-60), ok = win.filter((s) => s.ms != null).map((s) => s.ms);
  const sorted = [...ok].sort((a, b) => a - b), med = sorted.length ? sorted[sorted.length >> 1] : null;
  let jit = null;
  if (ok.length > 2) { jit = 0; for (let i = 1; i < ok.length; i++) jit += Math.abs(ok[i] - ok[i - 1]); jit /= ok.length - 1; }
  const loss = win.length ? (100 * (win.length - ok.length)) / win.length : null;
  const set = (id, v, digits, col) => { $(id).textContent = v == null ? '--' : v.toFixed(digits); $(id).style.color = v == null ? '' : col; };
  set('#lMs', med, med != null && med < 10 ? 1 : 0, med == null ? '' : med < 20 ? COL.good : med < 60 ? COL.warn : COL.bad);
  set('#lJit', jit, jit != null && jit < 10 ? 1 : 0, jit == null ? '' : jit < 8 ? COL.good : jit < 25 ? COL.warn : COL.bad);
  set('#lLoss', loss, loss != null && loss > 0 && loss < 10 ? 1 : 0, loss == null ? '' : loss === 0 ? COL.good : loss < 2 ? COL.warn : COL.bad);
  $('#linkNote').textContent = !src.live ? '模拟数据' : !link.ok ? '这台设备上测不了' : link.gateway ? `每秒 ping 路由器 ${link.gateway}` : '正在找路由器…';
  const h = linkHealth(list, src.aps, src.conn ? src.conn.rssi : -60);
  $('#lTag').textContent = src.me && link.ok ? h.title : '';
  $('#lTag').style.color = { steady: COL.good, some: COL.warn, bad: COL.bad }[h.state] || '';
  $('#lText').textContent = src.me && link.ok ? h.text : '';
  const top = Math.max(20, ...ok) * 1.25, step = top > 120 ? 100 : top > 50 ? 50 : top > 24 ? 20 : 10;
  const ticks = []; for (let t = 0; t <= top; t += step) ticks.push(t);
  lineChart('link', $('#linkChart'), vals, { lo: 0, hi: top, ticks, color: '#9fb4ff', title: '到路由器的延迟', lost, fmt: (v) => `${v < 10 ? v.toFixed(1) : v.toFixed(0)} ms` });
}

// ---------- 各信道有多挤 ----------
const range = (a, b, st) => Array.from({ length: Math.floor((b - a) / st) + 1 }, (_, i) => a + i * st);
// 每根柱子：[中心信道, 带宽, 标签]。6 GHz 信道太多，和 3D 视图一样按 80 MHz 一组，末尾剩下的凑不满
function columnsOf(band) {
  if (band === '6') return [...range(7, 215, 16).map((c) => [c, 80, String(c - 6)]), [227, 40, '225'], [233, 20, '233']];
  if (band === '2.4') return range(1, 13, 1).map((c) => [c, 20, String(c)]);
  // 中国大陆不开放 100–144，没人用就不画
  const wide = src.country !== 'CN' || src.aps.some((a) => a.band === '5' && a.ch >= 100 && a.ch <= 144);
  return [...range(36, 64, 4), ...(wide ? range(100, 144, 4) : []), ...range(149, 165, 4)].map((c) => [c, 20, String(c)]);
}
const shownBands = () => ['2.4', '5', '6'].filter((b) => b !== '6' || src.aps.some((a) => a.band === '6'));
function renderBandSeg() {
  const bands = shownBands();
  if (!bands.includes(state.band)) state.band = src.me && bands.includes(src.me.band) ? src.me.band : '2.4';
  $('#bandSeg').innerHTML = bands.map((b) => `<button data-band="${b}" class="${b === state.band ? 'on' : ''}">${BANDS[b].name.replace(' GHz', 'G')}</button>`).join('');
}
let barCols = [];
function renderBars() {
  const el = $('#bars'), band = state.band, W = el.clientWidth || 300, H = 168, pl = 22, pr = 4, pt = 22, pb = 30;
  const aps = src.aps.filter((a) => !a.shadow && a.band === band);
  const bl = src.me && src.me.band === band ? blocks(src) : [], best = bl.find((b) => b.best), cur = bl.find((b) => b.current);
  let slot = 0, prev = null; // prev：上一根柱子的频率上沿
  barCols = columnsOf(band).map(([ch, cw, label]) => {
    const f = BANDS[band].cf(ch), holds = (c) => (band === '6' ? Math.abs(BANDS[band].cf(c) - f) < cw / 2 : c === ch); // 主信道落在这根柱子里
    if (prev != null && f - cw / 2 - prev > 1) slot += 0.7; // 频率不连续的地方留个缺口
    prev = f + cw / 2;
    const on = aps.filter((a) => overlapFrac(a.f, a.w, f, cw) >= 0.25);
    const utils = aps.filter((a) => holds(a.ch) && a.util != null).map((a) => a.util);
    return { label, primary: !!src.me && src.me.band === band && holds(src.me.ch), slot: slot++, on, mine: on.filter((a) => a.role === 'mine' || a.role === 'sib').length, int: on.filter((a) => a.role === 'int').length, oth: on.filter((a) => a.role === 'oth').length,
      util: utils.length ? Math.max(...utils) : null, reco: !!best && best !== cur && overlapFrac(best.f, best.w, f, cw) >= 0.5, here: !!src.me && overlapFrac(src.me.f, src.me.w, f, cw) >= 0.5 };
  });
  const sw = (W - pl - pr) / slot, bw = Math.min(24, sw * 0.64), ih = H - pt - pb;
  const top = Math.max(4, ...barCols.map((c) => c.on.length)), y = (n) => pt + (1 - n / top) * ih;
  const every = Math.ceil(barCols.length / Math.max(3, Math.floor((W - pl - pr) / 30))); // 标签太密就隔几个标一个
  const myI = barCols.findIndex((c) => c.primary);
  let g = [0, Math.round(top / 2), top].map((t) => `<line x1="${pl}" x2="${W - pr}" y1="${y(t)}" y2="${y(t)}" stroke="rgba(255,255,255,.08)"/><text x="${pl - 6}" y="${y(t) + 3.5}" text-anchor="end">${t}</text>`).join('');
  barCols.forEach((c, i) => {
    c.x = pl + (c.slot + 0.5) * sw;
    let n = 0;
    for (const [k, col] of [['mine', COL.mine], ['int', COL.int], ['oth', COL.oth[band]]]) {
      if (!c[k]) continue;
      const y1 = y(n + c[k]), hh = y(n) - y1 - 2; // 段与段之间留 2px
      const isTop = n + c[k] === c.on.length;
      g += `<rect x="${(c.x - bw / 2).toFixed(1)}" y="${y1.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(1, hh).toFixed(1)}" rx="${isTop ? 3.5 : 1}" fill="${col}"/>`;
      n += c[k];
    }
    if (state.hover.bars === i) g += `<rect x="${(c.x - sw / 2).toFixed(1)}" y="${pt - 4}" width="${sw.toFixed(1)}" height="${ih + 4}" fill="rgba(255,255,255,.07)" rx="4"/>`;
    if (c.util != null) g += `<rect x="${c.x - 3}" y="${y(c.on.length) - 15}" width="6" height="6" fill="#fff" transform="rotate(45 ${c.x} ${y(c.on.length) - 12})"/><text class="mid" x="${c.x}" y="${y(c.on.length) - 20}" text-anchor="middle">${c.util}%</text>`;
    // 我在用的那几个信道底下画一道青线，主信道的数字加粗；其余隔几个标一个，并给主信道的数字让位
    if (c.here) g += `<line x1="${(c.x - sw / 2 + 1).toFixed(1)}" x2="${(c.x + sw / 2 - 1).toFixed(1)}" y1="${H - pb + 2}" y2="${H - pb + 2}" stroke="${COL.mine}" stroke-width="2"/>`;
    if (i === myI) g += `<text class="strong" x="${c.x}" y="${H - pb + 15}" text-anchor="middle">${src.me.ch}</text>`;
    else if (i % every === 0 && (myI < 0 || Math.abs(i - myI) * sw > 30)) g += `<text x="${c.x}" y="${H - pb + 15}" text-anchor="middle">${c.label}</text>`;
    if (c.reco) g += `<circle cx="${c.x}" cy="${H - pb + 24}" r="3" fill="none" stroke="${COL.good}" stroke-width="2"/>`;
  });
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="各信道上的网络数量">${g}<text x="${pl - 6}" y="10" text-anchor="end">个</text></svg>`;
  const keys = [[COL.mine, '我的路由器'], [COL.int, '抢信道的'], [COL.oth[band], '其他网络']].map(([c, t]) => `<span><i style="background:${c}"></i>${t}</span>`);
  if (barCols.some((c) => c.util != null)) keys.push('<span><i class="diamond"></i>路由器实测的信道占用率</span>');
  if (barCols.some((c) => c.reco)) keys.push('<span><i class="ringed"></i>建议换到这里</span>');
  $('#barKeys').innerHTML = keys.join('');
}

// ---------- 信道重叠 ----------
let humpShapes = [];
function renderHumps() {
  const el = $('#humps'), band = state.band, W = el.clientWidth || 300, H = 128, pl = 6, pr = 6, pt = 16, pb = 20, ih = H - pt - pb;
  const chs = columnsOf(band);
  // 5 GHz 中间有一大段没人用的频率，切成几段画，免得两头被挤扁
  const segs = [];
  for (const [ch, cw] of chs) {
    const f = BANDS[band].cf(ch), half = cw / 2 + 4, s = segs[segs.length - 1];
    if (s && f - s[1] <= half * 2 + 12) s[1] = f + half; else segs.push([f - half, f + half]);
  }
  const gap = 16, span = segs.reduce((t, s) => t + s[1] - s[0], 0), k = (W - pl - pr - gap * (segs.length - 1)) / span;
  let acc = pl;
  const parts = segs.map(([a, b]) => { const p = { a, b, x0: acc, x1: acc + (b - a) * k }; acc = p.x1 + gap; return p; });
  const xOf = (f) => { const p = parts.find((q) => f <= q.b) || parts[parts.length - 1]; return p.x0 + (clamp(f, p.a, p.b) - p.a) * k; };
  const aps = src.aps.filter((a) => !a.shadow && a.band === band).sort((p, q) => (p.role === 'mine') - (q.role === 'mine') || p.rssi - q.rssi);
  let g = parts.map((p) => `<line x1="${p.x0}" x2="${p.x1}" y1="${H - pb}" y2="${H - pb}" stroke="rgba(255,255,255,.25)"/>`).join('');
  humpShapes = [];
  for (const a of aps) {
    const x0 = xOf(a.f - a.w / 2), x1 = xOf(a.f + a.w / 2);
    if (x1 - x0 < 2) continue;
    const top = pt + (1 - norm(a.sm ?? a.rssi)) * ih, base = H - pb, w = x1 - x0;
    const col = a.role === 'mine' || a.role === 'sib' ? COL.mine : a.role === 'int' ? COL.int : COL.oth[band];
    const hot = state.hover.humps === a.id;
    const d = `M${x0.toFixed(1)} ${base}C${x0.toFixed(1)} ${top.toFixed(1)} ${(x0 + w * 0.16).toFixed(1)} ${top.toFixed(1)} ${(x0 + w * 0.3).toFixed(1)} ${top.toFixed(1)}L${(x1 - w * 0.3).toFixed(1)} ${top.toFixed(1)}C${(x1 - w * 0.16).toFixed(1)} ${top.toFixed(1)} ${x1.toFixed(1)} ${top.toFixed(1)} ${x1.toFixed(1)} ${base}`;
    g += `<path d="${d}Z" fill="${col}" fill-opacity="${hot ? 0.45 : a.role === 'oth' ? 0.14 : 0.24}" stroke="${col}" stroke-width="${a.role === 'mine' || hot ? 2 : 1.4}" stroke-opacity="${a.role === 'sib' ? 0.6 : 1}"/>`;
    if (a.role === 'mine') g += `<text class="strong" x="${clamp((x0 + x1) / 2, 40, W - 40)}" y="${Math.max(10, top - 5)}" text-anchor="middle">${esc(a.ssid.length > 16 ? a.ssid.slice(0, 15) + '…' : a.ssid)}</text>`;
    humpShapes.push({ a, x0, x1, top });
  }
  const every = Math.ceil(chs.length / (W < 300 ? 6 : 9));
  chs.forEach(([ch, , label], i) => { if (i % every === 0 || i === chs.length - 1) g += `<text x="${xOf(BANDS[band].cf(ch))}" y="${H - 5}" text-anchor="middle">${label}</text>`; });
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="各网络占用的频率范围">${g}</svg>`;
}

function renderInts() {
  const ints = rivals(src.aps);
  $('#ints').innerHTML = ints.length
    ? ints.slice(0, 6).map((a) => `<div class="row" title="按信号强弱和重叠推算：${HOW[a.how]}"><i></i><b>${esc(a.ssid)}</b><span>信道 ${a.ch}</span><span>${Math.round(a.rssi)} dBm</span><span class="i${impact(a)}">影响${IMPACT[impact(a)]}</span></div>`).join('')
    : '<div class="none">没有，你的信道很干净。</div>';
}

// ---------- 信号地图：走动采点 ----------
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const RAMP = { // 单一方向由暗到亮：越亮数值越高
  cool: ['#2b2456', '#34489c', '#2f86c9', '#45c8ea', '#bfeffc'].map(hex),
  warm: ['#2d2633', '#6c3342', '#b9493c', '#f18b56', '#ffe4c4'].map(hex),
};
const LAYERS = {
  sig: { name: '信号强度', get: (p) => p.rssi, lo: -90, hi: -40, unit: 'dBm', ramp: 'cool', loWord: '弱', hiWord: '强' },
  snr: { name: '信噪比', get: (p) => p.snr, lo: 5, hi: 45, unit: 'dB', ramp: 'cool', loWord: '差', hiWord: '好' },
  intf: { name: '同信道干扰', get: (p) => p.intf ?? -100, lo: -100, hi: -50, unit: 'dBm', ramp: 'warm', loWord: '没有', hiWord: '很强' },
};
function rampAt(name, t) {
  const r = RAMP[name], s = clamp(t) * (r.length - 1), i = Math.min(r.length - 2, Math.floor(s)), k = s - i;
  return r[i].map((c, j) => Math.round(c + (r[i + 1][j] - c) * k));
}
const survey = { points: [], img: null, demo: false, real: [] }; // real：看示例时，自己采的点先收在这里
try { const saved = JSON.parse(localStorage.getItem('netscan.survey') || 'null'); if (saved) { survey.points = saved.points || []; survey.img = saved.img || null; } } catch { /* 读不了就从空白开始 */ }
function saveSurvey() {
  const points = survey.demo ? survey.real : survey.points; // 示例数据不落盘
  try { localStorage.setItem('netscan.survey', JSON.stringify({ points, img: survey.img })); }
  catch { try { localStorage.setItem('netscan.survey', JSON.stringify({ points, img: null })); } catch { /* 存不下就只留在这次会话里 */ } }
}
function exitDemo() {
  if (survey.demo) Object.assign(survey, { points: survey.real, real: [], demo: false });
}
function renderMap() {
  const L = LAYERS[state.layer], pts = survey.points, cv = $('#heat'), ctx = cv.getContext('2d'), GW = cv.width, GH = cv.height;
  const img = ctx.createImageData(GW, GH);
  if (pts.length) {
    for (let gy = 0; gy < GH; gy++) for (let gx = 0; gx < GW; gx++) {
      const px = (gx + 0.5) / GW, py = (gy + 0.5) / GH;
      let sw = 0, sv = 0, dmin = 9;
      for (const p of pts) {
        const dx = (px - p.x) * 1.5, dy = py - p.y, d2 = dx * dx + dy * dy + 1e-4; // 图是 3:2，横向乘 1.5 让距离不变形
        const w = 1 / (d2 * Math.sqrt(d2));
        sw += w; sv += w * L.get(p);
        if (d2 < dmin) dmin = d2;
      }
      const d = Math.sqrt(dmin), fade = 1 - clamp((d - 0.14) / 0.26); // 离采样点远的地方不硬猜，渐渐淡掉
      const [r, g, b] = rampAt(L.ramp, (sv / sw - L.lo) / (L.hi - L.lo)), o = (gy * GW + gx) * 4;
      img.data[o] = r; img.data[o + 1] = g; img.data[o + 2] = b; img.data[o + 3] = Math.round(fade * fade * (3 - 2 * fade) * 215);
    }
  }
  ctx.putImageData(img, 0, 0);
  $('#pins').innerHTML = pts.map((p, i) => {
    const v = L.get(p), t = (v - L.lo) / (L.hi - L.lo), c = `rgb(${rampAt(L.ramp, t).join(',')})`;
    return `<div class="pin" data-i="${i}" style="left:${(p.x * 100).toFixed(2)}%;top:${(p.y * 100).toFixed(2)}%"><i class="dot" style="background:${c}"></i><span class="val">${state.layer === 'intf' && p.intf == null ? '无' : Math.round(v)}</span><i class="stem" style="height:${Math.round(14 + clamp(t) * 86)}px;background:${c}"></i></div>`;
  }).join('');
  $('#mapEmpty').hidden = pts.length > 0;
  $('#demoBadge').hidden = !survey.demo;
  $('#clearBtn').textContent = survey.demo ? '退出示例' : '清空';
  $('#undoBtn').hidden = $('#demoBtn').hidden = survey.demo;
  const im = $('#planImg');
  im.hidden = !survey.img;
  if (survey.img && im.src !== survey.img) im.src = survey.img;
  $('#lgBar').style.background = `linear-gradient(90deg, ${RAMP[L.ramp].map((c) => `rgb(${c.join(',')})`).join(',')})`;
  $('#lgLo').textContent = `${L.lo} ${L.unit} · ${L.loWord}`;
  $('#lgHi').textContent = `${L.hiWord} · ${L.hi} ${L.unit}`;
  $('#mapNote').textContent = survey.demo ? '这是演示用的假数据，不是你家的测量结果' : pts.length ? `已采 ${pts.length} 个点 · 走到新位置后在图上点一下` : '';
}
function addPoint(x, y) {
  const c = src.conn;
  if (!src.me || !c) return;
  exitDemo(); // 开始真实采样：收起示例，接着自己原来的点继续采
  const ints = src.aps.filter((a) => a.role === 'int' && !a.shadow);
  survey.points.push({ x, y, rssi: Math.round(c.rssi), snr: Math.round(c.snr), intf: ints.length ? Math.round(Math.max(...ints.map((a) => a.rssi))) : null, t: Date.now() });
  saveSurvey();
  renderMap();
}
function loadDemo() {
  const pts = [];
  for (let j = 0; j < 4; j++) for (let i = 0; i < 5; i++) {
    const x = 0.1 + i * 0.2 + ((i * 7 + j * 3) % 5 - 2) * 0.012, y = 0.14 + j * 0.24 + ((i * 3 + j * 5) % 5 - 2) * 0.014;
    const d = Math.hypot((x - 0.28) * 1.5, y - 0.4);
    const rssi = Math.round(-39 - 30 * Math.log10(1 + d * 7) - (x > 0.62 ? 7 : 0) - (y > 0.7 ? 4 : 0));
    pts.push({ x, y, rssi, snr: rssi + 94, intf: Math.round(-92 + 30 * x - 6 * y), t: 0 });
  }
  if (!survey.demo) survey.real = survey.points;
  survey.points = pts; survey.demo = true;
  renderMap();
}
$('#plane').addEventListener('click', (e) => {
  if (e.target.id !== 'heat') return;
  addPoint(clamp(e.offsetX / e.target.clientWidth), clamp(e.offsetY / e.target.clientHeight));
});
$('#undoBtn').addEventListener('click', () => { survey.points.pop(); saveSurvey(); renderMap(); });
$('#clearBtn').addEventListener('click', () => {
  if (survey.demo) exitDemo();
  else {
    if (survey.points.length > 2 && !confirm(`清空已采的 ${survey.points.length} 个点？`)) return;
    survey.points = []; saveSurvey();
  }
  renderMap();
});
$('#demoBtn').addEventListener('click', loadDemo);
$('#demoBtn2').addEventListener('click', loadDemo);
$('#planFile').addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const rd = new FileReader();
  rd.onload = () => { survey.img = rd.result; saveSurvey(); renderMap(); };
  rd.readAsDataURL(file);
  e.target.value = '';
});
$('#layerSeg').addEventListener('click', (e) => {
  const b = e.target.closest('[data-layer]'); if (!b) return;
  state.layer = b.dataset.layer;
  for (const x of $('#layerSeg').children) x.classList.toggle('on', x === b);
  renderMap();
});
$('#viewSeg').addEventListener('click', (e) => {
  const b = e.target.closest('[data-view]'); if (!b) return;
  state.view = b.dataset.view;
  for (const x of $('#viewSeg').children) x.classList.toggle('on', x === b);
  $('#mapwrap').classList.toggle('tilt', state.view === 'tilt');
});
$('#pins').addEventListener('pointermove', (e) => {
  const pin = e.target.closest('.pin'); if (!pin) return hideTip();
  const p = survey.points[+pin.dataset.i];
  showTip(`<b>${p.rssi} dBm · ${quality(p.rssi).word}</b><br>信噪比 ${p.snr} dB<br>同信道干扰 ${p.intf == null ? '没有' : p.intf + ' dBm'}${p.t ? `<br>${new Date(p.t).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })} 采的` : ''}`, e.clientX, e.clientY);
});
$('#pins').addEventListener('pointerleave', hideTip);

// ---------- 图表的悬停 ----------
for (const key of ['snr', 'link']) {
  const el = document.querySelector(`[data-chart="${key}"]`);
  el.addEventListener('pointermove', (e) => {
    const c = charts[key]; if (!c) return;
    const i = Math.round(clamp((e.clientX - el.getBoundingClientRect().left - c.pl) / c.iw) * (HIST - 1));
    state.hover[key] = i;
    const v = c.vals[i], ago = HIST - 1 - i;
    showTip(`<b>${v === undefined ? '正在扫描，不算数' : v == null ? (key === 'link' && link.samples.length > ago ? '这一次没回来' : '没有数据') : c.fmt(v)}</b><br>${ago ? ago + ' 秒前' : '现在'}`, e.clientX, e.clientY);
    key === 'snr' ? renderSnr() : renderLink();
  });
  el.addEventListener('pointerleave', () => { state.hover[key] = null; hideTip(); key === 'snr' ? renderSnr() : renderLink(); });
}
$('#bars').addEventListener('pointermove', (e) => {
  const x = e.clientX - $('#bars').getBoundingClientRect().left;
  let bi = -1, bd = 1e9;
  barCols.forEach((c, i) => { const d = Math.abs(c.x - x); if (d < bd) { bd = d; bi = i; } });
  const c = barCols[bi]; if (!c) return;
  state.hover.bars = bi;
  const names = c.on.slice().sort((p, q) => q.rssi - p.rssi).slice(0, 5).map((a) => esc(a.ssid)).join('、');
  showTip(`<b>信道 ${c.label} · ${c.on.length} 个网络</b>${c.on.length ? `<br>我的 ${c.mine} · 抢信道 ${c.int} · 其他 ${c.oth}` : ''}${c.util != null ? `<br>路由器实测占用 ${c.util}%` : ''}${c.reco ? '<br>建议换到这一段' : ''}${names ? `<br>${names}${c.on.length > 5 ? ' 等' : ''}` : ''}`, e.clientX, e.clientY);
  renderBars();
});
$('#bars').addEventListener('pointerleave', () => { state.hover.bars = null; hideTip(); renderBars(); });
$('#humps').addEventListener('pointermove', (e) => {
  const r = $('#humps').getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
  const hit = humpShapes.filter((s) => x >= s.x0 && x <= s.x1 && y >= s.top - 3).sort((p, q) => (p.x1 - p.x0) - (q.x1 - q.x0) || q.top - p.top)[0];
  state.hover.humps = hit ? hit.a.id : null;
  if (hit) showTip(`<b>${esc(hit.a.ssid)}</b><br>信道 ${hit.a.ch} · ${hit.a.w} MHz<br>${Math.round(hit.a.rssi)} dBm · ${quality(hit.a.rssi).word}`, e.clientX, e.clientY); else hideTip();
  renderHumps();
});
$('#humps').addEventListener('pointerleave', () => { state.hover.humps = null; hideTip(); renderHumps(); });
$('#bandSeg').addEventListener('click', (e) => {
  const b = e.target.closest('[data-band]'); if (!b) return;
  state.band = b.dataset.band;
  renderBandSeg(); renderBars(); renderHumps();
});

// ---------- 数据节拍 ----------
function tick() {
  if (!src.live) for (let i = 0; i < 4; i++) src.step(); // 模拟数据要自己往前走
  snrHist.push(src.me && src.conn ? src.conn.snr : null);
  if (snrHist.length > HIST) snrHist.shift();
  for (const a of src.aps) a.sm = a.sm == null ? a.rssi : a.sm + (a.rssi - a.sm) * 0.5;
  renderConn(); renderSnr(); renderLink(); renderBandSeg(); renderBars(); renderHumps(); renderInts();
}
renderMap();
await link.poll();
tick();
setInterval(async () => { await link.poll(); tick(); }, 1000);
addEventListener('resize', () => { renderSnr(); renderLink(); renderBars(); renderHumps(); });
