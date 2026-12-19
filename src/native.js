// macOS App 里的数据源：扫描、合并、关系判断和信道推荐都由 App 算好推进来，这里只负责转成画面需要的结构。
export const isNative = !!window.webkit?.messageHandlers?.netscan;
export const post = (m) => window.webkit.messageHandlers.netscan.postMessage(m);

const HIST_EVERY = 12; // 同 live.js：3 秒推一格，整幅 120 秒
const SLOT_MS = 3000;

export async function createNative(T) {
  addEventListener('error', (e) => post({ type: 'error', message: e.message }));
  addEventListener('unhandledrejection', (e) => post({ type: 'error', message: String(e.reason) }));
  const byId = new Map();
  let shiftedAt = Date.now(), first;
  const ready = new Promise((r) => { first = r; });
  const src = {
    live: true, histEvery: HIST_EVERY, country: null,
    aps: [], me: null, blocks: [], on: {},
    step() {
      for (const a of src.aps) a.hist[T - 1] = a.rssi;
    },
  };
  function push(s) {
    const added = [], changed = [], alive = new Set();
    src.country = s.country ?? null;
    src.blocks = s.blocks;
    // 历史按推送的时间推进，不靠画面刷新：切到列表、画面暂停时也不会断档
    const slots = Math.min(T, Math.floor((Date.now() - shiftedAt) / SLOT_MS));
    if (slots > 0) {
      shiftedAt += slots * SLOT_MS;
      if (slots === T) shiftedAt = Date.now();
      for (const a of src.aps) { a.hist.copyWithin(0, slots); a.hist.fill(a.rssi, T - slots); }
    }
    for (const n of s.networks) {
      alive.add(n.id);
      let a = byId.get(n.id);
      if (!a) {
        a = { hist: new Float32Array(T).fill(n.rssi), sm: n.rssi };
        byId.set(n.id, a);
        src.aps.push(a);
        added.push(a);
      } else if (['band', 'f', 'w', 'role', 'ssid'].some((k) => a[k] !== n[k])) changed.push(a); // 颜色或位置不同了，要重建模型
      Object.assign(a, n);
    }
    const removed = src.aps.filter((a) => !alive.has(a.id));
    for (const a of removed) { byId.delete(a.id); src.aps.splice(src.aps.indexOf(a), 1); }
    src.me = byId.get(s.me) || null;
    for (const a of removed) src.on.remove?.(a);
    for (const a of added) src.on.add?.(a);
    for (const a of changed) src.on.change?.(a);
    first();
  }
  window.netscanView = { push };
  post({ type: 'ready' });
  await ready;
  return src;
}
