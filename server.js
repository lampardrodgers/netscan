// NetScan 本地服务：托管前端页面，并把 macOS 扫描代理的结果通过 /api/scan 提供给页面。
// 启动：node server.js      环境变量：PORT（默认 8211，取自 WiFi 标准 802.11）、HOST（默认 0.0.0.0，局域网内的手机/Pad 可访问）
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn, execFile } = require('node:child_process');

const ROOT = __dirname;
const PORT = Number(process.env.PORT) || 8211;
const HOST = process.env.HOST || '0.0.0.0';
const AGENT = path.join(ROOT, 'agent', 'NetScanAgent.app', 'Contents', 'MacOS', 'netscan-agent');
const SCAN_INTERVAL = '8';

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
// 只对外提供前端需要的文件
const ALLOWED = [/^\/index\.html$/, /^\/dashboard\.html$/, /^\/src\/[\w.-]+\.(js|css)$/, /^\/node_modules\/three\/(build|examples\/jsm)\/[\w./-]+\.js$/];

const state = { available: false, error: null, iface: null, networks: [], scanAt: 0, ifaceAt: 0 };
const APP = path.join(ROOT, 'agent', 'NetScanAgent.app');
const OUT = path.join(os.tmpdir(), `netscan-${process.pid}`);
let launchedAt = 0, lastAuth = null, errorAt = 0, agentPid = 0, beatAt = 0;

// 代理必须经由系统（open）启动，定位授权才会算到它头上，CoreWLAN 才肯给出网络名。
// 所以不能把它当子进程读标准输出，而是让它把结果写进临时目录，这里定时读取。
function launchAgent() {
  launchedAt = Date.now();
  spawn('open', ['-n', '-g', APP, '--args', '--scan', SCAN_INTERVAL, '--out', OUT, '--parent', String(process.pid)], { stdio: 'ignore' })
    .on('error', (e) => { state.error = '无法启动扫描代理：' + e.message; });
}

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

function readJson(name) {
  try {
    const file = path.join(OUT, name);
    return { at: fs.statSync(file).mtimeMs, data: JSON.parse(fs.readFileSync(file, 'utf8')) };
  } catch { return null; }
}

function poll() {
  const iface = readJson('iface.json'), scan = readJson('scan.json'), err = readJson('error.json');
  if (iface && iface.at > state.ifaceAt) {
    state.iface = iface.data;
    state.ifaceAt = iface.at;
    // 授权状态刚变成“已授权”时重启代理，确保 CoreWLAN 开始返回网络名
    if (lastAuth && lastAuth !== 'authorized' && iface.data.auth === 'authorized') {
      console.log('[agent] 已获得定位授权，重启代理');
      try { process.kill(iface.data.pid); } catch {}
    }
    lastAuth = iface.data.auth;
  }
  if (scan && scan.at > state.scanAt) {
    state.networks = scan.data.networks; state.scanAt = scan.at; state.error = null;
    markScan(scan.at);
  }
  if (err && err.at > errorAt && err.at > state.scanAt) { errorAt = err.at; state.error = err.data.message; }
  // 没有 WiFi 网卡时代理只写 error.json，所以两个文件都算心跳
  for (const f of [iface, err]) if (f && f.at > beatAt) { beatAt = f.at; agentPid = f.data.pid || agentPid; }
  const now = Date.now();
  if (beatAt < launchedAt) { // 刚拉起来、还没写出第一条：多等一会儿，别重复启动
    if (now - launchedAt > 15000) launchAgent();
  } else if (!alive(agentPid)) launchAgent(); // 代理没了（崩溃、授权后重启）就马上再拉起来
  else if (now - beatAt > 20000) { // 进程还在但卡死了：先结束旧的，下一轮再拉起，保证同时只有一个
    console.log('[agent] 代理无响应，重启');
    beatAt = now;
    try { process.kill(agentPid, 'SIGKILL'); } catch {}
  }
}

