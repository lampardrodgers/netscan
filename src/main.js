import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { BANDS, norm, quality, blocks, gain, verdict, overlapFrac, ONLY_BLOCK, rivals, impact, IMPACT, HOW, linkHealth } from './data.js';
import { createSource } from './source.js';
import { isNative, post } from './native.js';
import { createAir } from './air.js';
import { createLink } from './link.js';

const T = 40; // 频谱历史切片数
const STEP = 0.25; // 采样间隔（秒）
const $ = (s) => document.querySelector(s);
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const ADD = THREE.AdditiveBlending;
const rad = THREE.MathUtils.degToRad;

if (isNative) document.body.classList.add('embed'); // 在 macOS App 里只留三维画面，面板由 App 的原生界面提供
const src = await createSource(T); // 实时扫描优先，不可用时是模拟数据
const SPAN = Math.round(T * STEP * (src.histEvery || 1)); // 频谱历史覆盖多少秒

// 画哪些频段、信道在启动时就定下来了。首次扫描漏掉、之后才出现的（6 GHz、5 GHz 100–144），记下来并重新载入一次
let keep = {};
try { keep = JSON.parse(sessionStorage.getItem('netscan.keep')) || {}; } catch { /* 读不了就当没有 */ }
const isMid5 = (a) => a.band === '5' && a.ch >= 100 && a.ch <= 144;
const HAS6 = !!keep.has6 || src.aps.some((a) => a.band === '6'); // 没有 6 GHz 网络时（比如中国大陆）就不给它留位置
const WIDE5 = src.country !== 'CN' || !!keep.wide5 || src.aps.some(isMid5); // 中国大陆不开放 5 GHz 的 100–144 信道：没人用就不画
function ensureShown(a) {
  const has6 = HAS6 || a.band === '6', wide5 = WIDE5 || isMid5(a);
  if (has6 === HAS6 && wide5 === WIDE5) return;
  try { sessionStorage.setItem('netscan.keep', JSON.stringify({ has6, wide5, mode: state.mode, band: state.band })); } catch { return; } // 记不住就别重载，免得反复刷新
  location.reload();
}

// ---------- 配色与坐标映射 ----------
const BAND_COL = { '2.4': 0xbf5af2, '5': 0x409cff, '6': 0x30d158 }; // 苹果系统色
const BAND_TEXT = { '2.4': '#e2a6ff', '5': '#7dbcff', '6': '#5ee07f' };
const ROLE_COL = { mine: 0x64d2ff, sib: 0x64d2ff, int: 0xff453a };
const colorOf = (a) => (a.role === 'oth' ? BAND_COL[a.band] : ROLE_COL[a.role]);
const cssCol = (n) => '#' + n.toString(16).padStart(6, '0');
const ROLE_TEXT = { mine: '当前连接', int: '抢信道', sib: '同一路由', oth: '—' };
const ROLE_ORDER = ['mine', 'int', 'sib', 'oth']; // 列表按“关系”排序时的先后
const dimOf = (a) => (a.role === 'oth' ? 0.8 : a.role === 'sib' ? 0.55 : 1);

const SHOWN = HAS6 ? ['2.4', '5', '6'] : ['2.4', '5'];
const SECT = HAS6 ? { '2.4': [0, 100], '5': [112, 268], '6': [280, 348] } : { '2.4': [8, 128], '5': [148, 344] };
// “横向 = 信道”的两个视图（拥堵、频谱）里，每个频段是一个独立的组：宽屏左右并排，窄屏前后排成几排、每排占满宽度
const BW = HAS6 ? { '2.4': 6, '5': 12.5, '6': 7.5 } : { '2.4': 8.5, '5': 18.5 }; // 并排时各频段的宽度
const BGAP = HAS6 ? 1.5 : 2, PW = 15; // 并排时的间隔；成排时每排的宽度
const BX = {};
{
  let x = -(SHOWN.reduce((t, b) => t + BW[b], 0) + BGAP * (SHOWN.length - 1)) / 2;
  for (const b of SHOWN) { BX[b] = x + BW[b] / 2; x += BW[b] + BGAP; }
}
const angOf = (band, f) => {
  const b = BANDS[band], [a0, a1] = SECT[band];
  return rad(a0 + ((f - b.f0) / (b.f1 - b.f0)) * (a1 - a0));
};
const xOf = (band, f) => ((f - BANDS[band].f0) / (BANDS[band].f1 - BANDS[band].f0) - 0.5) * BW[band]; // 频段组内的局部坐标
const radOf = (rssi) => 2.4 + (1 - norm(rssi)) * 10;
const hOf = (rssi) => 0.5 + norm(rssi) * 7; // 星图里光球离地的高度
const towerH = (rssi) => 0.5 + norm(rssi) * 7.5;
const RH = 6.2, ZF = 5.5, ZB = -5.5, K = 20;
const zOf = (i) => ZB + ((ZF - ZB) * i) / (T - 1);

