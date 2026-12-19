// 用网页版 src/data.js 生成对照数据，供 Swift 版算法测试逐项比对。
// 运行：node macos/scripts/make-fixtures.mjs
import fs from 'node:fs';
import path from 'node:path';
const here = import.meta.dirname, root = path.join(here, '../..');
// package.json 声明的是 commonjs，直接 import 会被当成 cjs，所以读进来按 ES 模块载入
const D = await import('data:text/javascript,' + encodeURIComponent(fs.readFileSync(path.join(root, 'src/data.js'), 'utf8')));

let seed = 8211;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const CH = { '2.4': [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13], '5': [36, 40, 44, 48, 52, 56, 60, 64, 100, 104, 112, 120, 132, 144, 149, 153, 157, 161, 165], '6': [1, 5, 37, 69, 93, 97, 149, 197, 233] };
const W = { '2.4': [20, 20, 40], '5': [20, 40, 80, 80, 160], '6': [20, 80, 160, 160] };
const NAMES = ['Home', 'Home-5G', 'Home_2.4GHz', 'Home-WiFi6', 'CMCC-kd9x', 'CMCC-kd9x-5G', 'TP-LINK_7055', 'iPhone 热点', '5G', 'WiFi6', 'ChinaNet Plus'];
const hex = (n) => n.toString(16).padStart(2, '0');
const mac = () => [pick([0x60, 0x62, 0xd8, 0xda]), 0xb7, 5, pick([0xc4, 0xf4]), 0x25, pick([1, 7, 16, 30, 120, 255])].map(hex).join(':');

const cases = [];
for (let i = 0; i < 200; i++) {
  const mb = pick(['2.4', '5', '5', '6']);
  const net = (band, id) => {
    const named = rnd() > 0.2, ch = pick(CH[band]), w = pick(W[band]), sec40 = band === '2.4' && w === 40 && rnd() > 0.5 ? pick([1, -1]) : null;
    return { id, ssid: named ? pick(NAMES) : '（隐藏网络）', named, bssid: rnd() > 0.1 ? mac() : '', band, ch, w, sec40, f: D.centerFreq(band, ch, w, sec40), rssi: -35 - Math.floor(rnd() * 60), util: rnd() > 0.6 ? Math.floor(rnd() * 100) : null };
  };
  const me = net(mb, 'me');
  const aps = [me, ...Array.from({ length: Math.floor(rnd() * 14) }, (_, k) => net(rnd() > 0.35 ? mb : pick(['2.4', '5', '6']), 'n' + k))];
  const country = pick(['CN', 'US', 'DE', null]);
  const conn = { rssi: me.rssi, noise: -80 - Math.floor(rnd() * 18) };
  conn.snr = conn.rssi - conn.noise;
  D.assignRoles(aps, me);
  const src = { aps, me, country, conn };
  const busy = rnd() * rnd(), lossy = rnd() * 0.1, base = 1 + rnd() * rnd() * 60; // 到路由器的延迟：从平稳到一直很慢都有
  const link = Array.from({ length: Math.floor(rnd() * 100) }, () => ({ ms: i % 23 === 0 || rnd() < lossy ? null : base * (1 + rnd() * 0.3) + (rnd() < busy ? rnd() * 60 : 0), scan: rnd() < 0.2 }));
  cases.push({
    country, conn: { rssi: conn.rssi, noise: conn.noise }, aps,
    blocks: D.blocks(src).map(({ label, f, w, dfs, raw, current, best }) => ({ label, f, w, dfs, raw, current, best })),
    verdict: D.verdict(src), score: D.healthScore(conn, aps),
    link, health: D.linkHealth(link, aps, conn.rssi), rivals: D.rivals(aps).map((a) => a.id),
  });
}
fs.writeFileSync(path.join(here, '../Tests/fixtures.json'), JSON.stringify(cases));
console.log(`已生成 ${cases.length} 组对照数据`);
