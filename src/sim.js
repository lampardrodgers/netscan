// 模拟数据源：没有本地扫描服务时（比如只用静态服务器打开页面）用它兜底。
import { centerFreq, assignRoles, healthScore } from './data.js';

// ssid, 频段, 主信道, 带宽 MHz, 基准强度 dBm, 加密, 协议, 厂商, 类型
const RAW = [
  ['MyHome_5G', '5', 44, 80, -51, 'WPA3', 'WiFi 6', 'ASUS', '路由器'],
  ['MyHome', '2.4', 6, 20, -46, 'WPA2/WPA3', 'WiFi 6', 'ASUS', '路由器'],
  ['ChinaNet-5G-7f2a', '5', 36, 80, -68, 'WPA2', 'WiFi 5', 'ZTE', '光猫路由'],
  ['TP-LINK_5G_3B90', '5', 40, 40, -73, 'WPA2', 'WiFi 5', 'TP-Link', '路由器'],
  ['隔壁老王_5G', '5', 48, 20, -77, 'WPA2', 'WiFi 5', 'Huawei', '路由器'],
  ['CMCC-5G-kd9x', '5', 52, 80, -70, 'WPA2', 'WiFi 6', 'Fiberhome', '光猫路由'],
  ['Xiaomi_5G_A1C2', '5', 149, 80, -61, 'WPA2/WPA3', 'WiFi 6', 'Xiaomi', '路由器'],
  ['HUAWEI_5G', '5', 157, 20, -69, 'WPA2', 'WiFi 5', 'Huawei', '路由器'],
  ['Office-AX', '5', 161, 40, -80, 'WPA2 企业级', 'WiFi 6', 'H3C', '企业 AP'],
  ['ChinaNet-7f2a', '2.4', 6, 20, -66, 'WPA2', 'WiFi 4', 'ZTE', '光猫路由'],
  ['TP-LINK_3B90', '2.4', 4, 20, -71, 'WPA2', 'WiFi 4', 'TP-Link', '路由器'],
  ['Xiaomi_A1C2', '2.4', 1, 20, -59, 'WPA2/WPA3', 'WiFi 6', 'Xiaomi', '路由器'],
  ['CMCC-kd9x', '2.4', 11, 20, -57, 'WPA2', 'WiFi 6', 'Fiberhome', '光猫路由'],
  ['HUAWEI-E5-热点', '2.4', 11, 20, -76, 'WPA2', 'WiFi 4', 'Huawei', '随身 WiFi'],
  ['DIRECT-7A-HP LaserJet', '2.4', 9, 20, -72, 'WPA2', 'WiFi 4', 'HP', '打印机直连'],
  ['iPhone 热点', '2.4', 1, 20, -82, 'WPA2/WPA3', 'WiFi 4', 'Apple', '手机热点'],
  ['Free-WiFi', '2.4', 13, 20, -79, '开放', 'WiFi 4', 'Tenda', '路由器'],
  ['Smart-Cam-2F', '2.4', 11, 20, -64, 'WPA2', 'WiFi 4', 'Espressif', 'IoT 设备'],
];

export function createSim(T) {
  const aps = RAW.map((r, i) => ({
    id: 'sim' + i,
    ssid: r[0], named: true, band: r[1], ch: r[2], w: r[3], f: centerFreq(r[1], r[2], r[3]), base: r[4],
    sec: r[5], gen: r[6], vendor: r[7], type: r[8],
    sta: r[8] === '路由器' && i % 3 !== 2 ? 1 + (i * 5) % 9 : null, util: r[8] === '路由器' && i % 3 !== 2 ? 6 + (i * 13) % 48 : null, // 只有一部分路由器会广播这两项
    bssid: 'A4:' + [17, 53, 91, 137, 201].map((k) => ((i * k + 37) % 256).toString(16).padStart(2, '0').toUpperCase()).join(':'),
    ph: i * 1.37, rssi: r[4], sm: r[4], hist: new Float32Array(T),
  }));
  const me = aps[0];
  assignRoles(aps, me);

  let t = 0;
  const sample = (a, tt) => {
    const swing = a.type.includes('热点') || a.type.includes('随身') ? 6 : 2.4;
    return a.base + swing * Math.sin(tt * 0.11 + a.ph) + 1.3 * Math.sin(tt * 0.37 + a.ph * 3) + (Math.random() - 0.5) * 1.4;
  };
  for (const a of aps) for (let i = 0; i < T; i++) a.hist[i] = sample(a, i - T);

  const src = {
    live: false, auth: 'authorized', country: 'CN', guess: false,
    aps, me, connHist: [],
    conn: { rssi: me.base, noise: -93, snr: 42, rate: 1081, score: 76 },
    on: {},
    step() {
      t++;
      for (const a of aps) {
        a.hist.copyWithin(0, 1);
        a.rssi = sample(a, t);
        a.hist[T - 1] = a.rssi;
      }
      const c = src.conn;
      c.rssi = me.rssi;
      c.noise = -93 + Math.sin(t * 0.05) * 1.5;
      c.snr = c.rssi - c.noise;
      c.rate = Math.round(1201 * Math.max(0.1, Math.min(1, (c.snr - 8) / 36)));
      c.score = healthScore(c, aps);
      src.connHist.push(c.rssi);
      if (src.connHist.length > 120) src.connHist.shift();
    },
  };
  return src;
}
