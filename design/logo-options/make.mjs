// 生成 logo 候选方案：node design/logo-options/make.mjs（需要 rsvg-convert）
import { writeFileSync, readFileSync, mkdtempSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const run = promisify(execFile), out = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'logo-'));
const f = n => +n.toFixed(2), rad = d => d * Math.PI / 180;

// 连续圆角外形
const squircle = (() => {
  const R = 185, K = [[1.52866483, 0], [1.08849296, 0], [.86840694, 0], [.63149379, .07491139], [.37282383, .16905956], [.16905956, .37282383], [.07491139, .63149379], [0, .86840694], [0, 1.08849296], [0, 1.52866483]];
  // 四个角：依次为右上、右下、左下、左上，[x, y] 是离角点的距离
  const at = [(x, y) => [924 - x * R, 100 + y * R], (x, y) => [924 - y * R, 924 - x * R], (x, y) => [100 + x * R, 924 - y * R], (x, y) => [100 + y * R, 100 + x * R]];
  return 'M' + at.map(g => { const q = K.map(([x, y]) => g(x, y).map(f).join(' ')); return `${q[0]}C${q.slice(1, 4).join(' ')}C${q.slice(4, 7).join(' ')}C${q.slice(7).join(' ')}`; }).join('L') + 'Z';
})();
const lin = (id, stops, x1 = 0, y1 = 0, x2 = 0, y2 = 1, u = '') => `<linearGradient id="${id}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"${u && ' gradientUnits="userSpaceOnUse"'}>${stops.map(([o, c, a = 1]) => `<stop offset="${o}" stop-color="${c}" stop-opacity="${a}"/>`).join('')}</linearGradient>`;
const radg = (id, stops, cx = .5, cy = .5, r = .5, u = '') => `<radialGradient id="${id}" cx="${cx}" cy="${cy}" r="${r}"${u && ' gradientUnits="userSpaceOnUse"'}>${stops.map(([o, c, a = 1]) => `<stop offset="${o}" stop-color="${c}" stop-opacity="${a}"/>`).join('')}</radialGradient>`;
const blur = (id, s) => `<filter id="${id}" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="${s}"/></filter>`;
const pt = (cx, cy, r, a) => `${f(cx + r * Math.cos(rad(a)))} ${f(cy - r * Math.sin(rad(a)))}`;
const arc = (cx, cy, r, a, b) => `M${pt(cx, cy, r, b)}A${r} ${r} 0 0 1 ${pt(cx, cy, r, a)}`;
const icon = (defs, body, light) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><defs><clipPath id="clip"><path d="${squircle}"/></clipPath>${lin('rim', light ? [[0, '#fff', 1], [1, '#8e99b8', .5]] : [[0, '#fff', .5], [.4, '#fff', .1], [1, '#fff', .16]])}${defs}</defs><g clip-path="url(#clip)">${body}<path d="${squircle}" fill="none" stroke="url(#rim)" stroke-width="7"/></g></svg>`;
const bg = id => `<rect x="100" y="100" width="824" height="824" fill="url(#${id})"/>`;
const DARK = [[0, '#343846'], [1, '#0d0e14']];

const O = [];
// 1 星轨
{
  const ring = (rx, ry, w, id) => { const a = s => `<path d="M${512 - rx} 512A${rx} ${ry} 0 0 ${s} ${512 + rx} 512" fill="none" stroke="url(#${id})" stroke-width="${w}"/>`; return { back: `<g opacity=".5">${a(1)}</g>`, front: a(0) }; };
  const A = ring(330, 138, 20, 'o1'), B = ring(212, 86, 18, 'o2');
  const ball = (x, y, r, g, c) => `<circle cx="${x}" cy="${y}" r="${r * 1.5}" fill="${c}" opacity=".4" filter="url(#b1)"/><circle cx="${x}" cy="${y}" r="${r}" fill="url(#${g})"/>`;
  O.push(['星轨', '对应 App 里的星图', icon(
    lin('bg', DARK) + radg('gl', [[0, '#2f8bff', .65], [1, '#2f8bff', 0]]) + blur('b1', 16) +
    lin('o1', [[0, '#bf5af2'], [.5, '#409cff'], [1, '#64e0ff']], 182, 0, 842, 0, 1) + lin('o2', [[0, '#64e0ff'], [1, '#5e8bff']], 300, 0, 724, 0, 1) +
    radg('core', [[0, '#ffffff'], [.4, '#9fe6ff'], [1, '#1c86ff']], .36, .3, .8) + radg('p', [[0, '#f3d3ff'], [1, '#b04cf0']], .35, .3, .8) + radg('g', [[0, '#d2ffdc'], [1, '#2cc653']], .35, .3, .8) + radg('y', [[0, '#fff1cf'], [1, '#ffab2e']], .35, .3, .8),
    bg('bg') + `<circle cx="512" cy="512" r="400" fill="url(#gl)"/><g transform="translate(512 512) scale(1.07) rotate(-24) translate(-512 -512)">${A.back}${B.back}${ball(700, 400, 30, 'y', '#ffab2e')}<circle cx="512" cy="512" r="112" fill="url(#core)"/>${B.front}${A.front}${ball(265, 604, 54, 'p', '#b04cf0')}${ball(752, 607, 44, 'g', '#2cc653')}</g>`)]);
}
// 2 光柱（等距三维柱）
{
  const W = 92, H = 53;
  const col = (cx, base, h, i) => { const t = base - h; return `<path d="M${cx - W} ${t}L${cx} ${t + H}V${base + H}L${cx - W} ${base}Z" fill="url(#l${i})"/><path d="M${cx + W} ${t}L${cx} ${t + H}V${base + H}L${cx + W} ${base}Z" fill="url(#r${i})"/><path d="M${cx} ${t - H}L${cx + W} ${t}L${cx} ${t + H}L${cx - W} ${t}Z" fill="url(#t${i})"/><path d="M${cx - W} ${t}L${cx} ${t + H}L${cx + W} ${t}M${cx} ${t + H}V${base + H}" fill="none" stroke="#fff" stroke-opacity=".5" stroke-width="4" stroke-linejoin="round"/>`; };
  const C = [['#e9b8ff', '#bf5af2', '#6a22a8'], ['#a8f7bd', '#30d158', '#0e7a37'], ['#c4f3ff', '#3fb4ff', '#0a55d6']];
  const d = C.map(([a, b, c], i) => lin('t' + i, [[0, a], [1, b]]) + lin('l' + i, [[0, b], [1, c]]) + lin('r' + i, [[0, c], [1, '#10131f']])).join('');
  const floor = [0, 1, 2, 3].map(i => `<path d="M${512 - 330 + i * 110} ${640 - i * 63.5}l330 190.5M${512 + 330 - i * 110} ${640 - i * 63.5}l-330 190.5" stroke="#8fb4ff" stroke-opacity=".2" stroke-width="4"/>`).join('');
  O.push(['光柱', '三维信号强度柱', icon(lin('bg', [[0, '#2c3350'], [1, '#0b0d16']]) + radg('gl', [[0, '#409cff', .55], [1, '#409cff', 0]]) + d,
    bg('bg') + floor + `<ellipse cx="512" cy="660" rx="400" ry="230" fill="url(#gl)"/>` + col(512, 560, 285, 2) + col(330, 665, 190, 0) + col(694, 665, 110, 1))]);
}
// 3 频谱峰
{
  const dome = (cx, w, h, i) => { const b = 712, p = `M${cx - w} ${b}C${cx - w * .55} ${b} ${cx - w * .5} ${b - h} ${cx} ${b - h}S${cx + w * .55} ${b} ${cx + w} ${b}`; return `<path d="${p}Z" fill="url(#f${i})" style="mix-blend-mode:screen"/><path d="${p}" fill="none" stroke="${['#d58bff', '#6fd6ff', '#5cf08a'][i]}" stroke-width="20" stroke-linecap="round"/>`; };
  O.push(['频谱峰', '信道重叠的波形', icon(lin('bg', DARK) + ['#bf5af2', '#2f9bff', '#30d158'].map((c, i) => lin('f' + i, [[0, c, .9], [1, c, .12]])).join(''),
    bg('bg') + [330, 457, 584].map(y => `<path d="M190 ${y}H834" stroke="#fff" stroke-opacity=".09" stroke-width="5"/>`).join('') + dome(356, 180, 250, 0) + dome(690, 168, 190, 2) + dome(520, 220, 400, 1) + `<path d="M176 712H858" stroke="#fff" stroke-width="20" stroke-linecap="round"/>`)]);
}
// 4 雷达
{
  let sweep = ''; const N = 110; for (let i = 0; i < N; i++) sweep += `<path d="M512 512L${pt(512, 512, 320, 52 + i + 1)}A320 320 0 0 1 ${pt(512, 512, 320, 52 + i)}Z" fill="#62f5e0" fill-opacity="${f(.8 * (1 - i / N) ** 1.8)}"/>`;
  const blip = (x, y, r, c) => `<circle cx="${x}" cy="${y}" r="${r * 1.9}" fill="${c}" opacity=".3"/><circle cx="${x}" cy="${y}" r="${r}" fill="${c}"/>`;
  O.push(['雷达', '突出“扫描”这件事', icon(lin('bg', [[0, '#13798a'], [1, '#06202f']]) + radg('d', [[0, '#0d5563'], [1, '#052330']]) + blur('sw', 3),
    bg('bg') + `<circle cx="512" cy="512" r="320" fill="url(#d)"/><g shape-rendering="crispEdges" filter="url(#sw)">${sweep}</g>` + [320, 214, 108].map((r, i) => `<circle cx="512" cy="512" r="${r}" fill="none" stroke="#9ffcf0" stroke-opacity="${[.95, .5, .5][i]}" stroke-width="${i ? 9 : 16}"/>`).join('') + `<path d="M512 512L${pt(512, 512, 320, 52)}" stroke="#eafffb" stroke-width="18" stroke-linecap="round"/><circle cx="512" cy="512" r="32" fill="#fff"/>` + blip(400, 366, 30, '#ffc04d') + blip(650, 610, 34, '#ff6f67') + blip(392, 640, 24, '#fff'))]);
}
// 5 层叠扇（剪纸层次）
{
  const sec = (r, g) => { const cy = 742, c = 34, k = 45; return `<path d="M512 ${cy}L${pt(512, cy, r, 180 - k)}A${r} ${r} 0 0 1 ${pt(512, cy, r, k)}Z" fill="#05061a" stroke="#05061a" stroke-width="${c * 2}" stroke-linejoin="round" opacity=".42" filter="url(#sh)" transform="translate(0 14)"/><path d="M512 ${cy}L${pt(512, cy, r, 180 - k)}A${r} ${r} 0 0 1 ${pt(512, cy, r, k)}Z" fill="url(#${g})" stroke="url(#${g})" stroke-width="${c * 2}" stroke-linejoin="round"/>`; };
  const g = (id, a, b, r) => lin(id, [[0, a], [1, b]], 300, 742 - r, 640, 742, 1);
  O.push(['层叠扇', '三个频段叠成 WiFi', icon(lin('bg', [[0, '#3a2a86'], [1, '#150f3d']]) + blur('sh', 18) + g('s0', '#ff7ac6', '#a63df0', 490) + g('s1', '#8f8bff', '#3d5bff', 365) + g('s2', '#5fe3ff', '#1497ff', 240) + g('s3', '#ffffff', '#cdf6ff', 110),
    bg('bg') + '<g transform="translate(512 512) scale(.86) translate(-512 -516)">' + sec(466, 's0') + sec(340, 's1') + sec(214, 's2') + sec(84, 's3') + '</g>')]);
}
// 6 N 字折带（浅色）
{
  const s = (d, g, x = '') => `<path d="${d}" fill="none" stroke="${g}" stroke-width="124" stroke-linecap="round" stroke-linejoin="round" ${x}/>`;
  O.push(['N 折带', '字母标，浅色底', icon(lin('bg', [[0, '#ffffff'], [1, '#dfe7f7']]) + blur('b', 20) + lin('n1', [[0, '#7a3cf0'], [1, '#d774ff']], 0, 300, 0, 724, 1) + lin('n2', [[0, '#2a6bff'], [.5, '#2f9dff'], [1, '#35d6ff']], 350, 310, 674, 714, 1) + lin('n3', [[0, '#49e58a'], [1, '#0fae8c']], 0, 300, 0, 724, 1),
    bg('bg') + s('M350 310V714M350 310L674 714M674 714V310', '#3b4f9a', 'opacity=".3" filter="url(#b)" transform="translate(0 26)"') + s('M350 310V714', 'url(#n1)') + s('M674 310V714', 'url(#n3)') + s('M350 310L674 714', 'url(#n2)', 'opacity=".93"') + `<circle cx="350" cy="310" r="24" fill="#fff"/><circle cx="674" cy="714" r="24" fill="#fff"/>`, 1)]);
}
// 7 极光玻璃
{
  const blob = (x, y, r, c, o = 1) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}" opacity="${o}" filter="url(#bb)"/>`;
  const scene = bg('bg') + blob(230, 250, 230, '#ff5fa8') + blob(800, 230, 250, '#7b4dff') + blob(250, 800, 250, '#1f8bff') + blob(800, 790, 250, '#20e0c0') + blob(520, 500, 130, '#ffb067', .75);
  const w = (r, o) => `<path d="${arc(512, 640, r, 45, 135)}" fill="none" stroke="#fff" stroke-opacity="${o}" stroke-width="56" stroke-linecap="round"/>`;
  O.push(['极光玻璃', '保留 WiFi 符号，加玻璃质感', icon(lin('bg', [[0, '#8b4dff'], [1, '#1f9bff']]) + blur('bb', 80) + blur('sh', 26) + lin('gg', [[0, '#fff', .5], [1, '#fff', .12]], 0, 0, 1, 1) + lin('ge', [[0, '#fff', 1], [.5, '#fff', .2], [1, '#fff', .7]], 0, 0, 1, 1),
    scene + `<circle cx="512" cy="536" r="296" fill="#1a1060" opacity=".38" filter="url(#sh)"/><circle cx="512" cy="512" r="292" fill="url(#gg)" stroke="url(#ge)" stroke-width="9"/>` + w(262, 1) + w(150, 1) + `<circle cx="512" cy="636" r="44" fill="#fff"/>`)]);
}
// 8 透镜
{
  const dome = (cx, w, h, c) => `<path d="M${cx - w} 600C${cx - w * .5} 600 ${cx - w * .5} ${600 - h} ${cx} ${600 - h}S${cx + w * .5} 600 ${cx + w} 600Z" fill="${c}" fill-opacity=".85" style="mix-blend-mode:screen"/>`;
  O.push(['透镜', '放大镜里看频谱', icon(lin('bg', [[0, '#ffc65c'], [.5, '#ff7a4f'], [1, '#e8357c']]) + blur('b', 22) + lin('in', [[0, '#2b2f55'], [1, '#0e1026']]) + lin('h', [[0, '#ffffff'], [1, '#ffdfe0']]) + `<clipPath id="lens"><circle cx="466" cy="466" r="218"/></clipPath>`,
    bg('bg') + `<g opacity=".35" filter="url(#b)" transform="translate(0 26)"><circle cx="466" cy="466" r="246" fill="#7a0f3c"/><path d="M652 652L772 772" stroke="#7a0f3c" stroke-width="104" stroke-linecap="round"/></g><path d="M640 640L772 772" stroke="url(#h)" stroke-width="100" stroke-linecap="round"/><circle cx="466" cy="466" r="246" fill="#fff"/><circle cx="466" cy="466" r="204" fill="url(#in)"/><g clip-path="url(#lens)">${dome(376, 130, 170, '#c45cff')}${dome(566, 120, 130, '#34dc6a')}${dome(474, 130, 270, '#2fa8ff')}</g><path d="M300 600H632" stroke="#fff" stroke-width="12" stroke-linecap="round"/><path d="${arc(466, 466, 172, 112, 158)}" fill="none" stroke="#fff" stroke-opacity=".5" stroke-width="16" stroke-linecap="round"/>`)]);
}