function startAgent() {
  if (process.platform !== 'darwin' || !fs.existsSync(AGENT)) {
    state.error = process.platform === 'darwin' ? '扫描代理还没编译，运行 npm run build:agent' : '当前系统暂不支持实时扫描';
    console.log('[agent] ' + state.error);
    return;
  }
  fs.mkdirSync(OUT, { recursive: true });
  state.available = true;
  launchAgent();
  setInterval(poll, 500);
}

// 服务退出后代理发现父进程不在了会自己退出；这里只清理临时目录
const cleanup = () => { try { fs.rmSync(OUT, { recursive: true, force: true }); } catch {} };
process.on('exit', cleanup);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(0));

// ---------- 链路质量（总览页用）：每秒 ping 一次默认网关，记下延迟和丢包 ----------
// 只在有页面来取 /api/link 时才跑，没人看就停。
const SCAN_MS = 3000; // 一次扫描实测约 1.5 秒，留点余量
function markScan(end) {
  for (const s of link.samples) if (s.t > end - SCAN_MS && s.t < end + 300) s.scan = true; // 扫描时网卡离开了当前信道，这时的延迟不算数
}
const link = { gateway: null, gatewayAt: 0, samples: [], wantUntil: 0, busy: false };
setInterval(() => {
  const now = Date.now();
  if (process.platform !== 'darwin' || now > link.wantUntil || link.busy) return;
  if (!link.gateway || now - link.gatewayAt > 30000) { // 换了网络，网关也会变
    link.busy = true;
    // 开着 VPN 时默认路由指向隧道，所以不能只看“默认网关”：在路由表里找走物理网卡（en*）的那条默认路由
    return execFile('/usr/sbin/netstat', ['-rn', '-f', 'inet'], { timeout: 3000 }, (err, out) => {
      link.busy = false;
      link.gatewayAt = Date.now();
      const hops = String(out || '').split('\n').map((l) => l.trim().split(/\s+/))
        .filter((c) => c[0] === 'default' && /^\d+\.\d+\.\d+\.\d+$/.test(c[1]) && /^en\d+$/.test(c[c.length - 1]));
      link.gateway = err || !hops.length ? null : hops[0][1];
    });
  }
  link.busy = true;
  execFile('/sbin/ping', ['-n', '-c', '1', '-W', '1000', link.gateway], { timeout: 2500 }, (err, out) => {
    link.busy = false;
    const m = /time[=<]([\d.]+)\s*ms/.exec(out || '');
    link.samples.push({ t: now, ms: m ? Number(m[1]) : null, scan: now < state.scanAt + 300 }); // null = 这一次没回来
    if (link.samples.length > 120) link.samples.shift();
  });
}, 1000);

const server = http.createServer((req, res) => {
  let url, p;
  try { url = new URL(req.url, 'http://x'); p = decodeURIComponent(url.pathname); } catch { res.writeHead(400); return res.end('Bad request'); } // 畸形地址不能让服务崩掉
  if (url.pathname === '/api/scan') {
    const body = JSON.stringify({ ok: state.available && !!state.iface, error: state.error, now: Date.now(), ifaceAt: state.ifaceAt, scanAt: state.scanAt, iface: state.iface, networks: state.networks });
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return res.end(body);
  }
  if (url.pathname === '/api/link') {
    link.wantUntil = Date.now() + 5000;
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify({ ok: process.platform === 'darwin', gateway: link.gateway, samples: link.samples }));
  }
  if (url.pathname === '/api/authorize' && req.method === 'POST') {
    // 只允许本机触发：打开代理 App，由系统弹出定位授权请求
    const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
    if (!local || !fs.existsSync(AGENT)) { res.writeHead(403); return res.end(); }
    spawn('open', ['-n', APP], { stdio: 'ignore', detached: true }).unref(); // -n：扫描实例已经在跑，另开一个实例走授权流程
    res.writeHead(204);
    return res.end();
  }
  if (p === '/') p = '/index.html';
  if (!ALLOWED.some((re) => re.test(p)) || p.includes('..')) { res.writeHead(404); return res.end('Not found'); }
  const file = path.join(ROOT, p);
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
});

server.listen(PORT, HOST, () => {
  console.log(`NetScan 已启动：http://localhost:${PORT}`);
  startAgent();
});
