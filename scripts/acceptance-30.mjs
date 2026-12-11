import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { WebSocket } from 'ws';

const [count = 5, seconds = 30] = process.argv.slice(2).map(Number);
if (!Number.isInteger(count) || count !== 5 || !Number.isInteger(seconds) || seconds < 10 || seconds > 3600) {
  throw Error('Usage: node scripts/benchmark-rooms.mjs <rooms: 5> <seconds 10–3600>');
}
// Always start an isolated loopback server. This tool does not accept a target URL.
const dir = await mkdtemp(join(tmpdir(), 'soccer-bench-'));
const origin = 'https://soccer-bench.test';
const env = { PATH: process.env.PATH, SIM_HOST: '127.0.0.1', SIM_PORT: '0', SIM_PUBLIC_ORIGIN: origin,
  SIM_ONLINE_ROOMS: '1', SIM_COMPRESS_STATE: process.env.SIM_BENCH_COMPRESSION === '1' ? '1' : '0', SIM_MAX_ROOMS: '10', SIM_MAX_ACTIVE_MATCHES: String(count),
  SIM_MAX_CONNECTIONS: '80', SIM_METRICS_INTERVAL_SECONDS: '5',
  SIM_TOURNAMENT_FILE: join(dir, 'none.json') };
const cpu = process.env.SIM_BENCH_CPU;
if (cpu && !/^\d+$/.test(cpu)) throw Error('SIM_BENCH_CPU is one Linux CPU number.');
const nodeArgs = ['--max-old-space-size=384', 'scripts/server.mjs'];
const child = cpu ? spawn('taskset', ['-c', cpu, process.execPath, ...nodeArgs], { env }) :
  spawn(process.execPath, nodeArgs, { env });
const peers = [];
const metrics = [];
let sending;
let gates = true, detached = 0;
let measureFrom = Infinity;
const now = () => performance.now();
const roles = ['striker', 'support', 'defender'];