// ---- 7+3 融合：极光玻璃 × 频谱峰 ----
const M = [];
{
  const blob = (x, y, r, c, o = 1) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}" opacity="${o}" filter="url(#bb)"/>`;
  const aurora = bg('bg') + blob(210, 230, 270, '#ff4fa3') + blob(800, 230, 250, '#7b4dff') + blob(250, 800, 250, '#1f8bff') + blob(800, 790, 250, '#20e0c0') + blob(500, 470, 150, '#c04dff', .8);
  const base = lin('bg', [[0, '#8b4dff'], [1, '#1f9bff']]) + blur('bb', 100) + blur('sh', 24) + blur('fr', 20) + lin('gg', [[0, '#fff', .82], [.55, '#fff', .36], [1, '#fff', .14]]) + lin('ge', [[0, '#fff', 1], [.6, '#fff', .55], [1, '#fff', .25]]);
  const bell = (cx, w, h, b) => `M${cx - w} ${b}C${f(cx - w * .52)} ${b} ${f(cx - w * .5)} ${b - h} ${cx} ${b - h}S${f(cx + w * .52)} ${b} ${cx + w} ${b}`;
  // 毛玻璃：把后面的画面真的模糊一遍再透出来
  const glass = (list, scene, sw = 10) => { let defs = '', cur = scene; list.forEach(([cx, w, h, b], i) => { const d = bell(cx, w, h, b) + 'Z'; defs += `<clipPath id="g${i}"><path d="${d}"/></clipPath>`; cur = `${cur}<path d="${d}" fill="#23107a" opacity=".36" filter="url(#sh)" transform="translate(0 12)"/><g clip-path="url(#g${i})"><g filter="url(#fr)">${cur}</g><path d="${d}" fill="url(#gg)"/></g><path d="${d}" fill="none" stroke="url(#ge)" stroke-width="${sw}" stroke-linejoin="round"/>`; }); return [defs, cur]; };

  const inDisc = [[384, 140, 190, 650], [644, 134, 144, 650], [512, 166, 336, 650]];
  M.push(['圆片波形', '7 的玻璃圆片，符号换成波形', icon(base + lin('gd', [[0, '#fff', .42], [1, '#fff', .08]], 0, 0, 1, 1) + lin('w0', [[0, '#fff', .75], [1, '#fff', .3]]) + lin('w1', [[0, '#fff', 1], [1, '#fff', .82]]),
    aurora + `<circle cx="512" cy="536" r="306" fill="#1a1060" opacity=".38" filter="url(#sh)"/><circle cx="512" cy="512" r="302" fill="url(#gd)" stroke="url(#ge)" stroke-width="9"/>` + inDisc.map((a, i) => `<path d="${bell(...a)}Z" fill="url(#${i < 2 ? 'w0' : 'w1'})"/>`).join(''))]);

  const [d2, b2] = glass([[350, 176, 250, 720], [694, 166, 186, 720], [520, 214, 420, 720]], aurora);
  M.push(['玻璃波峰', '波形本身就是三片玻璃', icon(base + d2, b2 + `<path d="M176 722H860" stroke="#fff" stroke-width="18" stroke-linecap="round"/>`)]);

  const [d3, b3] = glass([[300, 290, 440, 950], [770, 270, 330, 950], [530, 310, 660, 950]], aurora, 11);
  M.push(['玻璃山', '波形放大，从底部升起', icon(base + d3, b3)]);

  const P = [[350, 176, 250, 720], [694, 166, 186, 720], [520, 214, 420, 720]], col = [['#ff6fb5', '#8a3df5'], ['#4dffc3', '#0e9fd8'], ['#a6ecff', '#4a6bff']];
  M.push(['暗底极光', '3 的深色底，极光色放进波形', icon(lin('bg', DARK) + blur('gl', 46) + blur('fr', 16) + lin('hi', [[0, '#fff', .95], [.5, '#fff', .35], [1, '#fff', .1]]) + col.map(([a, b], i) => lin('c' + i, [[0, a], [1, b]]) + `<clipPath id="k${i}"><path d="${bell(...P[i])}Z"/></clipPath>`).join(''),
    bg('bg') + P.map((a, i) => `<path d="${bell(...a)}Z" fill="${col[i][0]}" opacity=".42" filter="url(#gl)"/>`).join('') + P.map((a, i) => `<path d="${bell(...a)}Z" fill="url(#c${i})" fill-opacity="${i < 2 ? 1 : .8}"/>` + (i === 2 ? `<g clip-path="url(#k2)" opacity=".9"><g filter="url(#fr)"><path d="${bell(...P[0])}Z" fill="#ff7fd0"/><path d="${bell(...P[1])}Z" fill="#4dffc3"/></g></g>` : '') + `<path d="${bell(...a)}" fill="none" stroke="url(#hi)" stroke-width="10"/>`).join('') + `<path d="M176 722H860" stroke="#fff" stroke-width="18" stroke-linecap="round"/>`)]);
}

