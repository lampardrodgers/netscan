// 到路由器的延迟：网页版从本地服务的 /api/link 取，模拟数据时自己造一条看起来合理的曲线。
export function createLink(src, keep = 120) {
  const link = {
    samples: [], gateway: null, ok: false,
    async poll() {
      if (!src.live) {
        const t = (link.n = (link.n ?? 0) + 1);
        link.ok = true;
        link.samples.push({ ms: t % 47 === 46 ? null : 3.2 + Math.random() * 0.6 + (t % 40 < 6 ? 5 + Math.random() * 8 : 0), scan: false });
        if (link.samples.length > keep) link.samples.shift();
        return;
      }
      try {
        const r = await fetch('/api/link', { cache: 'no-store' }).then((x) => x.json());
        Object.assign(link, { ok: !!r.ok, gateway: r.gateway, samples: r.samples.slice(-keep) });
      } catch { link.ok = false; }
    },
  };
  return link;
}
