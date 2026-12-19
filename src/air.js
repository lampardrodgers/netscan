// 干扰演示（从帮助里打开）：在星图里演示同信道的网络怎么轮流占用信道。
// 这是按信号、重叠程度推算的示意，不是抓到的真实数据——每一帧谁在发，普通程序看不到。
import { rivals } from './data.js';

const SPAN = 18; // 时间条显示最近多少秒
const COL = { mine: '#64d2ff', int: '#ff453a', crash: '#ffb340' };
const GAP = 0.5, TURN = 1.8, CRASH = 1.2, WAVES = 4, REACH = 9;
const short = (s) => (s.length > 18 ? s.slice(0, 17) + '…' : s);

export function createAir({ THREE, group, src, vis, ring, glow, reduceMotion }) {
  const panel = document.querySelector('#air'), say = document.querySelector('#airNow'), strip = document.querySelector('#airStrip');
  const waveOf = () => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial({ map: ring, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    m.rotation.x = Math.PI / 2;
    m.visible = false;
    group.add(m);
    return m;
  };
  const waves = [0, 1].map(() => Array.from({ length: WAVES }, waveOf)); // 同一时刻最多两家在发
  const flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: COL.crash, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0 }));
  flash.position.y = 0.55;
  group.add(flash);

  let on = false, cast = [], turn = null, t = 0, clock = 0, log = [], calm = 0, last = null;

  const FREE = '现在没有人和你抢这个信道，想发就发';
  const TEXT = {
    none: () => '还没有连上 WiFi',
    gap: () => (cast.length > 1 ? '信道空出来了，大家准备抢下一个' : FREE),
    mine: () => (cast.length > 1 ? '轮到你了，正在收发数据' : FREE),
    wait: (a) => `“${short(a.ssid)}”正在发，你要等它说完`,
    part: (a) => `“${short(a.ssid)}”占着你的一部分带宽，你只能走窄一点的路`,
    noise: (a) => `“${short(a.ssid)}”的信号混进来像噪声，你的速度变慢`,
    crash: (a) => `你和“${short(a.ssid)}”同时开口，撞车了，两边都要重发`,
  };

  function next() {
    const me = src.me && src.me.g && vis(src.me) ? src.me : null;
    cast = me ? [me, ...rivals(src.aps).filter((a) => a.g && vis(a)).slice(0, 5)] : [];
    if (!me) return { kind: 'none', who: [], dur: 1 };
    if (turn && turn.kind !== 'gap' && turn.kind !== 'none') return { kind: 'gap', who: [], dur: GAP };
    // 影响越大的越常轮到；刚发过的少轮一点，免得老是同一家
    const pool = [{ a: me, w: 1.1 }, ...cast.slice(1).map((a) => ({ a, w: 0.08 + 1.5 * a.score }))].map((x) => ({ ...x, w: x.a === last ? x.w * 0.6 : x.w }));
    let r = Math.random() * pool.reduce((s, x) => s + x.w, 0), a = me;
    if (last == null && cast.length > 1) a = cast[1]; // 一打开先演示影响最大的那家
    else for (const x of pool) { r -= x.w; if (r <= 0) { a = x.a; break; } }
    last = a;
    if (a === me) return { kind: 'mine', who: [me], dur: TURN };
    if (a.how !== 'wait') return { kind: a.how, who: [me, a], dur: TURN }; // 不用排队，但会拖慢
    if (++calm > 3 && Math.random() < 0.4) { calm = 0; return { kind: 'crash', who: [me, a], dur: CRASH }; }
    return { kind: 'wait', who: [a], dur: TURN };
  }

  function draw() {
    const dpr = Math.min(devicePixelRatio, 2), W = strip.clientWidth, H = strip.clientHeight;
    if (!W) return;
    if (strip.width !== Math.round(W * dpr)) { strip.width = Math.round(W * dpr); strip.height = Math.round(H * dpr); }
    const c = strip.getContext('2d'), x0 = 38, row = H / 2, x = (at) => x0 + (1 - (clock - at) / SPAN) * (W - x0);
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, W, H);
    c.font = '12px -apple-system, system-ui, sans-serif';
    c.textBaseline = 'middle';
    ['你', '别人'].forEach((name, i) => {
      c.fillStyle = 'rgba(235,235,245,.85)';
      c.fillText(name, 0, row * (i + 0.5));
      c.fillStyle = 'rgba(255,255,255,.07)';
      c.fillRect(x0, row * i + 3, W - x0, row - 6);
    });
    for (const s of log) {
      const a = Math.max(x0, x(s.from)), b = Math.max(a, x(s.to ?? clock) - 1.5);
      for (const i of s.rows) {
        const slim = i === 0 && (s.kind === 'part' || s.kind === 'noise'); // 还能发，但变慢了
        c.fillStyle = s.kind === 'crash' ? COL.crash : i === 0 ? COL.mine : COL.int;
        c.globalAlpha = slim ? 0.6 : 0.95;
        c.fillRect(a, row * i + (slim ? row * 0.36 : 3), b - a, slim ? row * 0.28 : row - 6);
      }
    }
    c.globalAlpha = 1;
  }

  function start(x) {
    if (log.length) log[log.length - 1].to ??= clock;
    turn = x;
    t = 0;
    if (x.who.length) log.push({ from: clock, to: null, kind: x.kind, rows: x.kind === 'mine' ? [0] : x.kind === 'wait' ? [1] : [0, 1] });
    log = log.filter((s) => s.to == null || clock - s.to < SPAN);
    say.textContent = TEXT[x.kind](x.who[x.who.length - 1]);
    say.className = x.kind;
  }

  const air = {
    get on() { return on; },
    has: (a) => cast.includes(a),
    talking: (a) => !!turn && turn.who.includes(a),
    /** 网络名标签后面跟的状态 */
    word: (a) => (!turn || !cast.includes(a) ? '' : turn.kind === 'crash' && turn.who.includes(a) ? '撞车' : turn.who.includes(a) ? '正在发' : turn.kind === 'gap' ? '准备' : '在等'),
    set(v) {
      if (v === on) return;
      on = v;
      panel.hidden = !v;
      turn = last = null; log = []; cast = []; calm = 0; clock = 0;
      if (v) start(next());
      else { flash.material.opacity = 0; for (const w of waves.flat()) w.visible = false; for (const a of src.aps) if (a.g) a.g.amp = 0; }
    },
    update(dt) {
      if (!on) return;
      clock += dt;
      t += dt;
      // 正在演示的网络消失了，就立刻换下一段
      if (t >= turn.dur || turn.who.some((a) => !a.g || !vis(a))) start(next());
      for (const a of src.aps) if (a.g) a.g.amp += ((turn.who.includes(a) ? 1 : 0) - a.g.amp) * Math.min(1, dt * 9);
      const env = Math.min(1, t * 5, (turn.dur - t) * 5); // 开头结尾各渐变一下
      waves.forEach((set, i) => {
        const a = turn.who[i];
        set.forEach((w, k) => {
          w.visible = !!a && !!a.g;
          if (!w.visible) return;
          const u = reduceMotion ? (k + 1) / WAVES : (t * 0.75 + k / WAVES) % 1;
          const slow = a === src.me && (turn.kind === 'part' || turn.kind === 'noise');
          w.position.set(a.g.group.position.x, 0.06, a.g.group.position.z);
          w.scale.setScalar(0.4 + u * REACH * (slow ? 0.45 : 1));
          w.material.color.set(turn.kind === 'crash' ? COL.crash : a === src.me ? COL.mine : COL.int);
          w.material.opacity = Math.max(0, env) * (1 - u) * (slow ? 0.4 : 0.85);
        });
      });
      const boom = turn.kind === 'crash' ? Math.max(0, 1 - t / CRASH) : 0;
      flash.material.opacity = boom * (reduceMotion ? 0.35 : 0.8);
      flash.scale.setScalar(3 + (1 - boom) * 4);
      draw();
    },
  };
  return air;
}
