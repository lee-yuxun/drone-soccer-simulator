import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { get } from 'node:http';
import test from 'node:test';
import { WebSocket } from 'ws';

test('an HTTPS proxy can host an anonymous one-click room and a guest can join', { timeout: 12000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'soccer-rooms-'));
  const origin = 'https://soccer.example.test';
  const env = { PATH: process.env.PATH, SIM_PORT: '0', SIM_PUBLIC_ORIGIN: origin,
    SIM_ALLOWED_ORIGINS: 'https://pages.example.test', SIM_ONLINE_ROOMS: '1',
    SIM_MAX_ACTIVE_MATCHES: '1', SIM_MAX_ROOMS: '2', SIM_MAX_ROOM_MEMBERS: '6', SIM_MAX_CONNECTIONS: '8',
    SIM_TOURNAMENT_FILE: join(directory, 'events.json') };
  const server = spawn(process.execPath, ['scripts/server.mjs'], { env });
  const clients = [];
  t.after(async () => {
    for (const peer of clients) peer.terminate();
    if (server.exitCode === null && server.signalCode === null) {
      server.kill(); await once(server, 'exit');
    }
    await rm(directory, { recursive: true, force: true });
  });
  const port = await new Promise((resolve, reject) => {
    server.stdout.on('data', chunk => {
      const result = String(chunk).match(/127\.0\.0\.1:(\d+)/);
      if (result) resolve(result[1]);
    });
    server.on('error', reject);
    server.on('exit', code => reject(Error('Server exited: ' + code)));
  });
  const local = '127.0.0.1:' + port;
  const headers = { Host: 'soccer.example.test' };
  const http = path => new Promise((resolve, reject) => {
    get('http://' + local + path, { headers }, res => {
      let content = '';
      res.setEncoding('utf8').on('data', chunk => { content += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, content }));
      res.on('error', reject);
    }).on('error', reject);
  });
  assert.match((await http('/')).content, /body data-online-rooms/);
  assert.equal((await http('/product.html')).status, 200);
  assert.equal((await http('/lan-rooms')).status, 404);

  const open = async pageOrigin => {
    const socket = new WebSocket('ws://' + local + '/room', { origin: pageOrigin, headers });
    clients.push(socket);
    await once(socket, 'open');
    return socket;
  };
  const request = (socket, message, expected) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => { socket.off('message', onMessage); reject(Error('Missing ' + expected)); }, 1500);
    function onMessage(data) {
      const packet = JSON.parse(data);
      if (packet.type !== expected) return;
      socket.off('message', onMessage);
      clearTimeout(timer);
      resolve(packet);
    }
    socket.on('message', onMessage);
    socket.send(JSON.stringify(message));
  });
  const host = await open(origin);
  const created = await request(host, { type: 'create', size: 3, competitive: true }, 'joined');
  assert.match(created.room, /^[0-9A-F]{16}$/);
  assert.deepEqual(created.lanUrls, []);
  const guest = await open('https://pages.example.test');
  // Old invites must be distinguishable from an expired seat or a network outage.
  const missing = await request(guest, { type: 'join', room: '0000000000000000' }, 'error');
  assert.equal(missing.code, 'room-missing');
  const joined = await request(guest, { type: 'join', room: created.room }, 'joined');
  assert.equal(joined.room, created.room);
  assert.notEqual(joined.id, created.id);
  const other = await open(origin);
  assert.match((await request(other, { type: 'create', tournament: {} }, 'error')).message, /一般對戰/);
  await request(other, { type: 'create', size: 3, competitive: true }, 'lobby');
  await request(host, { type: 'ready' }, 'lobby');
  assert.equal((await request(host, { type: 'start' }, 'lobby')).running, true);
  await request(other, { type: 'ready' }, 'lobby');
  assert.equal((await request(other, { type: 'start' }, 'error')).code, 'match-capacity');
  const extra = await open(origin);
  assert.equal((await request(extra, { type: 'create', competitive: true }, 'error')).code, 'room-capacity');
  const spectators = await Promise.all(Array.from({ length: 4 }, () => open(origin)));
  for (const peer of spectators) await request(peer, { type: 'join', room: created.room }, 'joined');
  const refused = new WebSocket('ws://' + local + '/room', { origin, headers });
  clients.push(refused);
  const status = await new Promise((resolve, reject) => {
    refused.once('error', reject);
    refused.once('unexpected-response', (request, response) => {
      response.resume(); resolve(response.statusCode);
    });
    refused.once('open', () => reject(Error('Unexpected connection over cap')));
  });
  refused.on('error', () => {});
  assert.equal(status, 503);
});
