// 选择数据源：优先用本地扫描服务的实时数据，不可用时退回模拟数据。
import { createLive } from './live.js';
import { createSim } from './sim.js';

export async function createSource(T) {
  // 地址后面加 ?demo 可以强制看模拟数据（演示用）
  if (new URLSearchParams(location.search).has('demo')) return createSim(T);
  try {
    return await createLive(T);
  } catch (err) {
    const sim = createSim(T);
    sim.fallbackReason = String(err && err.message ? err.message : err);
    return sim;
  }
}