// ---------- 渲染基础 ----------
const stage = $('#stage'), canvas = $('#gl'), labelsEl = $('#labels');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: isNative, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
const scene = new THREE.Scene();
scene.background = isNative ? null : new THREE.Color(0x0b0b0d); // App 里底下是窗口的毛玻璃，画面要透得过去
scene.fog = new THREE.FogExp2(0x0b0b0d, 0.011);
const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 500);
camera.position.set(0, 60, 90);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.maxPolarAngle = Math.PI * 0.495;
controls.minDistance = 5;
controls.maxDistance = 260;
controls.autoRotateSpeed = 0.45;
controls.enablePan = true; // 右键 / Shift+拖动 / 双指拖动 可以平移
controls.screenSpacePanning = true;

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.42, 0.5, 0.3);
composer.addPass(bloom);
composer.addPass(new OutputPass());
// 后期处理会丢掉透明度。按亮度补回来：暗处透出毛玻璃，发光的部分照样叠在上面（预乘 alpha，颜色值不超过 alpha）
if (isNative) composer.addPass(new ShaderPass({
  uniforms: { tDiffuse: { value: null } },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse; varying vec2 vUv;
    void main() {
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      float m = max(c.r, max(c.g, c.b));
      gl_FragColor = vec4(c, clamp(m * 1.7, m, 1.0));
    }`,
}));

// App 的侧栏、工具栏、底部卡片浮在画面上：镜头只往没被挡住的那块里取景
const inset = { l: 0, t: 0, b: 0 }, insetNow = { l: 0, t: 0, b: 0 }, SIDES = ['l', 't', 'b'];
const freeAspect = () => Math.max(200, stage.clientWidth - inset.l) / freeH();
const freeH = () => Math.max(160, stageHeight() - inset.t - inset.b);
function applyInset() {
  const w = stage.clientWidth, h = stageHeight();
  if (isNative) camera.setViewOffset(w, h, -insetNow.l / 2, (insetNow.b - insetNow.t) / 2, w, h);
}

// ---------- 贴图与小工具 ----------
// 直接算像素，不经过画布：WebKit 从画布读回的像素有误差，铺成大片光时会露出彩色小块
function glowTexture() {
  const n = 128, d = new Uint8Array(n * n * 4).fill(255), stops = [[0, 1], [0.18, 0.5], [0.5, 0.07], [1, 0]];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const r = Math.min(1, Math.hypot(x + 0.5 - n / 2, y + 0.5 - n / 2) / (n / 2)), k = Math.max(1, stops.findIndex((s) => r <= s[0]));
    const [r0, a0] = stops[k - 1], [r1, a1] = stops[k];
    d[(y * n + x) * 4 + 3] = Math.round(255 * (a0 + ((a1 - a0) * (r - r0)) / (r1 - r0)));
  }
  const t = new THREE.DataTexture(d, n, n);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}
function ringTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  g.strokeStyle = 'rgba(255,255,255,.25)';
  g.lineWidth = 10;
  g.beginPath(); g.arc(128, 128, 116, 0, Math.PI * 2); g.stroke();
  g.strokeStyle = '#fff';
  g.lineWidth = 3;
  g.beginPath(); g.arc(128, 128, 116, 0, Math.PI * 2); g.stroke();
  return new THREE.CanvasTexture(c);
}
const GLOW = glowTexture(), RING = ringTexture();

const lineMat = (color, opacity = 1) => new THREE.LineBasicMaterial({ color, transparent: true, opacity, blending: ADD, depthWrite: false });
const lineOf = (pts, color, opacity) => new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), lineMat(color, opacity));
const arcPts = (r, a0, a1, n = 96, y = 0) => {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    pts.push(new THREE.Vector3(r * Math.cos(a), y, r * Math.sin(a)));
  }
  return pts;
};
const glowSprite = (color, scale, opacity = 1, map = GLOW) => {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map, color, blending: ADD, depthWrite: false, transparent: true, opacity }));
  s.scale.setScalar(scale);
  return s;
};
const flat = (mesh) => { mesh.rotation.x = Math.PI / 2; return mesh; }; // 让 XY 平面的形状躺到地面，且局部角度 = 世界角度
// 底暗顶亮的立方体，原点在底面中心
function gradBox(color, low = 0.16) {
  const g = new THREE.BoxGeometry(1, 1, 1);
  g.translate(0, 0.5, 0);
  const c = new THREE.Color(color), pos = g.attributes.position, arr = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const k = pos.getY(i) > 0.5 ? 1 : low;
    arr.set([c.r * k, c.g * k, c.b * k], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}
function drop(obj) {
  obj.parent?.remove(obj);
  obj.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
}

// 场景内的坐标文字（刻度、频段名等）用 HTML 标签叠在画面上：不参与辉光，始终清晰
const anchors = [];
// opts.parent：跟随哪个组；opts.off：再加一段不随缩放变化的偏移；opts.when：只在这几种频段布局下显示；
// opts.texts：[宽屏文字, 窄屏文字]；opts.block：给网络标签留出的宽度
function anchor(view, text, cls, x, y, z, opts = {}) {
  const d = el('div', 'ax ' + cls, text);
  labelsEl.append(d);
  const an = { el: d, pos: new THREE.Vector3(x, y, z), view, hidden: false, parent: opts.parent || view.group, off: opts.off ? new THREE.Vector3(...opts.off) : null, when: opts.when, desk: opts.desk, texts: opts.texts, block: opts.block };
  anchors.push(an);
  return an;
}
let layoutName = 'wide'; // wide：各频段并排成一排；rows2：前后两排；solo：只看一个频段
function makeBands(view) {
  view.bands = {};
  for (const band of SHOWN) { const g = new THREE.Group(); view.group.add(g); view.bands[band] = g; }
}
function layoutBands() {
  const solo = state.band !== 'all' && SHOWN.includes(state.band);
  layoutName = solo ? 'solo' : state.rows === 2 && state.mode !== 'list' ? 'rows2' : 'wide';
  const portrait = freeAspect() < 0.8;
  for (const view of [lanes, spectrum]) {
    view.ys = layoutName !== 'wide' ? 1 : portrait ? view.ysP : view.ysW || 1; // 竖屏单排时横向挤，把高度拉开一些
    SHOWN.forEach((band, i) => {
      const g = view.bands[band];
      g.visible = !solo || band === state.band;
      if (layoutName === 'wide') { g.scale.set(1, 1, 1); g.position.set(view.bx[band], 0, view.cz); }
      else {
        g.scale.set(PW / view.bw[band], 1, solo ? 1 : view.pz);
        g.position.set(0, 0, (solo ? 0 : ((SHOWN.length - 1) / 2 - i) * view.pitch) + view.cz);
      }
    });
  }
}

// ---------- 背景：星空与浮尘 ----------
{
  const n = 1100, pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const r = 120 + Math.random() * 160, th = Math.random() * Math.PI * 2, ph = Math.acos(Math.random() * 1.7 - 0.7);
    pos.set([r * Math.sin(ph) * Math.cos(th), r * Math.cos(ph), r * Math.sin(ph) * Math.sin(th)], i * 3);
    const k = 0.35 + Math.random() * 0.65;
    col.set([0.92 * k, 0.94 * k, k], i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  scene.add(new THREE.Points(g, new THREE.PointsMaterial({ size: 0.9, sizeAttenuation: true, vertexColors: true, fog: false, transparent: true, opacity: 0.5 })));
}
const dust = (() => {
  const n = 420, pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) pos.set([(Math.random() - 0.5) * 50, Math.random() * 14, (Math.random() - 0.5) * 50], i * 3);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const p = new THREE.Points(g, new THREE.PointsMaterial({ size: 0.08, map: GLOW, color: 0xffffff, blending: ADD, depthWrite: false, transparent: true, opacity: 0.28 }));
  scene.add(p);
  return p;
})();

// ---------- 状态 ----------
const MODES = {
  strength: { view: 'towers', hint: '柱子越高，信号越强' },
  crowd: { view: 'lanes', hint: '每根柱子是一个信道 · 占用它的网络一块块叠上去，越高越挤' },
  radar: { view: 'galaxy', hint: '离中心越近、越高，信号越强 · 角度是信道 · 红线是在抢你的信道' },
  spectrum: { view: 'spectrum', hint: `高度是强度 · 宽度是占用带宽 · 厚度是时间：最前面是现在，往后是最近 ${SPAN} 秒` },
  list: { view: 'spectrum', hint: '' },
};
const LABEL_MODES = { auto: '标签·自动', mine: '标签·仅我', none: '标签·隐藏' }; // 自动：要紧的带名字；仅我：只留当前连接；隐藏：全收起。收起的点一下网络就显示
// 频谱的三种画法。柔光、炫光：重叠处颜色相加，越挤越亮，差别在光晕；线条：普通半透明，挤再多也不发白，每层轮廓都看得到
const LOOKS = {
  soft: { title: '画法·柔光', bloom: 0.1 },
  glow: { title: '画法·炫光', bloom: 0.42 },
  line: { title: '画法·线条', bloom: 0.14, flat: true, fill: 0.35, line: 1.5 },
};
let savedLabels = 'auto', savedLook = 'soft';
try { savedLabels = localStorage.getItem('netscan.labels') || 'auto'; savedLook = localStorage.getItem('netscan.look') || 'soft'; } catch { /* 无痕模式下读不了，用默认 */ }
const state = { mode: 'strength', band: 'all', rows: 1, labels: LABEL_MODES[savedLabels] ? savedLabels : 'auto', look: LOOKS[savedLook] ? savedLook : 'soft', onlyInt: false, air: false, sel: null, hover: null, sort: { k: 'rssi', asc: false } };
const vis = (a) => !a.shadow && SHOWN.includes(a.band) && (state.band === 'all' || a.band === state.band) && (!state.onlyInt || a.role === 'mine' || a.role === 'int');
const v3 = new THREE.Vector3(), p0 = new THREE.Vector3(), p1 = new THREE.Vector3(), p2 = new THREE.Vector3();
let time = 0;

// =====================================================================
// 视图一：强度（信号塔）。柱子越高信号越强，按强弱从左到右排好
// =====================================================================
const towers = { group: new THREE.Group(), k: 0, order: [], resort: 0, zones: [] };
const TSPAN = 22; // 整排柱子的总宽度：要能放进左右两块面板之间
scene.add(towers.group);
{
  const grid = new THREE.GridHelper(44, 44, 0x3a3a3c, 0x232325);
  grid.position.y = -0.01;
  grid.material.transparent = true;
  grid.material.opacity = 0.6;
  towers.group.add(grid);
  // 背后的“很强 / 良好 / 一般 / 很弱”分区线
  for (const [d, word, mid] of [[-55, '很强', -45], [-67, '良好', -61], [-75, '一般', -71], [null, '很弱', -85]]) {
    if (d != null) towers.group.add(lineOf([new THREE.Vector3(-TSPAN / 2 - 0.6, towerH(d), -1.6), new THREE.Vector3(TSPAN / 2 + 0.6, towerH(d), -1.6)], 0x8e8e93, 0.32));
    towers.zones.push(anchor(towers, word, 'zone', -TSPAN / 2 - 1.7, towerH(mid), -1.6, { desk: true })); // 窄屏上标签里已经写了强弱，不再重复
  }
}
towers.add = (a) => {
  const col = colorOf(a), k = dimOf(a);
  const group = new THREE.Group();
  const body = new THREE.Mesh(gradBox(col, 0.14), new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.95 * (a.role === 'oth' ? 0.85 : k) }));
  body.scale.set(0.78, 1, 0.78);
  body.userData.ap = a;
  const edges = new THREE.LineSegments(new THREE.EdgesGeometry(body.geometry), lineMat(col, 0.55 * k));
  edges.scale.copy(body.scale);
  const cap = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.07, 0.84), new THREE.MeshBasicMaterial({ color: new THREE.Color(col).multiplyScalar(0.78) }));
  const pad = flat(new THREE.Mesh(new THREE.CircleGeometry(1.0, 32), new THREE.MeshBasicMaterial({ map: GLOW, color: col, transparent: true, opacity: 0.5 * k, blending: ADD, depthWrite: false, side: THREE.DoubleSide })));
  pad.position.y = 0.02;
  group.add(body, edges, cap, pad);
  const pulses = [];
  let beam = null;
  if (a.role === 'mine') {
    // 自己的网络：顶上一束光柱和向上扩散的光环，一眼能找到
    beam = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1, 8, 1, true), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.55, blending: ADD, depthWrite: false }));
    beam.geometry.translate(0, 0.5, 0);
    beam.scale.y = 5;
    group.add(beam);
    for (let i = 0; i < 2; i++) { const p = glowSprite(col, 1, 0, RING); p.userData.off = i / 2; pulses.push(p); group.add(p); }
  }
  towers.group.add(group);
  a.t = { group, body, edges, cap, beam, pulses, x: null };
  towers.resort = 0;
};
towers.remove = (a) => { if (a.t) { drop(a.t.group); a.t = null; towers.resort = 0; } };
towers.update = (dt) => {
  towers.resort -= dt;
  if (towers.resort <= 0) { // 每隔几秒才重新排队，免得强度接近的柱子来回换位
    towers.resort = 3;
    towers.order = src.aps.filter((a) => a.t && vis(a)).sort((p, q) => q.sm - p.sm);
  }
  const list = towers.order.filter((a) => a.t && vis(a));
  const portrait = freeAspect() < 0.8; // 竖屏时排得更紧，柱子才能放大
  const gap = Math.max(0.7, Math.min(portrait ? 1.7 : 2.3, (portrait ? 13 : TSPAN) / Math.max(1, list.length)));
  for (const z of towers.zones) z.pos.x = -(list.length * gap) / 2 - (portrait ? 0.9 : 1.5);
  const tw = Math.min(0.78, gap * 0.62); // 网络多的时候柱子变细
  for (const a of src.aps) if (a.t) a.t.group.visible = false;
  list.forEach((a, i) => {
    const t = a.t, x = (i - (list.length - 1) / 2) * gap, h = towerH(a.sm);
    t.x = t.x == null ? x : t.x + (x - t.x) * Math.min(1, dt * 4);
    t.group.visible = true;
    t.group.position.set(t.x, 0, 0);
    const hl = (a === state.hover || a === state.sel ? 1.12 : 1) * tw;
    t.body.scale.set(hl, h, hl);
    t.edges.scale.copy(t.body.scale);
    t.cap.position.y = h;
    t.cap.scale.set(hl / 0.78, 1, hl / 0.78);
    if (t.beam) t.beam.position.y = h;
    for (const p of t.pulses) {
      const u = (time * 0.5 + p.userData.off) % 1;
      p.position.y = h + 0.3 + u * 2.2;
      p.scale.setScalar(0.8 + u * 1.6);
      p.material.opacity = (1 - u) * 0.7;
    }
  });
};
towers.labelPos = (a, out) => out.set(a.t.group.position.x, towerH(a.sm) + 0.45, 0).applyMatrix4(towers.group.matrixWorld);
towers.hits = () => src.aps.filter((a) => a.t && vis(a)).map((a) => a.t.body);
towers.labelText = (a) => `${quality(a.sm).word} ${Math.round(a.sm)}`;

// =====================================================================
// 视图二：拥堵。每个信道一根柱子，占用这个信道的网络各是一块，一块块往上叠：越高越挤
// =====================================================================
const lanes = { group: new THREE.Group(), k: 0, pz: 1, pitch: 7.5, cz: 0, ysP: 1.7, ysW: 1.3, bw: {}, bx: {}, cols: {}, acc: 1, mini: false };
lanes.group.visible = false;
scene.add(lanes.group);
makeBands(lanes);
lanes.names = (a) => a.role === 'mine' || a.role === 'int'; // 只给自己和抢信道的挂名字，其余点一下再看
const CP = HAS6 ? 0.6 : 1.02, CD = 1.6; // 柱子的间距、进深
const TILE = { idle: 0x2c2c31, mine: 0x1c5068, best: 0x1e6a3c };
{
  const range = (a, b, st) => Array.from({ length: Math.floor((b - a) / st) + 1 }, (_, i) => a + i * st);
  const CHS = {
    '2.4': range(1, 13, 1).map((c) => [c, 20, String(c)]),
    '5': [...range(36, 64, 4), ...(WIDE5 ? range(100, 144, 4) : []), ...range(149, 165, 4)].map((c) => [c, 20, String(c)]),
    '6': [...range(7, 215, 16).map((c) => [c, 80, String(c - 6)]), [227, 40, '225'], [233, 20, '233']], // 6 GHz 信道太多，按 80 MHz 一组；末尾剩下的凑不满
  };
  for (const band of SHOWN) {
    let x = 0, prev = null; // prev：上一根柱子的频率上沿
    const cols = CHS[band].map(([ch, cw, label]) => {
      const f = BANDS[band].cf(ch);
      if (prev != null && band !== '2.4' && f - cw / 2 - prev > 1) x += CP * 0.7; // 频率不连续的地方留个缺口
      prev = f + cw / 2;
      const col = { ch, f, cw, label, x };
      x += CP;
      return col;
    });
    const W = x - CP + CP * 0.8;
    for (const c of cols) c.x += -W / 2 + CP * 0.4;
    lanes.cols[band] = cols;
    lanes.bw[band] = W;
  }
  let x = -(SHOWN.reduce((t, b) => t + lanes.bw[b], 0) + BGAP * (SHOWN.length - 1)) / 2;
  for (const b of SHOWN) { lanes.bx[b] = x + lanes.bw[b] / 2; x += lanes.bw[b] + BGAP; }

  for (const band of SHOWN) {
    const G = lanes.bands[band], W = lanes.bw[band], col = BAND_COL[band], cols = lanes.cols[band];
    const base = new THREE.Mesh(new THREE.PlaneGeometry(W + 0.5, CD + 0.5), new THREE.MeshBasicMaterial({ color: 0x151518, transparent: true, opacity: 0.8, depthWrite: false }));
    base.rotation.x = -Math.PI / 2;
    base.position.y = -0.03;
    G.add(base);
    for (const c of cols) { // 每个信道脚下一块地砖：自己在用的发青，推荐的发绿
      c.tile = new THREE.Mesh(new THREE.PlaneGeometry(CP * 0.8, CD), new THREE.MeshBasicMaterial({ color: TILE.idle, transparent: true, opacity: 0.95, depthWrite: false }));
      c.tile.rotation.x = -Math.PI / 2;
      c.tile.position.set(c.x, -0.01, 0);
      G.add(c.tile);
    }
    G.add(lineOf([new THREE.Vector3(-W / 2 - 0.25, 0, CD / 2 + 0.25), new THREE.Vector3(W / 2 + 0.25, 0, CD / 2 + 0.25)], col, 0.9));
    anchor(lanes, BANDS[band].name, 'band', 0, 0, CD / 2, { parent: G, off: [0, 0, 2.1] }).el.style.color = BAND_TEXT[band];
    const want = new Set([...BANDS[band].ticks.map(String), ...(band === '6' ? [] : [cols[cols.length - 1].label])]); // 6 GHz 末尾两根挨得近，只标 225
    for (const c of cols) if (want.has(c.label)) anchor(lanes, c.label, 'tick', c.x, 0, CD / 2, { parent: G, off: [0, 0, 0.85] });
  }
  // 推荐信道：地上一圈绿框 + 一个提示
  const loop = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5], [-0.5, -0.5]].map(([x, z]) => new THREE.Vector3(x, 0.02, z));
  lanes.reco = lineOf(loop, 0x30d158, 1);
  lanes.reco.visible = false;
  lanes.group.add(lanes.reco);
  lanes.recoLabel = anchor(lanes, '', 'reco', 0, 0, 0, { block: 240 });
  lanes.recoLabel.hidden = true;
}
const SHADES = [[0, 0], [0.025, 0.11], [-0.03, -0.09], [0.045, 0.04], [-0.015, 0.17], [0.03, -0.13]]; // [色相偏移, 明度偏移]
const BOX_EDGES = new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0));
lanes.shade = new Map(); // 网络 → 第几档深浅；记下来，网络重画时颜色不跳
lanes.add = (a) => {
  const G = lanes.bands[a.band], cols = lanes.cols[a.band];
  // 自己和抢信道的用醒目的颜色，其余的压暗，免得一片花
  const color = a.role === 'oth' ? new THREE.Color(BAND_COL[a.band]).lerp(new THREE.Color(0x4a4a55), 0.45) : new THREE.Color(colorOf(a));
  // 同一频段里相邻加进来的网络错开深浅和一点色相，叠在一起也分得出谁是谁；同一个网络跨几根柱子颜色不变
  if (a.role !== 'mine') {
    if (!lanes.shade.has(a.id)) lanes.shade.set(a.id, lanes.shade.size % SHADES.length);
    const [dh, dl] = SHADES[lanes.shade.get(a.id)];
    color.offsetHSL(dh, 0, dl);
  }
  const geo = gradBox(color, 0.4); // 每块上亮下暗，块与块的交界自然成一道线
  const mat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: a.role === 'sib' ? 0.6 : 0.97 });
  const edge = new THREE.LineBasicMaterial({ color: color.clone().lerp(new THREE.Color(0xffffff), 0.5), transparent: true, opacity: 0.75 });
  const segs = [];
  cols.forEach((c, i) => {
    const ov = overlapFrac(a.f, a.w, c.f, c.cw);
    if (ov < 0.25) return; // 只沾一点边的不算占用
    const m = new THREE.Mesh(geo, mat);
    m.userData.ap = a;
    m.visible = false;
    const outline = new THREE.LineSegments(BOX_EDGES, edge); // 描边：每一块的轮廓
    outline.raycast = () => {};
    m.add(outline);
    G.add(m);
    segs.push({ m, i, ov: Math.min(1, ov), y: null });
  });
  const main = segs.reduce((p, q) => (!p || Math.abs(cols[q.i].f - a.f) < Math.abs(cols[p.i].f - a.f) ? q : p), null);
  a.l = { segs, geo, mat, edge, main, top: 0 };
};
lanes.remove = (a) => {
  if (!a.l) return;
  for (const s of a.l.segs) s.m.parent?.remove(s.m);
  a.l.geo.dispose(); a.l.mat.dispose(); a.l.edge.dispose();
  a.l = null;
};
lanes.tops = {};
for (const band of SHOWN) lanes.tops[band] = new Float32Array(lanes.cols[band].length);
lanes.update = (dt) => {
  const rank = (a) => (a.role === 'mine' ? 3000 : a.role === 'int' ? 2000 : a.role === 'sib' ? 1000 : 0) + a.sm; // 自己垫底，抢信道的紧挨着压在上面
  const list = src.aps.filter((a) => a.l && a.l.main && vis(a)).sort((p, q) => rank(q) - rank(p));
  for (const band of SHOWN) lanes.tops[band].fill(0);
  for (const a of src.aps) if (a.l) for (const s of a.l.segs) s.m.visible = false;
  for (const a of list) {
    const cols = lanes.cols[a.band], tops = lanes.tops[a.band];
    const hb = 0.3 + norm(a.sm) * 1.7; // 块的高度 = 信号强度
    const hl = a === state.hover || a === state.sel;
    a.l.mat.color.setScalar(hl ? 1.15 : state.sel ? 0.4 : a.role === 'mine' ? 0.6 : 0.85);
    a.l.edge.opacity = hl ? 1 : state.sel ? 0.25 : 0.75;
    for (const s of a.l.segs) {
      const h = hb * s.ov, y = tops[s.i];
      s.y = s.y == null ? y : s.y + (y - s.y) * Math.min(1, dt * 8);
      s.m.visible = true;
      s.m.position.set(cols[s.i].x, s.y, 0);
      s.m.scale.set(CP * 0.8, h, CD * 0.9);
      tops[s.i] = y + h + 0.11;
      if (s === a.l.main) a.l.top = s.y + h;
    }
  }
  lanes.acc += dt;
  if (lanes.acc > 0.5) {
    lanes.acc = 0;
    const me = src.me, bl = blocks(src), best = bl.find((b) => b.best), cur = bl.find((b) => b.current);
    const show = !!best && best !== cur && !!me && vis(me);
    for (const band of SHOWN) for (const c of lanes.cols[band]) {
      const mine = me && vis(me) && band === me.band && overlapFrac(me.f, me.w, c.f, c.cw) >= 0.5;
      const good = show && band === me.band && overlapFrac(best.f, best.w, c.f, c.cw) >= 0.5;
      c.tile.material.color.set(good ? TILE.best : mine ? TILE.mine : TILE.idle);
    }
    lanes.reco.visible = show;
    lanes.recoLabel.hidden = !show;
    if (show) {
      const G = lanes.bands[me.band], hit = lanes.cols[me.band].filter((c) => overlapFrac(best.f, best.w, c.f, c.cw) >= 0.5);
      if (hit.length) {
        const x0 = hit[0].x - CP * 0.5, x1 = hit[hit.length - 1].x + CP * 0.5;
        if (lanes.reco.parent !== G) G.add(lanes.reco);
        lanes.recoLabel.parent = G;
        lanes.reco.position.set((x0 + x1) / 2, 0, 0);
        lanes.reco.scale.set(x1 - x0, 1, CD + 0.3);
        const top = Math.max(...hit.map((c) => lanes.tops[me.band][lanes.cols[me.band].indexOf(c)]));
        lanes.recoLabel.pos.set((x0 + x1) / 2, top + 1.1, 0);
        lanes.recoLabel.el.textContent = `建议换到这里 · 信道 ${best.label}`;
      } else { lanes.reco.visible = false; lanes.recoLabel.hidden = true; }
    }
  }
};
lanes.labelPos = (a, out) => out.set(lanes.cols[a.band][a.l.main.i].x, a.l.top + 0.25, CD * 0.4).applyMatrix4(lanes.bands[a.band].matrixWorld);
lanes.hits = () => src.aps.filter((a) => a.l && vis(a)).flatMap((a) => a.l.segs.filter((s) => s.m.visible).map((s) => s.m));

// =====================================================================
// 视图三：星图。你在中心，离得越近信号越强，角度是信道，地面弧线是占用带宽
// =====================================================================
const galaxy = { group: new THREE.Group(), k: 0, uniform: true, linksDirty: true };
galaxy.group.visible = false;
scene.add(galaxy.group);
const R_OUT = 13.2, HALO = 4.6; // HALO：光晕是球的几倍大
{
  const G = galaxy.group;
  const disc = flat(new THREE.Mesh(new THREE.CircleGeometry(R_OUT, 96), new THREE.MeshBasicMaterial({ color: 0x1c1c1e, transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide })));
  disc.position.y = -0.03;
  G.add(disc);
  const gapAng = rad((SECT['2.4'][1] + SECT['5'][0]) / 2);
  for (const [d, word] of [[-55, '很强'], [-67, '良好'], [-75, '一般'], [-88, '很弱']]) {
    const r = radOf(d);
    G.add(lineOf(arcPts(r, 0, Math.PI * 2, 160), 0x7fb6e6, 0.42));
    const an = anchor(galaxy, '', 'dbm', r * Math.cos(gapAng), 0.2, r * Math.sin(gapAng));
    an.texts = [`${word} ${d}`, word]; // 窄屏只留文字
  }
  for (const band of SHOWN) {
    const [a0, a1] = SECT[band], col = BAND_COL[band];
    G.add(lineOf(arcPts(R_OUT, rad(a0), rad(a1), 64), col, 1));
    G.add(lineOf(arcPts(R_OUT + 0.12, rad(a0), rad(a1), 64), col, 0.45));
    for (const a of [a0, a1]) G.add(lineOf([new THREE.Vector3(1.2 * Math.cos(rad(a)), 0, 1.2 * Math.sin(rad(a))), new THREE.Vector3(R_OUT * Math.cos(rad(a)), 0, R_OUT * Math.sin(rad(a)))], col, 0.16));
    const mid = band === '2.4' ? angOf(band, 2449.5) : rad((a0 + a1) / 2); // 2.4G 放在 6 和 11 中间，不压数字
    const name = anchor(galaxy, BANDS[band].name, 'band', (R_OUT + 2.6) * Math.cos(mid), 0.3, (R_OUT + 2.6) * Math.sin(mid));
    name.el.style.color = BAND_TEXT[band];
    name.keep = true; // 转到画面底部时别掉进图例后面
    const ticks = [];
    for (const ch of BANDS[band].ticks) {
      const a = angOf(band, BANDS[band].cf(ch));
      ticks.push(new THREE.Vector3(R_OUT * Math.cos(a), 0, R_OUT * Math.sin(a)), new THREE.Vector3((R_OUT + 0.45) * Math.cos(a), 0, (R_OUT + 0.45) * Math.sin(a)));
      anchor(galaxy, String(ch), 'tick', (R_OUT + 1.05) * Math.cos(a), 0.1, (R_OUT + 1.05) * Math.sin(a));
    }
    G.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(ticks), lineMat(col, 0.9)));
  }
}
// 盘面上缓慢旋转的星尘
const belt = (() => {
  const n = 1500, pos = new Float32Array(n * 3), col = new Float32Array(n * 3), c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const r = 1.6 + Math.pow(Math.random(), 0.7) * (R_OUT - 1.8), a = Math.random() * Math.PI * 2;
    pos.set([r * Math.cos(a), 0.05 + Math.random() * Math.random() * 1.6, r * Math.sin(a)], i * 3);
    c.set(Math.random() < 0.5 ? 0x64d2ff : Math.random() < 0.5 ? 0x409cff : 0xbf5af2).multiplyScalar(0.35 + Math.random() * 0.65);
    col.set([c.r, c.g, c.b], i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const p = new THREE.Points(g, new THREE.PointsMaterial({ size: 0.3, map: GLOW, vertexColors: true, blending: ADD, depthWrite: false, transparent: true, opacity: 1 }));
  galaxy.group.add(p);
  return p;
})();
const sweepMat = new THREE.ShaderMaterial({
  uniforms: { uA: { value: 0 }, uColor: { value: new THREE.Color(0xa9dfff) } },
  vertexShader: 'varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `uniform float uA; uniform vec3 uColor; varying vec2 vP;
    void main(){
      float a = atan(vP.y, vP.x);
      float d = mod(uA - a, 6.2831853);
      float r = length(vP);
      float trail = pow(max(0.0, 1.0 - d / 1.5), 2.6);
      float edge = smoothstep(0.035, 0.0, d);
      float al = (trail * 0.17 + edge * 0.32) * smoothstep(13.2, 9.0, r) * smoothstep(0.6, 1.6, r);
      gl_FragColor = vec4(uColor, al);
    }`,
  transparent: true, blending: ADD, depthWrite: false, side: THREE.DoubleSide,
});
const sweep = flat(new THREE.Mesh(new THREE.RingGeometry(0.6, R_OUT, 128, 1), sweepMat));
sweep.position.y = 0.02;
galaxy.group.add(sweep);
const core = new THREE.Group();
core.position.y = 0.55;
const coreMesh = new THREE.Mesh(new THREE.IcosahedronGeometry(0.42, 1), new THREE.MeshBasicMaterial({ color: 0xbfe6ff, wireframe: true }));
const coreRing = glowSprite(0x64d2ff, 1, 0.6, RING);
core.add(coreMesh, glowSprite(0xdff4ff, 1.9, 0.45), coreRing);
galaxy.group.add(core);
{
  const glow = flat(new THREE.Mesh(new THREE.CircleGeometry(R_OUT * 0.95, 64), new THREE.MeshBasicMaterial({ map: GLOW, color: 0x2f7fd0, transparent: true, opacity: 0.4, blending: ADD, depthWrite: false, side: THREE.DoubleSide })));
  glow.position.y = 0.01;
  galaxy.group.add(glow);
}
anchor(galaxy, '你的设备', 'you', 0, 1.75, 0).block = 90;

// 光球用自己的颜色，带明暗和一圈深色边：叠在一起时也数得清有几个
const orbMat = (col) => new THREE.ShaderMaterial({
  uniforms: { uC: { value: new THREE.Color(col) }, uK: { value: 1 } },
  vertexShader: 'varying vec3 vN, vV; void main(){ vec4 p = modelViewMatrix * vec4(position, 1.0); vN = normalMatrix * normal; vV = -p.xyz; gl_Position = projectionMatrix * p; }',
  fragmentShader: `uniform vec3 uC; uniform float uK; varying vec3 vN, vV;
    void main(){
      vec3 n = normalize(vN);
      float d = max(dot(n, normalize(vV)), 0.0);
      float spec = pow(max(dot(n, normalize(vec3(-0.4, 0.7, 0.6))), 0.0), 18.0);
      vec3 c = uC * (0.4 + 0.65 * d) + vec3(0.45 * spec);
      gl_FragColor = vec4(mix(uC * 0.07, c, smoothstep(0.12, 0.42, d)) * uK, 1.0);
    }`,
});
// 同信道、信号又差不多的网络会落在同一点。沿圆周把它们推开一点，离中心的距离（信号强度）不动；真实信道看地面的弧线
const ORB_GAP = 1.1, MAX_OFF = rad(16);
function spreadOrbs() {
  const list = src.aps.filter((a) => a.g && vis(a)).sort((p, q) => p.g.ang - q.g.ang || (p.id < q.id ? -1 : 1));
  for (const a of list) a.g.want = 0;
  for (let pass = 0; pass < 12; pass++) {
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const g = list[i].g, k = list[j].g, r = radOf(list[i].sm), q = radOf(list[j].sm);
      const dr = r - q;
      if (Math.abs(dr) >= ORB_GAP) continue;
      const need = Math.sqrt(ORB_GAP * ORB_GAP - dr * dr) / ((r + q) / 2); // 半径已经错开的就少推一点
      const push = (need - (k.ang + k.want - g.ang - g.want)) / 2;
      if (push <= 0 || push > need) continue;
      g.want = Math.max(-MAX_OFF, g.want - push);
      k.want = Math.min(MAX_OFF, k.want + push);
    }
  }
}

galaxy.add = (a) => {
  const col = colorOf(a), dimK = dimOf(a);
  const size = 0.27 + Math.min(1, a.w / 160) * 0.16;
  const group = new THREE.Group();
  const orb = new THREE.Mesh(new THREE.SphereGeometry(size, 28, 20), orbMat(col));
  const halo = glowSprite(col, size * HALO, 0.3 * dimK);
  const hit = new THREE.Mesh(new THREE.SphereGeometry(Math.max(0.55, size * 2.4), 8, 6), new THREE.MeshBasicMaterial({ visible: false }));
  hit.userData.ap = a;
  // 从地面升到光球的光柱：越高信号越强，底下的光斑标出它在地面上的位置
  const sg = new THREE.CylinderGeometry(0.045, 0.045, 1, 8, 1, true);
  sg.translate(0, -0.5, 0);
  {
    const pos = sg.attributes.position, arr = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) arr.fill(pos.getY(i) > -0.5 ? 1 : 0.22, i * 3, i * 3 + 3);
    sg.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  }
  const stem = new THREE.Mesh(sg, new THREE.MeshBasicMaterial({ color: col, vertexColors: true, transparent: true, opacity: 0.6 * dimK, blending: ADD, depthWrite: false }));
  const foot = flat(new THREE.Mesh(new THREE.CircleGeometry(0.6, 24), new THREE.MeshBasicMaterial({ map: GLOW, color: col, transparent: true, opacity: 0.4 * dimK, blending: ADD, depthWrite: false, side: THREE.DoubleSide })));
  const pulses = [];
  const np = a.role === 'mine' ? 3 : 2;
  for (let i = 0; i < np; i++) { const p = glowSprite(col, 1, 0, RING); p.userData.off = i / np; pulses.push(p); group.add(p); }
  group.add(orb, halo, hit, stem, foot);
  galaxy.group.add(group);
  const [s0, s1] = SECT[a.band];
  const half = ((a.w / 2) / (BANDS[a.band].f1 - BANDS[a.band].f0)) * rad(s1 - s0);
  const ang = angOf(a.band, a.f);
  const arc = flat(new THREE.Mesh(
    new THREE.RingGeometry(0.991, 1.009, 40, 1, ang - half, half * 2),
    new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: (a.role === 'oth' ? 0.5 : 0.95) * dimK, blending: ADD, depthWrite: false, side: THREE.DoubleSide })));
  arc.position.y = 0.01;
  galaxy.group.add(arc);
  a.g = { group, orb, halo, hit, stem, foot, arc, pulses, size, dimK, fade: 1, amp: 0, ang, off: null, want: 0, ph: Math.random() * 6 };
  galaxy.linksDirty = true;
};
galaxy.remove = (a) => { if (a.g) { drop(a.g.group); drop(a.g.arc); a.g = null; galaxy.linksDirty = true; } };

// 数据流与干扰连线：粒子沿贝塞尔曲线流动
const LSEG = 28, MAXL = 9, PER = [34, 16], FLOWN = PER[0] + (MAXL - 1) * PER[1];
const linkLines = [];
for (let i = 0; i < MAXL; i++) {
  const line = new THREE.Line(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array((LSEG + 1) * 3), 3)), lineMat(0xffffff, 0.45));
  line.frustumCulled = false;
  line.visible = false;
  galaxy.group.add(line);
  linkLines.push(line);
}
const flowGeo = new THREE.BufferGeometry();
const flowPos = new Float32Array(FLOWN * 3).fill(-9999), flowCol = new Float32Array(FLOWN * 3);
flowGeo.setAttribute('position', new THREE.BufferAttribute(flowPos, 3));
flowGeo.setAttribute('color', new THREE.BufferAttribute(flowCol, 3));
const flow = new THREE.Points(flowGeo, new THREE.PointsMaterial({ size: 0.4, map: GLOW, vertexColors: true, blending: ADD, depthWrite: false, transparent: true }));
flow.frustumCulled = false;
galaxy.group.add(flow);
let links = [];
function rebuildLinks() {
  galaxy.linksDirty = false;
  links = [];
  const me = src.me;
  if (me && me.g) {
    links.push({ from: me, to: null, col: ROLE_COL.mine, n: PER[0], speed: 0.55, lift: 1.4 });
    const ints = src.aps.filter((a) => a.role === 'int' && a.g).sort((p, q) => q.rssi - p.rssi).slice(0, MAXL - 1);
    for (const a of ints) links.push({ from: a, to: me, col: ROLE_COL.int, n: PER[1], speed: 0.22 + a.weight * 0.15, lift: 2.2 });
  }
  let start = 0;
  const c = new THREE.Color();
  linkLines.forEach((line, i) => {
    const l = links[i];
    line.visible = false;
    if (!l) return;
    l.line = line; l.start = start; start += l.n;
    line.material.color.set(l.col);
    c.set(l.col);
    for (let k = 0; k < l.n; k++) flowCol.set([c.r, c.g, c.b], (l.start + k) * 3);
  });
  flowPos.fill(-9999);
  flowGeo.attributes.color.needsUpdate = true;
}
const air = createAir({ THREE, group: galaxy.group, src, vis, ring: RING, glow: GLOW, reduceMotion });
const bez = (out, a, b, c, t) => { const u = 1 - t; return out.set(u * u * a.x + 2 * u * t * b.x + t * t * c.x, u * u * a.y + 2 * u * t * b.y + t * t * c.y, u * u * a.z + 2 * u * t * b.z + t * t * c.z); };
function drawLink(l) {
  p0.copy(l.from.g.group.position);
  if (l.to) p2.copy(l.to.g.group.position); else p2.set(0, 0.55, 0);
  p1.addVectors(p0, p2).multiplyScalar(0.5); p1.y += l.lift + p0.distanceTo(p2) * 0.18;
  const lp = l.line.geometry.attributes.position;
  for (let i = 0; i <= LSEG; i++) { bez(v3, p0, p1, p2, i / LSEG); lp.setXYZ(i, v3.x, v3.y, v3.z); }
  lp.needsUpdate = true;
}
galaxy.update = (dt) => {
  if (galaxy.linksDirty) rebuildLinks();
  air.update(dt);
  sweep.visible = !air.on;
  belt.material.opacity = air.on ? 0.25 : 1;
  sweepMat.uniforms.uA.value = (time * 1.1) % (Math.PI * 2);
  coreMesh.rotation.y += dt * 0.8; coreMesh.rotation.x += dt * 0.35;
  belt.rotation.y += dt * 0.03;
  const cp = (time * 0.5) % 1;
  coreRing.scale.setScalar(0.6 + cp * 2.6); coreRing.material.opacity = (1 - cp) * 0.45;
  spreadOrbs();
  for (const a of src.aps) {
    const g = a.g;
    if (!g) continue;
    const on = vis(a);
    g.group.visible = g.arc.visible = on;
    if (!on) continue;
    const r = radOf(a.sm), h = hOf(a.sm);
    g.off = g.off == null ? g.want : g.off + (g.want - g.off) * Math.min(1, dt * 4);
    g.group.position.set(r * Math.cos(g.ang + g.off), h, r * Math.sin(g.ang + g.off));
    g.stem.scale.y = h;
    g.foot.position.y = 0.03 - h;
    g.arc.scale.set(r, r, 1);
    const hl = (a === state.hover || a === state.sel ? 1.4 : 1) * (1 + 0.35 * g.amp);
    g.fade += ((air.on && !air.has(a) ? 0.16 : 1) - g.fade) * Math.min(1, dt * 6); // 演示干扰时，不相干的网络退到后面
    g.orb.material.uniforms.uK.value = g.fade;
    g.halo.material.opacity = (0.3 + 0.35 * g.amp) * g.dimK * g.fade;
    g.stem.material.opacity = 0.6 * g.dimK * g.fade;
    g.foot.material.opacity = 0.4 * g.dimK * g.fade;
    g.arc.material.opacity = (a.role === 'oth' ? 0.5 : 0.95) * g.dimK * g.fade;
    g.orb.scale.setScalar(hl);
    g.halo.scale.setScalar(g.size * HALO * hl * (1 + 0.12 * Math.sin(time * 3 + g.ph)));
    const speed = a.role === 'mine' ? 0.55 : 0.3;
    for (const p of g.pulses) {
      const t = (time * speed + g.ph * 0.37 + p.userData.off) % 1;
      p.scale.setScalar(0.5 + t * (a.role === 'mine' ? 4.2 : 2.6) * (0.5 + norm(a.sm)));
      p.material.opacity = air.on ? 0 : (1 - t) * (1 - t) * (a.role === 'mine' ? 0.7 : 0.22) * g.dimK; // 别人的只留一点点，不然满屏都是圈
    }
  }
  for (const l of links) {
    const on = l.from.g && vis(l.from) && (!l.to || (l.to.g && vis(l.to))) && (!air.on || air.has(l.from));
    l.line.visible = !!on;
    if (on) l.line.material.opacity = air.on ? 0.1 + 0.6 * l.from.g.amp : 0.45;
    if (!on || (air.on && l.from.g.amp < 0.15)) { // 演示干扰时，轮到谁谁的数据才流动
      if (on) drawLink(l);
      for (let i = 0; i < l.n; i++) flowPos[(l.start + i) * 3 + 1] = -9999; continue; }
    drawLink(l);
    for (let i = 0; i < l.n; i++) {
      bez(v3, p0, p1, p2, (i / l.n + time * l.speed) % 1);
      flowPos.set([v3.x, v3.y, v3.z], (l.start + i) * 3);
    }
  }
  flowGeo.attributes.position.needsUpdate = true;
};
galaxy.labelPos = (a, out) => {
  out.copy(a.g.group.position);
  out.y += a.g.size + 0.4;
  return out.applyMatrix4(galaxy.group.matrixWorld);
};
galaxy.hits = () => src.aps.filter((a) => a.g && vis(a)).map((a) => a.g.hit);
const selRing = glowSprite(0xffffff, 1.6, 0.95, RING);
selRing.visible = false;
scene.add(selRing);

// =====================================================================
// 视图四：频谱（也是“列表”模式上半部分的图）
// =====================================================================
const spectrum = { group: new THREE.Group(), k: 0, dirty: true, pz: 0.8, pitch: 11.5, cz: -2, ysP: 1.7, bw: BW, bx: BX };
spectrum.group.visible = false;
scene.add(spectrum.group);
makeBands(spectrum);
SHOWN.forEach((band, i) => {
  const G = spectrum.bands[band], W = BW[band], col = BAND_COL[band], last = i === SHOWN.length - 1;
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, ZF - ZB), new THREE.MeshBasicMaterial({ color: 0x1c1c1e, transparent: true, opacity: 0.6, depthWrite: false }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.02;
  G.add(floor);
  const grid = [];
  for (let k = 0; k <= 6; k++) { const z = ZB + ((ZF - ZB) * k) / 6; grid.push(new THREE.Vector3(-W / 2, 0, z), new THREE.Vector3(W / 2, 0, z)); }
  G.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(grid), lineMat(0xffffff, 0.07)));
  // 后墙上的强度刻度；并排时只在最左边那个频段标数字
  for (const d of [-90, -70, -50, -30]) {
    const y = norm(d) * RH;
    G.add(lineOf([new THREE.Vector3(-W / 2, y, ZB), new THREE.Vector3(W / 2, y, ZB)], 0x8e8e93, 0.25));
    anchor(spectrum, '', 'dbm', -W / 2, y, ZB, { parent: G, off: [-1.3, 0, 0], texts: [`${d} dBm`, String(d)], when: i === 0 ? null : ['rows2', 'solo'] });
  }
  G.add(lineOf([new THREE.Vector3(-W / 2, 0, ZF + 0.1), new THREE.Vector3(W / 2, 0, ZF + 0.1)], col, 1));
  for (const x of [-W / 2, W / 2]) G.add(lineOf([new THREE.Vector3(x, 0, ZB), new THREE.Vector3(x, RH, ZB)], col, 0.25));
  anchor(spectrum, BANDS[band].name, 'band', 0, 0, ZF, { parent: G, off: [0, 0, 2.2] }).el.style.color = BAND_TEXT[band];
  const seg = [];
  for (const ch of BANDS[band].ticks) {
    const x = xOf(band, BANDS[band].cf(ch));
    seg.push(new THREE.Vector3(x, 0, ZB), new THREE.Vector3(x, 0, ZF + 0.3));
    anchor(spectrum, String(ch), 'tick', x, 0, ZF, { parent: G, off: [0, 0, 0.95] });
  }
  G.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(seg), lineMat(col, 0.35)));
  // 右侧边是时间轴：最前面是现在，越往后越早；每隔一段画一个小刻度
  const tx = W / 2 + 0.35, tpts = [new THREE.Vector3(tx, 0, ZF), new THREE.Vector3(tx, 0, ZB)];
  for (let k = 0; k <= 4; k++) { const z = ZF + ((ZB - ZF) * k) / 4; tpts.push(new THREE.Vector3(tx, 0, z), new THREE.Vector3(tx + 0.3, 0, z)); }
  G.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(tpts), lineMat(0xffffff, 0.45)));
  const tw = last ? null : ['rows2', 'solo']; // 并排成一排时只在最右边那个频段标一次
  anchor(spectrum, '现在', 'time', tx, 0, ZF, { parent: G, off: [1.3, 0, 0], when: tw });
  anchor(spectrum, `${SPAN} 秒前`, 'time', tx, 0, ZB, { parent: G, off: [1.6, 0, 0], when: tw });
});
spectrum.add = (a) => {
  const col = colorOf(a);
  const xc = xOf(a.band, a.f);
  const halfW = ((a.w / 2) / (BANDS[a.band].f1 - BANDS[a.band].f0)) * BW[a.band];
  const nv = (K + 1) * T;
  const pos = new Float32Array(nv * 3), fade = new Float32Array(nv * 4).fill(1); // 越往后越透明
  for (let i = 0; i < T; i++) {
    const f = Math.pow(i / (T - 1), 1.6) * 0.92 + 0.08;
    for (let k = 0; k <= K; k++) {
      const n = i * (K + 1) + k, p = n * 3;
      pos[p] = xc + (k / K * 2 - 1) * halfW;
      pos[p + 2] = zOf(i);
      fade[n * 4 + 3] = f;
    }
  }
  const posAttr = new THREE.BufferAttribute(pos, 3), fadeAttr = new THREE.BufferAttribute(fade, 4);
  const tri = [], seg = [], front = [];
  for (let i = 0; i < T - 1; i++) for (let k = 0; k < K; k++) {
    const p = i * (K + 1) + k, q = p + K + 1;
    tri.push(p, q, p + 1, p + 1, q, q + 1);
  }
  for (let i = T - 1; i >= 0; i -= 3) for (let k = 0; k < K; k++) seg.push(i * (K + 1) + k, i * (K + 1) + k + 1);
  for (let k = 0; k <= K; k++) front.push((T - 1) * (K + 1) + k);
  const mk = (index) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', posAttr);
    g.setAttribute('color', fadeAttr);
    g.setIndex(index);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(xc, RH / 2, 0), 9);
    return g;
  };
  const baseFill = a.role === 'mine' ? 0.2 : a.role === 'int' ? 0.15 : a.role === 'sib' ? 0.09 : 0.08;
  const baseLine = a.role === 'oth' || a.role === 'sib' ? 0.34 : 0.55;
  const mesh = new THREE.Mesh(mk(tri), new THREE.MeshBasicMaterial({ color: col, vertexColors: true, transparent: true, opacity: baseFill, blending: ADD, depthWrite: false, side: THREE.DoubleSide }));
  const lines = new THREE.LineSegments(mk(seg), new THREE.LineBasicMaterial({ color: col, vertexColors: true, transparent: true, opacity: baseLine, blending: ADD, depthWrite: false }));
  const edge = new THREE.Line(mk(front), new THREE.LineBasicMaterial({ color: new THREE.Color(col).lerp(new THREE.Color(0xffffff), a.role === 'oth' ? 0.15 : 0.4), transparent: true, opacity: a.role === 'sib' ? 0.6 : 1 }));
  mesh.userData.ap = a;
  const group = new THREE.Group();
  group.add(mesh, lines, edge);
  spectrum.bands[a.band].add(group);
  a.r = { group, mesh, lines, posAttr, xc, baseFill, baseLine };
  applyLook(a);
  updateRidge(a);
};
function applyLook(a) {
  const look = LOOKS[state.look], mine = a.role === 'mine', r = a.r;
  r.mesh.material.blending = look.flat ? THREE.NormalBlending : ADD;
  r.lines.material.blending = look.flat && !mine ? THREE.NormalBlending : ADD; // 线条画法里只有我的网络还发光
  r.mesh.renderOrder = look.flat ? (mine ? 3 : 1) : 0; // 半透明要分先后：我的画在最上面，不被别人盖住
  r.lines.renderOrder = look.flat ? (mine ? 4 : 2) : 0;
}
function setLook(name) {
  if (!LOOKS[name] || name === state.look) return;
  state.look = name;
  for (const a of src.aps) if (a.r) applyLook(a);
}
spectrum.remove = (a) => { if (a.r) { drop(a.r.group); a.r = null; } };
function updateRidge(a) {
  const pos = a.r.posAttr.array;
  let p = 1;
  for (let i = 0; i < T; i++) {
    const hh = norm(a.hist[i]) * RH;
    for (let k = 0; k <= K; k++) {
      const u = Math.abs(k / K * 2 - 1);
      pos[p] = hh * (1 - u * u * u);
      p += 3;
    }
  }
  a.r.posAttr.needsUpdate = true;
}
spectrum.update = () => {
  const { fill = 1, line = 1 } = LOOKS[state.look];
  for (const a of src.aps) {
    const r = a.r;
    if (!r) continue;
    if (spectrum.dirty) updateRidge(a);
    r.group.visible = vis(a);
    const k = state.sel ? (a === state.sel ? 1.9 : 0.3) : a === state.hover ? 1.6 : 1;
    r.mesh.material.opacity = Math.min(0.75, r.baseFill * fill * k);
    r.lines.material.opacity = Math.min(1, r.baseLine * line * k);
  }
  spectrum.dirty = false;
};
spectrum.labelPos = (a, out) => out.set(a.r.xc, norm(a.sm) * RH + 0.3, ZF).applyMatrix4(spectrum.bands[a.band].matrixWorld);
spectrum.hits = () => src.aps.filter((a) => a.r && vis(a)).map((a) => a.r.mesh);

const VIEWS = { towers, lanes, galaxy, spectrum };
const viewOf = () => VIEWS[MODES[state.mode].view];
const partOf = (a, view) => (view === towers ? a.t : view === lanes ? a.l && a.l.main : view === galaxy ? a.g : a.r);

// ---------- 网络的增删改（实时扫描时网络会出现和消失） ----------
function addAp(a) {
  if (!SHOWN.includes(a.band)) return;
  for (const v of Object.values(VIEWS)) v.add(a);
  const d = el('div', 'lbl');
  d.append((a.ln = el('b', null, a.ssid)), (a.lv = el('i', null, '')));
  labelsEl.append(d);
  a.lbl = d;
  styleLabel(a);
}
function styleLabel(a) {
  a.lbl.className = 'lbl ' + (a.role === 'mine' ? 'mine' : a.role === 'int' ? 'int' : '') + (a === state.sel ? ' sel' : '');
  a.ln.textContent = a.ssid;
  a.lblW = [...a.ssid].reduce((s, c) => s + (c.charCodeAt(0) > 255 ? 12 : 6.9), 0) + 56;
}
function removeAp(a) {
  for (const v of Object.values(VIEWS)) v.remove(a);
  a.lbl?.remove();
  a.lbl = null;
  if (state.sel === a) select(null);
  if (state.hover === a) state.hover = null;
}
src.on.add = (a) => { ensureShown(a); addAp(a); };
src.on.info = (a) => { if (state.sel === a) fillDetail(a); };
src.on.remove = removeAp;
src.on.change = (a) => { // 关系或信道变了：重建它的模型（颜色、位置都可能不同）
  ensureShown(a);
  if (!SHOWN.includes(a.band)) return;
  if (!a.lbl) return addAp(a);
  for (const v of Object.values(VIEWS)) { v.remove(a); v.add(a); }
  styleLabel(a);
  if (state.sel === a && !isNative) fillDetail(a);
};
src.aps.forEach(addAp);

// ---------- 镜头 ----------
const PRESET = {
  strength: { dir: [0.14, 0.2, 1], tgt: [0, 6.2, 0], w: 36, h: 13.5, fov: 40, narrow: { dir: [0.9, 0.3, 1], tgt: [0, 2.8, 0], w: 14, h: 15 } },
  crowd: { dir: [-0.2, 0.42, 1], tgt: [0, 4.6, 0], w: 33, h: 12, fov: 40,
    narrow: { dir: [-0.3, 0.42, 1], tgt: [0, 3.4, 0], w: 31.5, h: 15 },
    rows2: { dir: [-0.32, 0.62, 1], tgt: [0, 2, 0], w: 20, h: 19 },
    solo: { dir: [-0.3, 0.45, 1], tgt: [0, 2.8, 0], w: 20, h: 11 } },
  radar: { dir: [0.25, 0.46, 1], tgt: [0, 1.5, 0], w: 41, h: 25, fov: 50, narrow: { dir: [0.2, 0.62, 1], tgt: [0, 1.8, 0], w: 30, h: 22 } },
  spectrum: { dir: [-0.3, 0.4, 1], tgt: [0, 2.2, -1.5], w: 41, h: 14.5, fov: 42,
    narrow: { dir: [-0.3, 0.4, 1], tgt: [0, 4.2, -2], w: 36, h: 17 },
    rows2: { dir: [-0.22, 0.85, 1], tgt: [0, 1.2, -2], w: 26, h: 26 },
    solo: { dir: [-0.3, 0.42, 1], tgt: [0, 2.6, -2], w: 21, h: 13 } },
  list: { dir: [0, 0.2, 1], tgt: [0, 2.9, -1.5], w: 41, h: 10.5, fov: 16, solo: { w: 24 } },
};
const EMBED_ZOOM = { strength: 0.76, crowd: 1.02, radar: 0.8, spectrum: 0.97 }; // App 里两侧没有面板压着，可以离得更近
const BANDED = { crowd: 1, spectrum: 1, list: 1 }; // 这几个模式的取景跟着频段布局走
function fit(name) {
  const portrait = freeAspect() < 0.8;
  const variant = BANDED[name] && layoutName !== 'wide' ? layoutName : portrait ? 'narrow' : null;
  const p = { ...PRESET[name], ...(variant ? PRESET[name][variant] : null) };
  const tan = Math.tan(rad(p.fov / 2));
  const dist = (Math.max(p.w / freeAspect(), p.h) / (2 * tan)) * (stageHeight() / freeH()) * (isNative ? EMBED_ZOOM[name] : 1) * (state.air ? 0.88 : 1);
  const tgt = new THREE.Vector3(...p.tgt);
  if (innerWidth <= 860 && name !== 'list') tgt.y += dist * tan * 0.08; // 手机上顶部有一张状态卡，把场景稍微下移
  if (!isNative && state.air) tgt.y -= dist * tan * (innerWidth <= 860 ? 0.16 : 0.12); // 给底部的时间条让位
  if (isNative && name === 'radar') tgt.y -= dist * tan * 0.12; // 星图上移一点，给 App 底部的图例让位
  const dir = new THREE.Vector3(...p.dir);
  if (state.air && name === 'radar' && src.me?.g) { // 演示干扰：转到我的信道对面，让抢信道的几家落在画面正中，不被两侧面板挡住
    const a = src.me.g.ang + Math.PI + 0.3, flat = Math.hypot(dir.x, dir.z);
    dir.set(flat * Math.cos(a), dir.y, flat * Math.sin(a));
  }
  return { pos: tgt.clone().addScaledVector(dir.normalize(), dist), tgt, fov: p.fov };
}
let tween = null, resizeTimer = 0;
function flyTo(to, dur = 0.65) {
  tween = { p0: camera.position.clone(), t0: controls.target.clone(), p1: to.pos, t1: to.tgt, f0: camera.fov, f1: to.fov, t: 0, dur };
  controls.enabled = false;
}
const spins = () => state.mode === 'radar' && !reduceMotion && !state.sel && !state.air;
function setMode(m, dur) {
  if (m !== 'radar' && state.air) applyAir(false);
  state.mode = m;
  state.hover = null;
  document.body.className = document.body.className.replace(/mode-\w+/, 'mode-' + m);
  document.querySelectorAll('#modes button').forEach((b) => b.classList.toggle('on', b.dataset.mode === m));
  $('#hint').textContent = MODES[m].hint && `${MODES[m].hint} · 拖动旋转，右键或 Shift+拖动平移，双击复位`;
  controls.autoRotate = spins();
  resize();
  flyTo(fit(m), dur);
  if (m === 'list') renderPractical();
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(resize, 650); // 列表模式下画布高度有过渡动画
}
function applyAir(on) {
  state.air = on;
  air.set(on);
  document.body.classList.toggle('air', on);
  $('#airGo').textContent = on ? '停止演示' : '演示干扰原理（模拟）';
  controls.autoRotate = spins();
}
// 网页版的开关：会顺带切到星图，并确保我的频段没被筛掉
function toggleAir() {
  const on = !state.air;
  if (on && src.me && state.band !== 'all' && state.band !== src.me.band) document.querySelector('#filters [data-band="all"]').click();
  applyAir(on);
  if (on && state.mode !== 'radar') setMode('radar'); else flyTo(fit(state.mode), 0.8);
}
function stageHeight() {
  // 过渡期间用目标高度，避免相机先按旧尺寸取景
  if (state.mode === 'list' && innerWidth > 860) return Math.round(innerHeight * 0.44); // 手机上列表占满全屏，不留图
  return innerHeight;
}
function resize() {
  const w = stage.clientWidth, h = stageHeight();
  renderer.setSize(w, h, false);
  composer.setSize(w, h);
  camera.aspect = w / h;
  applyInset();
  camera.updateProjectionMatrix();
  layoutBands();
  for (const an of anchors) if (an.texts) an.el.textContent = an.texts[w < 700 ? 1 : 0];
}
addEventListener('resize', () => {
  resize();
  if (!tween) return flyTo(fit(state.mode), 0.4);
  const to = fit(state.mode); // 镜头正在移动时尺寸变了（比如 App 的详情面板滑出来），改成飞向新尺寸的取景
  Object.assign(tween, { p1: to.pos, t1: to.tgt, f1: to.fov });
});

// ---------- 选中与拾取 ----------
function select(a, fromApp) {
  state.sel = a;
  document.body.classList.toggle('has-sel', !!a);
  $('#detail').hidden = !a || isNative;
  controls.autoRotate = spins();
  for (const x of src.aps) x.lbl?.classList.toggle('sel', x === a);
  if (isNative) { if (!fromApp) post({ type: 'select', id: a ? a.id : null }); return; } // App 让选的就不再回报，免得连点时旧的盖掉新的
  if (a) fillDetail(a);
  if (state.mode === 'list') renderPractical();
}
function fillDetail(a) {
  const col = cssCol(colorOf(a));
  $('#dDot').style.background = col;
  $('#dSsid').textContent = a.ssid;
  $('#dRole').textContent = a.role === 'int' ? `在抢你的信道 · 占了你 ${Math.max(1, Math.round(a.overlap * 100))}% 的带宽${a.onPrimary ? '，压在主信道上' : ''}` : a.role === 'mine' ? (src.guess ? '当前连接（按信道推测）' : '当前连接') : a.role === 'sib' ? '你的路由器发出的另一个网络，不算干扰' : '和你的信道不重叠，互不影响';
  const rows = [['频段 / 信道', `${BANDS[a.band].name} · ${a.ch}`], ['带宽', `${a.w} MHz`], ['协议', a.gen || '未知'], ['加密', a.sec, a.sec === '开放' ? 'warn' : '']];
  if (a.role === 'int') rows.push(['对你的影响', `可能${IMPACT[impact(a)]}`, impact(a) === 2 ? 'warn' : ''], ['怎么影响', HOW[a.how]]);
  if (a.vendor) rows.push(['厂商', a.vendor]);
  if (a.type) rows.push(['设备类型', a.type]);
  if (a.sta != null) rows.push(['接入设备', `${a.sta} 台`]);
  if (a.util != null) rows.push(['信道占用', `${a.util}%`, a.util >= 50 ? 'warn' : '']);
  if (a.bssid) rows.push(['BSSID', a.bssid]);
  const shadows = a === src.me ? src.aps.filter((x) => x.shadow).length : 0;
  if (shadows) rows.push(['同机隐藏', `${shadows} 个，已并入`]);
  $('#dList').replaceChildren(...rows.flatMap(([k, v, c]) => [el('dt', null, k), el('dd', c, v)]));
  $('#dBar').style.background = col;
}
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
function pick(ev) {
  const r = canvas.getBoundingClientRect(), view = viewOf();
  if (view === spectrum) {
    // 先按正面轮廓在屏幕上的投影判断：点在拱形里面就算选中，重叠时取最矮的那座
    const px = ev.clientX - r.left, py = ev.clientY - r.top;
    let best = null;
    for (const a of src.aps) {
      if (!a.r || !vis(a)) continue;
      const pos = a.r.posAttr.array, base = (T - 1) * (K + 1) * 3;
      let inside = false, behind = false, jx = 0, jy = 0;
      for (let k = 0; k <= K + 1; k++) {
        const q = base + Math.min(k, K) * 3;
        v3.set(pos[q], k === 0 || k > K ? 0 : pos[q + 1], pos[q + 2]).applyMatrix4(spectrum.bands[a.band].matrixWorld).project(camera);
        if (v3.z >= 1) { behind = true; break; } // 转到相机背后的点投影会翻过来，不能算
        const x = (v3.x * 0.5 + 0.5) * r.width, y = (-v3.y * 0.5 + 0.5) * r.height;
        if (k > 0 && (y > py) !== (jy > py) && px < ((jx - x) * (py - y)) / (jy - y) + x) inside = !inside;
        jx = x; jy = y;
      }
      if (inside && !behind && (!best || a.sm < best.sm)) best = a;
    }
    if (best) return best;
  }
  ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const hits = ray.intersectObjects(view.hits(), false);
  return hits.length ? hits[0].object.userData.ap : null;
}
let down = null;
canvas.addEventListener('pointerdown', (e) => { down = [e.clientX, e.clientY]; });
canvas.addEventListener('pointerup', (e) => {
  if (!down) return;
  const moved = Math.hypot(e.clientX - down[0], e.clientY - down[1]);
  down = null;
  if (moved < 6) select(pick(e));
});
canvas.addEventListener('pointermove', (e) => {
  if (e.pointerType !== 'mouse' || down) return;
  state.hover = pick(e);
  canvas.style.cursor = state.hover ? 'pointer' : 'grab';
});
canvas.addEventListener('pointerleave', () => { state.hover = null; });
canvas.addEventListener('dblclick', () => flyTo(fit(state.mode), 0.5)); // 平移、转乱了：双击回到默认视角
$('#detailClose').addEventListener('click', () => select(null));

// ---------- 界面 ----------
if (!HAS6) { $('#key6').hidden = true; document.querySelector('#filters [data-band="6"]').hidden = true; }
$('#modes').addEventListener('click', (e) => { const m = e.target.dataset.mode; if (m && m !== state.mode) setMode(m); });
$('#lblBtn').textContent = LABEL_MODES[state.labels];
$('#lblBtn').classList.toggle('on', state.labels !== 'auto');
$('#lookBtn').textContent = LOOKS[state.look].title;
$('#airGo').addEventListener('click', () => { $('#help').hidePopover(); toggleAir(); });
$('#airClose').addEventListener('click', () => (isNative ? post({ type: 'airOff' }) : toggleAir()));
$('#filters').addEventListener('click', (e) => {
  const b = e.target;
  let relayout = false;
  if (b.id === 'onlyInt') { state.onlyInt = !state.onlyInt; b.classList.toggle('on', state.onlyInt); }
  else if (b.id === 'lblBtn') {
    const keys = Object.keys(LABEL_MODES);
    state.labels = keys[(keys.indexOf(state.labels) + 1) % keys.length];
    b.textContent = LABEL_MODES[state.labels];
    b.classList.toggle('on', state.labels !== 'auto');
    try { localStorage.setItem('netscan.labels', state.labels); } catch { /* 存不了就算了 */ }
  }
  else if (b.id === 'lookBtn') {
    const keys = Object.keys(LOOKS);
    setLook(keys[(keys.indexOf(state.look) + 1) % keys.length]);
    b.textContent = LOOKS[state.look].title;
    try { localStorage.setItem('netscan.look', state.look); } catch { /* 存不了就算了 */ }
  }
  else if (b.id === 'rowsBtn') { state.rows = state.rows === 2 ? 1 : 2; b.classList.toggle('on', state.rows === 2); relayout = true; }
  else if (b.dataset.band) {
    state.band = b.dataset.band;
    document.querySelectorAll('#filters [data-band]').forEach((x) => x.classList.toggle('on', x === b));
    relayout = true;
  } else return;
  if (relayout) { layoutBands(); if (BANDED[state.mode]) flyTo(fit(state.mode), 0.5); }
  if (state.sel && !vis(state.sel)) select(null);
  towers.resort = 0;
  lanes.acc = 1;
  renderHud();
  if (state.mode === 'list') renderPractical();
});
document.querySelector('thead').addEventListener('click', (e) => {
  const k = e.target.dataset.k;
  if (!k) return;
  state.sort = { k, asc: state.sort.k === k ? !state.sort.asc : k !== 'rssi' };
  document.querySelectorAll('th').forEach((th) => { th.classList.toggle('sorted', th.dataset.k === k); th.classList.toggle('asc', th.dataset.k === k && state.sort.asc); });
  renderPractical();
});
let authMsg = '';
// 顶部那条提示：扫描出错、正在用模拟数据、缺授权，三者取最要紧的一条；只有缺授权时点它有用
function notice() {
  if (src.fallbackReason) return { text: `正在显示模拟数据：${src.fallbackReason}` };
  if (src.error) return { text: src.error };
  if (src.live && src.auth !== 'authorized') return { text: authMsg || '网络名称被系统隐藏 · 点这里授权显示', auth: true };
  return null;
}
$('#authHint').addEventListener('click', async () => {
  if (!notice()?.auth) return;
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  if (!local) { authMsg = '请在运行 NetScan 的那台 Mac 上点这里授权'; return renderHud(); }
  await fetch('/api/authorize', { method: 'POST' }).catch(() => {});
  authMsg = src.auth === 'denied' ? '请到“系统设置 › 隐私与安全性 › 定位服务”打开 NetScan Agent' : '已弹出系统授权窗口，请点“允许”';
  renderHud();
});

const spark = $('#spark'), sctx = spark.getContext('2d');
// 到路由器的延迟：每秒测一次，竖条突然变高就是那一下变慢了
const link = isNative ? null : createLink(src);
if (link) { const go = async () => { await link.poll(); renderLink(); }; go(); setInterval(go, 1000); }
function renderLink() {
  const me = src.me, h = linkHealth(link.samples, src.aps, src.conn.rssi), tint = { steady: '#30d158', some: '#ffb340', bad: '#ff6961' }[h.state] || '';
  const good = link.samples.filter((s) => !s.scan), now = good.findLast((s) => s.ms != null);
  const ms = me && link.ok && now ? (now.ms < 10 ? now.ms.toFixed(1) : now.ms.toFixed(0)) : '--';
  $('#lMs').textContent = $('#vMs').textContent = ms;
  $('#vMs').style.color = ms === '--' ? '' : tint;
  $('#lTag').textContent = !me ? '' : link.ok ? h.title : '这台设备上测不了';
  $('#lTag').style.color = tint;
  $('#lText').textContent = me && link.ok ? h.text : '';
  const cv = $('#lChart'), c = cv.getContext('2d'), W = cv.width, H = cv.height, vals = good.slice(-60);
  c.clearRect(0, 0, W, H);
  if (!me || !link.ok) return;
  const top = Math.max(15, ...vals.map((s) => s.ms || 0)) * 1.1, w = (W - 52) / 60;
  c.fillStyle = 'rgba(255,255,255,.1)';
  c.fillRect(0, H - 2, W - 52, 2);
  vals.forEach((s, i) => {
    const y = s.ms == null ? H : Math.max(4, (s.ms / top) * H);
    c.fillStyle = s.ms == null ? '#ff453a' : '#64d2ff';
    c.fillRect((60 - vals.length + i) * w, H - y, w - 2, y);
  });
  c.fillStyle = 'rgba(235,235,245,.6)'; c.font = '20px -apple-system, system-ui, sans-serif'; c.textAlign = 'right';
  c.fillText(String(Math.round(top)), W - 4, 18);
  c.fillText('0', W - 4, H - 2);
}
function renderHud() {
  if (isNative) return;
  const c = src.conn, me = src.me;
  $('#apCount').textContent = src.aps.filter(vis).length;
  $('#simBadge').hidden = src.live;
  $('#statusText').textContent = src.live ? (src.stale ? '扫描中断' : '实时扫描') : '演示';
  document.querySelector('.status').classList.toggle('stale', !!src.stale);
  const note = notice();
  $('#authHint').hidden = !note;
  if (note) { $('#authHint').textContent = note.text; $('#authHint').style.cursor = note.auth ? '' : 'default'; }

  const v = verdict(src);
  $('#vIcon').className = 'v-icon ' + (v.level === 'good' ? '' : v.level);
  $('#vIcon').textContent = v.level === 'good' ? '✓' : '!';
  $('#vTitle').textContent = v.title;
  $('#vText').textContent = v.text;
  // 手机上把健康分和几个读数并进这一张卡
  $('#vScore').textContent = me ? c.score : '--';
  $('#vArc').style.strokeDashoffset = me ? 213.6 * (1 - c.score / 100) : 213.6;
  $('#vArc').style.stroke = c.score >= 75 ? '#30d158' : c.score >= 50 ? '#ff9f0a' : '#ff453a';
  const grade = (v, good, ok) => (v >= good ? '#30d158' : v >= ok ? '#ff9f0a' : '#ff453a');
  $('#vRssi').textContent = me ? Math.round(c.rssi) : '--'; $('#vRssi').style.color = me ? grade(c.rssi, -67, -75) : '';
  $('#vSnr').textContent = me ? Math.round(c.snr) : '--'; $('#vSnr').style.color = me ? grade(c.snr, 25, 15) : '';
  $('#vRate').textContent = me ? c.rate : '--';
  $('#vNoise').textContent = me ? Math.round(c.noise) : '--';

  const arc = $('#scoreArc');
  if (me) {
    $('#score').textContent = c.score;
    arc.style.strokeDashoffset = 213.6 * (1 - c.score / 100);
    arc.style.stroke = c.score >= 75 ? '#30d158' : c.score >= 50 ? '#ff9f0a' : '#ff453a';
    $('#cSsid').textContent = me.ssid;
    $('#cSub').textContent = `信道 ${me.ch} · ${me.w} MHz${me.gen ? ' · ' + me.gen : ''}`;
    $('#cRssi').textContent = Math.round(c.rssi);
    $('#cSnr').textContent = Math.round(c.snr);
    $('#cRate').textContent = c.rate;
    $('#cNoise').textContent = Math.round(c.noise);
  } else {
    arc.style.strokeDashoffset = 213.6;
    $('#cSsid').textContent = '未连接';
    $('#cSub').textContent = '这台设备没有连上 WiFi';
    for (const id of ['score', 'cRssi', 'cSnr', 'cRate', 'cNoise']) $('#' + id).textContent = '--';
  }

  const h = src.connHist, W = spark.width, H = spark.height;
  sctx.clearRect(0, 0, W, H);
  if (h.length > 1) {
    // 纵轴至少跨 20 dB：一两个 dB 的正常抖动看起来就该是平的
    const min = Math.min(...h), max = Math.max(...h), pad = Math.max(4, (20 - (max - min)) / 2), lo = min - pad, hi = max + pad;
    const y = (val) => H - 6 - ((val - lo) / (hi - lo)) * (H - 12);
    sctx.beginPath();
    h.forEach((val, i) => { const x = (i / 119) * W; i ? sctx.lineTo(x, y(val)) : sctx.moveTo(x, y(val)); });
    sctx.strokeStyle = '#64d2ff'; sctx.lineWidth = 3; sctx.lineJoin = 'round'; sctx.lineCap = 'round';
    sctx.stroke();
    sctx.lineTo(((h.length - 1) / 119) * W, H); sctx.lineTo(0, H); sctx.closePath();
    sctx.fillStyle = 'rgba(100,210,255,.12)'; sctx.fill();
    sctx.fillStyle = 'rgba(235,235,245,.6)'; sctx.font = '20px -apple-system, system-ui, sans-serif'; sctx.textAlign = 'right'; // 画布是两倍分辨率
    sctx.fillText(`${Math.round(hi)}`, W - 4, 20);
    sctx.fillText(`${Math.round(lo)} dBm`, W - 4, H - 6);
  }

  const ints = rivals(src.aps).slice(0, 5);
  $('#intList').replaceChildren(...(ints.length ? ints.map((a) => {
    const li = el('li');
    const bar = el('div', 'b'), fill = el('span');
    fill.style.width = Math.round(Math.min(1, a.score) * 100) + '%';
    bar.append(fill);
    li.append(el('span', 'n', a.ssid), el('span', 'v', `${Math.round(a.rssi)} dBm`), el('span', 'imp i' + impact(a), '影响' + IMPACT[impact(a)]), bar);
    li.title = '按信号强弱和重叠推算：' + HOW[a.how];
    li.addEventListener('click', () => select(a));
    return li;
  }) : [el('li', 'empty', me ? '没有，你的信道很干净' : '—')]));

  const bl = blocks(src);
  $('#blkTitle').textContent = me ? `${BANDS[me.band].name} 各信道有多挤` : '信道拥挤度';
  $('#blocks').replaceChildren(...bl.map((b) => {
    const row = el('div', 'blk' + (b.current ? ' cur' : '') + (b.best ? ' best' : ''));
    const bar = el('div', 'b'), fill = el('span');
    fill.style.width = Math.max(3, Math.round(b.load * 100)) + '%';
    bar.append(fill);
    row.append(el('span', null, b.label), bar, el('span', 'tag ' + (b.current ? 'cur' : b.best ? 'best' : ''), b.current ? '你在这' : b.best ? '推荐' : b.dfs ? 'DFS' : '可用'));
    return row;
  }));
  const best = bl.find((b) => b.best), cur = bl.find((b) => b.current);
  $('#advice').hidden = !best;
  if (best) {
    $('#advice').textContent = bl.length === 1 ? ONLY_BLOCK(me.w) : best === cur
      ? '其他信道没有明显更空的，不用调整。'
      : `建议把路由器换到信道 ${best.label}，干扰比现在少约 ${gain(cur, best)}%${best.dfs ? '（DFS 信道，遇雷达会自动避让）' : ''}。`;
  }

  if (state.sel) {
    $('#dRssi').textContent = Math.round(state.sel.rssi);
    $('#dWord').textContent = 'dBm · ' + quality(state.sel.rssi).word;
    $('#dBar').style.width = Math.round(norm(state.sel.rssi) * 100) + '%';
  }
}

function renderPractical() {
  const c = src.conn, me = src.me, bl = blocks(src), best = bl.find((b) => b.best), cur = bl.find((b) => b.current);
  const nInt = src.aps.filter((a) => a.role === 'int').length, nOpen = src.aps.filter((a) => a.sec === '开放').length;
  const tile = (label, value, small, cls) => { const t = el('div', 'tile ' + (cls || '')); t.append(el('span', null, label), el('b', null, value), el('small', null, small)); return t; };
  $('#tiles').replaceChildren(
    tile('当前连接', me ? me.ssid : '未连接', me ? `信道 ${me.ch} · ${me.w} MHz${me.gen ? ' · ' + me.gen : ''}` : ''),
    tile('信号 / 信噪比', me ? `${Math.round(c.rssi)} dBm / ${Math.round(c.snr)} dB` : '--', me ? `${quality(c.rssi).word} · 协商速率 ${c.rate} Mbps` : ''),
    tile('抢信道的网络', `${nInt} 个`, nInt ? '表格里“关系”一列标了出来' : '信道干净', nInt ? 'bad' : 'good'),
    tile('建议信道', !best ? '--' : best === cur ? '保持不变' : best.label, !best ? '' : best === cur ? '没有明显更空的' : `干扰少约 ${gain(cur, best)}%`, 'good'),
    tile('安全提示', nOpen ? `${nOpen} 个开放网络` : '无', nOpen ? '附近有未加密网络，不要连接' : '', nOpen ? 'bad' : ''));

  const { k, asc } = state.sort;
  const val = (x) => (k === 'role' ? ROLE_ORDER.indexOf(x.role) : x[k]);
  const rows = src.aps.filter(vis).sort((p, q) => {
    const a = val(p), b = val(q);
    if (a == null || b == null) return (a == null) - (b == null); // 没有数据的不管升序降序都排最后
    const d = typeof a === 'number' ? a - b : String(a).localeCompare(String(b), 'zh');
    return asc ? d : -d;
  });
  document.querySelector('#practical table').classList.toggle('nosta', !rows.some((a) => a.sta != null)); // 附近没有路由器广播设备数，就不占这一列
  $('#tbody').replaceChildren(...rows.map((a) => {
    const tr = el('tr', a === state.sel ? 'sel' : '');
    const col = cssCol(colorOf(a));
    const name = el('td', 'name'); const dot = el('i'); dot.style.background = col; name.append(dot, a.ssid);
    const sig = el('td'); const wrap = el('span', 'sig'); const bar = el('span', 'bar'); const fill = el('span');
    fill.style.cssText = `width:${Math.round(norm(a.rssi) * 100)}%;background:${col}`;
    bar.append(fill); wrap.append(bar, `${Math.round(a.rssi)} dBm · ${quality(a.rssi).word}`); sig.append(wrap);
    tr.append(name, el('td', null, BANDS[a.band].name), el('td', null, String(a.ch)), el('td', null, `${a.w} MHz`), sig, el('td', 'sta', a.sta == null ? '—' : `${a.sta} 台${a.util == null ? '' : ` · 占用 ${a.util}%`}`), el('td', null, a.gen || '—'), el('td', a.sec === '开放' ? 'warn' : '', a.sec), el('td', null, ROLE_TEXT[a.role]));
    tr.addEventListener('click', () => select(a === state.sel ? null : a));
    return tr;
  }));
}

// ---------- 标签布局 ----------
// 每帧都会走到这里，值没变就不碰页面
function place(node, opacity, transform) {
  if (node.op !== opacity) node.style.opacity = node.op = opacity;
  if (transform !== undefined && node.tf !== transform) node.style.transform = node.tf = transform;
}
function updateLabels() {
  const w = stage.clientWidth, h = stage.clientHeight, view = viewOf(), ready = view.k > 0.5;
  const placed = [], narrow = w < 700, acting = air.on && view === galaxy, textOf = acting ? air.word : view.labelText;
  const floorY = acting ? h - (isNative ? insetNow.b - 6 : 155) : Infinity; // 时间条后面不露零碎的刻度
  scene.updateMatrixWorld();
  for (const an of anchors) {
    if (an.view !== view || !ready || an.hidden || (an.desk && narrow) || !an.parent.visible || (an.when && !an.when.includes(layoutName))) { place(an.el, 0); continue; }
    v3.copy(an.pos).applyMatrix4(an.parent.matrixWorld);
    if (an.off) v3.add(an.off);
    v3.project(camera);
    if (v3.z >= 1 || Math.abs(v3.x) > 1.02 || Math.abs(v3.y) > (an.keep ? 1.3 : 1.02)) { place(an.el, 0); continue; }
    const sx = (v3.x * 0.5 + 0.5) * w, y = (-v3.y * 0.5 + 0.5) * h;
    const sy = isNative && an.keep ? Math.min(y, h - insetNow.b + 16) : y;
    if (sy > floorY) { place(an.el, 0); continue; }
    place(an.el, 1, `translate(${sx.toFixed(1)}px,${sy.toFixed(1)}px) translate(-50%,-50%)`);
    if (an.block) placed.push([sx - an.block / 2, sy - 13, an.block, 26]); // 网络标签要给它让位
  }
  const list = [];
  for (const a of src.aps) {
    if (!a.lbl) continue;
    let show = ready && vis(a) && !!partOf(a, view);
    if (show) {
      view.labelPos(a, v3).project(camera);
      show = v3.z < 1 && Math.abs(v3.x) < 1.05 && Math.abs(v3.y) < 1.05;
    }
    if (!show) { place(a.lbl, 0); continue; }
    a.sx = (v3.x * 0.5 + 0.5) * w; a.sy = (-v3.y * 0.5 + 0.5) * h;
    a.pri = (a === state.sel ? 1000 : 0) + (a === state.hover ? 900 : 0) + (a.role === 'mine' ? 800 : a.role === 'int' ? 400 : 0) + a.sm + 100;
    if (acting && a.pri < 900) { // 演示干扰时只标参与的几家，正在发的优先
      if (!air.has(a)) { place(a.lbl, 0); continue; }
      a.pri += air.talking(a) ? 200 : 0;
      a.lbl.classList.toggle('talk', air.talking(a));
      list.push(a);
      continue;
    }
    a.lbl.classList.remove('talk');
    // 标签收起时，只留选中 / 指着的那个（“仅我”再加上当前连接）
    if (state.labels !== 'auto' && a.pri < 900 && !(state.labels === 'mine' && a === src.me)) { place(a.lbl, 0); continue; }
    list.push(a);
  }
  list.sort((p, q) => q.pri - p.pri);
  // 为了不挡图：带名字的标签只给最要紧的几个，其余的只在头顶留一个小数字，再挤就不显示（点一下能看详情）
  const hit = (x, y, bw, bh) => placed.some((b) => x < b[0] + b[2] && x + bw > b[0] && y < b[1] + b[3] && y + bh > b[1]);
  let full = 0;
  for (const a of list) {
    const force = a.pri >= 900;
    const named = force || ((view.names ? view.names(a) : true) && full < (narrow ? 4 : 12));
    const fw = a.lblW + (textOf ? 30 : 0);
    const fx = Math.max(insetNow.l + 6, Math.min(w - fw - 6, a.sx - fw / 2)), fy = a.sy - 30; // 贴边的往里收，不让它出屏
    let mode = null;
    if (named && (force || !hit(fx, fy, fw, 24))) mode = 'full';
    else if (view.mini !== false && !hit(a.sx - 20, a.sy - 25, 40, 19)) mode = 'mini';
    if (!mode) { place(a.lbl, 0); continue; }
    if (mode === 'full') { placed.push([fx, fy, fw, 24]); full++; } else placed.push([a.sx - 20, a.sy - 25, 40, 19]);
    a.lbl.classList.toggle('mini', mode === 'mini');
    a.lv.textContent = (textOf && (mode === 'full' || acting) && textOf(a)) || Math.round(a.sm);
    const x = mode === 'full' ? fx + fw / 2 : a.sx;
    place(a.lbl, 1, `translate(${x.toFixed(1)}px,${a.sy.toFixed(1)}px) translate(-50%,-135%)`);
  }
}

// ---------- 逐帧更新 ----------
const clock = new THREE.Clock();
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const BLOOM = { strength: 0.26, crowd: 0.12, radar: 0.5, list: 0.08 }; // 频谱的光晕看选了哪种画法
const BLOOM_R = { radar: 0.75 }; // 星图的光晕铺得更开
let simAcc = 0, hudAcc = 0, tblAcc = 0;

let paused = false; // App 切到原生列表时停掉渲染，省电
function frame() {
  if (paused) return;
  const dt = Math.min(clock.getDelta(), 0.05);
  time += dt;
  simAcc += dt;
  while (simAcc > STEP) { simAcc -= STEP; src.step(); spectrum.dirty = true; }
  for (const a of src.aps) a.sm += (a.rssi - a.sm) * Math.min(1, dt * 3);

  if (tween) {
    tween.t = Math.min(1, tween.t + dt / tween.dur);
    const e = ease(tween.t);
    camera.position.lerpVectors(tween.p0, tween.p1, e);
    controls.target.lerpVectors(tween.t0, tween.t1, e);
    camera.fov = tween.f0 + (tween.f1 - tween.f0) * e;
    camera.updateProjectionMatrix();
    if (tween.t >= 1) { tween = null; controls.enabled = true; if (isNative) post({ type: 'settled' }); }
  }

  // 手机上列表占满全屏，后面的画面看不见，就不画了
  if (!isNative && state.mode === 'list' && innerWidth <= 860 && !tween) { panels(dt); return requestAnimationFrame(frame); }

  if (isNative && SIDES.some((k) => Math.abs(inset[k] - insetNow[k]) > 0.5)) {
    for (const k of SIDES) insetNow[k] += (inset[k] - insetNow[k]) * Math.min(1, dt * 9);
    applyInset();
  }

  const active = viewOf();
  for (const view of Object.values(VIEWS)) {
    // 旧视图要干脆地收掉，新视图紧跟着升起来
    view.k += ((view === active ? 1 : 0) - view.k) * Math.min(1, dt * (view === active ? 10 : 22));
    view.group.visible = view.k > 0.02;
    const s = Math.max(0.001, view.k);
    if (view.uniform) view.group.scale.setScalar(s); else view.group.scale.set(1, s * (view.ys || 1), 1);
    if (view.group.visible) view.update(dt);
  }
  bloom.strength += ((BLOOM[state.mode] ?? LOOKS[state.look].bloom) - bloom.strength) * Math.min(1, dt * 6);
  bloom.radius += ((BLOOM_R[state.mode] || 0.5) - bloom.radius) * Math.min(1, dt * 6);

  const sel = state.sel;
  selRing.visible = !!sel && active === galaxy && !!sel.g && vis(sel);
  if (selRing.visible) {
    sel.g.group.getWorldPosition(selRing.position);
    selRing.scale.setScalar(1.5 + 0.18 * Math.sin(time * 5));
  }
  dust.rotation.y += dt * 0.01;

  controls.update();
  updateLabels();
  composer.render();
  panels(dt);
  requestAnimationFrame(frame);
}
function panels(dt) {
  hudAcc += dt; tblAcc += dt;
  if (hudAcc > 0.5) { hudAcc = 0; renderHud(); }
  if (tblAcc > 1.5 && state.mode === 'list') { tblAcc = 0; renderPractical(); }
}

for (let i = 0; i < 8; i++) src.step();
resize();
renderHud();
if (keep.band && SHOWN.includes(keep.band)) document.querySelector(`#filters [data-band="${keep.band}"]`).click();
setMode(MODES[keep.mode] ? keep.mode : 'strength', reduceMotion ? 0.01 : 2.2);
if (keep.mode) { try { sessionStorage.setItem('netscan.keep', JSON.stringify({ has6: HAS6, wide5: WIDE5 })); } catch { /* 无所谓 */ } } // 视图只恢复这一次
requestAnimationFrame(frame);
window.__netscan = { state, src, setMode, select, views: VIEWS };

// ---------- 给 macOS App 调用的接口 ----------
if (isNative) {
  window.netscanView.set = (o) => {
    const relayout = o.band !== state.band || o.rows !== state.rows;
    const moved = SIDES.some((k) => o.inset[k] !== inset[k]);
    Object.assign(inset, o.inset);
    Object.assign(state, { band: o.band, rows: o.rows, onlyInt: o.onlyInt, labels: o.labels });
    setLook(o.look);
    const a = src.aps.find((x) => x.id === o.sel) || null;
    if (a !== state.sel) select(a, true);
    const turned = o.air !== state.air;
    if (turned) applyAir(o.air);
    $('#air').style.cssText = `left:${o.inset.l + 12}px;bottom:${o.airBottom}px`;
    if (o.mode && o.mode !== state.mode) setMode(o.mode);
    else if (turned) flyTo(fit(state.mode), 0.8);
    else if (relayout || moved) { layoutBands(); if (moved || BANDED[state.mode]) flyTo(fit(state.mode), 0.5); }
    towers.resort = 0;
    lanes.acc = 1;
    if (paused && !o.paused) { paused = false; clock.getDelta(); resize(); requestAnimationFrame(frame); } else paused = o.paused;
  };
  window.netscanView.resetCamera = () => flyTo(fit(state.mode), 0.5);
  post({ type: 'loaded' });
}