try {
  let stdout = '';
  child.stdout.on('data', bytes => {
    stdout += bytes;
    const lines = stdout.split('\n');
    stdout = lines.pop();
    for (const line of lines) if (line.startsWith('{')) {
      const point = JSON.parse(line);
      if (point.event === 'room-capacity') { metrics.push(point); if (metrics.length % 12 === 0) console.log(JSON.stringify(point)); }
    }
  });
  child.stderr.pipe(process.stderr);
  const port = await new Promise((resolve, reject) => {
    child.stdout.on('data', bytes => {
      const found = String(bytes).match(/127\.0\.0\.1:(\d+)/);
      if (found) resolve(found[1]);
    });
    child.on('error', reject);
    child.on('exit', code => reject(Error('server exited ' + code)));
  });
  async function connect() {
    const ws = new WebSocket('ws://127.0.0.1:' + port + '/room', { origin, headers: { Host: 'soccer-bench.test' } });
    const peer = { ws, gaps: [], pings: [], lastState: 0, states: 0, bytes: 0,
      send(message) { ws.send(JSON.stringify(message)); } };
    peers.push(peer);
    ws.on('upgrade', response => { peer.transport = response.socket; });
    ws.on('close', () => { if (gates && peer.joined) detached++; });
    ws.on('error', () => {});
    ws.on('message', raw => {
      const msg = JSON.parse(raw);
      if (msg.type === 'lobby') peer.lobby = msg;
      if (msg.type === 'joined') peer.joined = msg;
      if (msg.type === 'error') peer.error = msg.code ?? msg.message;
      if (msg.type === 'pong' && msg.now >= measureFrom) peer.pings.push(now() - msg.now);
      if (msg.type === 'state') {
        peer.phase = msg.state.phase;
        (peer.phases ??= new Set()).add(peer.phase);
        if (now() < measureFrom) return;
        const time = now();
        if (peer.lastState) peer.gaps.push(time - peer.lastState);
        peer.lastState = time;
        peer.states++;
        peer.bytes += raw.byteLength;
      }
    });
    await once(ws, 'open');
    return peer;
  }
  async function until(predicate, message, timeout = 15000) {
    const end = now() + timeout;
    while (now() < end) {
      if (predicate()) return;
      await wait(25);
    }
    throw Error(message + '; ' + peers.map(p => p.error).filter(Boolean).join(', '));
  }
  async function startRoom() {
    const owner = await connect();
    owner.send({ type: 'create', size: 3, competitive: true });
    await until(() => owner.joined, 'room creation');
    const group = [owner, ...await Promise.all(Array.from({ length: 5 }, connect))];
    for (const [i, peer] of group.entries()) {
      if (i) peer.send({ type: 'join', room: owner.joined.room });
      await until(() => peer.joined, 'guest join');
      peer.send({ type: 'seat', team: Math.floor(i / 3), role: roles[i % 3] });
    }
    await until(() => owner.lobby.members.filter(m => m.team !== null).length === 6, 'six unique seats');
    owner.send({ type: 'fill-ai', enabled: false });
    group.forEach(p => p.send({ type: 'ready' }));
    await until(() => owner.lobby.members.every(m => m.ready), 'ready');
    owner.send({ type: 'start', setSeconds: 300 });
    await until(() => group.every(p => p.phase), 'start');
  }
  await Promise.all(Array.from({ length: count }, startRoom));
  const playable = peers.slice();
  const overflow = await connect();
  overflow.send({ type: 'create', competitive: true });
  await until(() => overflow.joined, 'sixth room may wait');
  overflow.send({ type: 'ready' });
  await until(() => overflow.lobby.members.every(m => m.ready), 'overflow host ready');
  overflow.send({ type: 'start' });
  await until(() => overflow.error === 'match-capacity', 'sixth match rejection');
  await wait(5000);
  await Promise.all(playable.map(peer => peer.send({ type: 'action', action: 'arm' })));
  for (const peer of playable) peer.startRead = peer.transport.bytesRead;
  measureFrom = now();
  console.log(JSON.stringify({ status: "measuring", startedAt: new Date().toISOString(), seconds, simulatedPlayers: playable.length }));
  const metricStart = metrics.length;
  let beat = 0;
  sending = setInterval(() => {
    beat++;
    for (const [index, peer] of playable.entries()) {
      if (peer.ws.readyState !== WebSocket.OPEN) continue;
      peer.send({ type: 'input', input: { yaw: .15 * Math.sin(beat / 21 + index),
        pitch: .10 * Math.sin(beat / 29 + index), roll: .10 * Math.cos(beat / 32 + index), throttle: .12 * Math.sin(beat / 48 + index) } });
      if (beat % 30 === 0) peer.send({ type: 'ping', now: now() });
    }
  }, 34);
  await wait(seconds * 1000);
  clearInterval(sending);
  function percentile(values, percentile) {
    const sorted = values.toSorted((a, b) => a - b);
    return sorted.length ? +sorted[Math.floor((sorted.length - 1) * percentile)].toFixed(1) : null;
  }
  const samples = playable.flatMap(peer => peer.gaps);
  const measured = metrics.slice(metricStart);
  const steady = measured.filter(p => p.activeMatches === count);
  assert(measured.length >= Math.floor(seconds / 5) - 1);
  assert.equal(steady.length, measured.length, 'every sampled interval holds all five matches');
  const peakGapMs = Math.max(...playable.map(p => p.gaps.reduce((worst, gap) => Math.max(worst, gap), 0)));
  const steadyCpu = steady.map(p => p.oneCpuPercent);
  const minRate = +(Math.min(...playable.map(p => p.states)) / seconds).toFixed(1);
  const skipped = steady.reduce((n,p) => n + p.slowFramesSkipped, 0);
  assert(steady.length && samples.length > 0);
  assert(playable.every(peer => !peer.error && peer.states > seconds * 10));
  assert.equal(detached, 0);
  console.log(JSON.stringify({ concurrent3v3Rooms: count, simulatedPlayers: playable.length, seconds,
    pinnedCpu: cpu ?? null, compression: env.SIM_COMPRESS_STATE === '1',
    websocketWireMbps: +(playable.reduce((n,p) => n + p.transport.bytesRead - p.startRead, 0) * 8 / seconds / 1e6).toFixed(2),
    disconnects: detached, rejectedSixthMatch: true, activeMatchSamples: measured.length, peakGapMs: +peakGapMs.toFixed(1),
    phases: [...new Set(playable.flatMap(p => [...p.phases]))], completedAt: new Date().toISOString(),
    stateGapP95Ms: percentile(samples, .95), worstPlayerStateGapP95Ms: Math.max(...playable.map(p => percentile(p.gaps, .95))),
    stateGapP99Ms: percentile(samples, .99), localPingP95Ms: percentile(playable.flatMap(p => p.pings), .95),
    minimumStateRate: minRate, maxEventLoopP95Ms: Math.max(...steady.map(p => p.eventLoopP95Ms)),
    steadyCpuMedianPercent: percentile(steadyCpu, .5), peakCpuPercent: Math.max(...steadyCpu),
    peakRssMiB: Math.max(...steady.map(p => p.rssMiB)), skippedStateFrames: skipped,
    statePayloadMbps: +(playable.reduce((n,p) => n + p.bytes, 0) * 8 / seconds / 1e6).toFixed(2) }));
  assert.ok(minRate >= 19, 'each active player gets 19 or more updates per second on average');
  assert.equal(skipped, 0, 'no state snapshots discarded for outbound backlog');
} finally {
  gates = false;
  clearInterval(sending);
  for (const peer of peers) peer.ws.terminate();
  if (child.exitCode === null && child.signalCode === null) {
    child.kill(); await once(child, 'exit');
  }
  await rm(dir, { recursive: true, force: true });
}