// ---- 7 的前景和底色不变，波峰放到玻璃后面 ----
const B = [];
{
  const blob = (x, y, r, c, o = 1) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}" opacity="${o}" filter="url(#bb)"/>`;
  const aurora = bg('bg') + blob(230, 250, 230, '#ff5fa8') + blob(800, 230, 250, '#7b4dff') + blob(250, 800, 250, '#1f8bff') + blob(800, 790, 250, '#20e0c0') + blob(520, 500, 130, '#ffb067', .75);
  const base = lin('bg', [[0, '#8b4dff'], [1, '#1f9bff']]) + blur('bb', 80) + blur('sh', 26) + blur('fr', 24) + lin('gg', [[0, '#fff', .34], [1, '#fff', .06]], 0, 0, 1, 1) + lin('ge', [[0, '#fff', 1], [.5, '#fff', .2], [1, '#fff', .7]], 0, 0, 1, 1) + `<clipPath id="disc"><circle cx="512" cy="512" r="292"/></clipPath>`;
  const bell = (cx, w, h, b = 960) => `M${cx - w} ${b}C${f(cx - w * .52)} ${b} ${f(cx - w * .5)} ${b - h} ${cx} ${b - h}S${f(cx + w * .52)} ${b} ${cx + w} ${b}`;
  const w = r => `<path d="${arc(512, 640, r, 45, 135)}" fill="none" stroke="#fff" stroke-width="56" stroke-linecap="round"/>`;
  const front = (scene, k = .9) => `${scene}<g transform="translate(512 512) scale(${k}) translate(-512 -512)"><circle cx="512" cy="538" r="296" fill="#1a1060" opacity=".42" filter="url(#sh)"/><g clip-path="url(#disc)"><g filter="url(#fr)"><g transform="translate(512 512) scale(${f(1 / k)}) translate(-512 -512)">${scene}</g></g><circle cx="512" cy="512" r="292" fill="#3a1fc0" opacity=".26"/></g><circle cx="512" cy="512" r="292" fill="url(#gg)" stroke="url(#ge)" stroke-width="9"/>${w(262)}${w(150)}<circle cx="512" cy="636" r="44" fill="#fff"/></g>`;
  const P = [[706, 330, 775], [262, 310, 640], [930, 220, 400]]; // 一高一中一低，峰顶都露在圆片外

  B.push(['柔光波峰', '半透明白色波峰，最克制', icon(base + lin('p', [[0, '#fff', .62], [1, '#fff', .04]]), front(aurora + P.map(a => `<path d="${bell(...a)}Z" fill="url(#p)"/>`).join('')))]);
  B.push(['描边波峰', '亮线勾出波形，频谱感最强', icon(base + lin('p', [[0, '#fff', .3], [1, '#fff', 0]]) + lin('e', [[0, '#fff', 1], [.75, '#fff', .45], [1, '#fff', .2]]), front(aurora + P.map(a => `<path d="${bell(...a)}Z" fill="url(#p)"/><path d="${bell(...a)}" fill="none" stroke="url(#e)" stroke-width="13"/>`).join('')))]);
  const C = [['#b9a6ff', '#4a6bff'], ['#ffa8d2', '#ff4a9c'], ['#8dffe6', '#12cfb1']];
  B.push(['彩色波峰', '底色里的粉、蓝、青变成三座峰', icon(base + lin('dk', [[0, '#4a22c4', .22], [1, '#2438c8', .3]]) + C.map(([a, b], i) => lin('c' + i, [[0, a], [1, b]])).join('') + lin('e', [[0, '#fff', .95], [.6, '#fff', .15], [1, '#fff', 0]]), front(aurora + bg('dk') + [0, 1, 2].map(i => `<path d="${bell(...P[i])}Z" fill="url(#c${i})" fill-opacity=".86"/><path d="${bell(...P[i])}" fill="none" stroke="url(#e)" stroke-width="8"/>`).join('')))]);
  const eq = [[700, 210, 790], [330, 210, 700], [512, 200, 420], [170, 170, 470], [870, 180, 560]];
  B.push(['密集波峰', '五座峰连成一排，像拥挤的信道', icon(base + lin('p', [[0, '#fff', .5], [1, '#fff', .06]]) + lin('e', [[0, '#fff', .9], [.6, '#fff', .25], [1, '#fff', .05]]), front(aurora + eq.map(a => `<path d="${bell(...a)}Z" fill="url(#p)"/><path d="${bell(...a)}" fill="none" stroke="url(#e)" stroke-width="8"/>`).join('')))]);
}

const px = [512, 128, 64, 32];
async function sheet(list, file, prefix = '', L = 'ABCD') {
  const png = {};
  await Promise.all(list.map(async ([name, , svg], i) => {
    const id = prefix ? prefix + L[i] : `${i + 1}`, src = join(out, `${id}-${name}.svg`); writeFileSync(src, svg);
    for (const p of px) { const t = join(tmp, `${id}-${p}.png`); await run('rsvg-convert', ['-w', p, '-h', p, src, '-o', t]); png[`${i}-${p}`] = readFileSync(t).toString('base64'); }
  }));
  // 对比图：大图 + 64 / 32 / 16 点小尺寸（2x）
  const CW = 480, CH = 640, rows = Math.ceil(list.length / 4), img = (k, x, y, s) => `<image x="${x}" y="${y}" width="${s}" height="${s}" href="data:image/png;base64,${png[k]}"/>`;
  let s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${CW * 4 + 80} ${CH * rows + 60}" font-family="PingFang SC" text-anchor="middle"><rect width="100%" height="100%" fill="#1c1c1f"/>`;
  list.forEach(([name, sub], i) => { const x = 40 + i % 4 * CW, y = 20 + (i / 4 | 0) * CH, c = x + CW / 2;
    s += img(`${i}-512`, c - 215, y, 430) + `<text x="${c}" y="${y + 448}" font-size="32" font-weight="600" fill="#fff">${prefix ? L[i] : i + 1}  ${name}</text><text x="${c}" y="${y + 486}" font-size="21" fill="#b4b4bd">${sub}</text>` + img(`${i}-128`, c - 124, y + 500, 128) + img(`${i}-64`, c + 18, y + 532, 64) + img(`${i}-32`, c + 94, y + 548, 32); });
  writeFileSync(join(tmp, file + '.svg'), s + '</svg>');
  await run('rsvg-convert', ['--unlimited', join(tmp, file + '.svg'), '-o', join(out, file + '.png')]);
}
await sheet(O, '对比图');
await sheet(M, '对比图-7+3', '7+3-');
await sheet(B, '对比图-背景波峰', '背景波峰-', 'EFGH');
