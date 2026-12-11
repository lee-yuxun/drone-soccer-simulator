import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { WebSocket } from 'ws';

const work = await mkdtemp(join(tmpdir(), 'drone-soccer-tournament-check-'));
const file = join(work, 'results.json');
const clock = join(work, 'clock.mjs');
await writeFile(clock, `const now = performance.now.bind(performance);
Object.defineProperty(performance, 'now', { value: () => now() * 12 });
`);

let server;
let url;
const connections = new Set();

async function start() {
  server = spawn(process.execPath, ['--import', clock, 'scripts/server.mjs'], {
    env: { ...process.env, SIM_PORT: '0', SIM_HOST: '127.0.0.1', SIM_TOURNAMENT_FILE: file },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const [line] = await Promise.race([
    once(server.stdout, 'data'),
    once(server, 'exit').then(() => { throw new Error('Tournament server exited during startup'); }),
    wait(10000, null, { ref: false }).then(() => { throw new Error('Tournament server startup timed out'); }),
  ]);
  const address = String(line).match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
  assert.ok(address, 'Tournament server did not finish starting');
  url = address.replace('http:', 'ws:') + '/room';
}

async function stop() {
  for (const socket of connections) socket.close();
  connections.clear();
  if (!server || server.exitCode !== null || server.signalCode !== null) return;
  const done = once(server, 'exit');
  server.kill();
  await done;
}

async function connect() {
  const socket = new WebSocket(url);
  connections.add(socket);
  const latest = new Map();
  socket.on('message', raw => {
    const packet = JSON.parse(raw);
    latest.set(packet.type, packet);
  });
  await once(socket, 'open');
  return {
    socket,
    send: packet => socket.send(JSON.stringify(packet)),
    async expect(type, filter = () => true, timeout = 8000) {
      const until = Date.now() + timeout;
      while (Date.now() < until) {
        const packet = latest.get(type);
        if (packet && filter(packet)) return packet;
        await wait(25);
      }
      throw new Error('Timed out waiting for ' + type);
    },
  };
}

try {
  await start();
  const host = await connect();
  host.send({ type: 'create', tournament: { title: '區網季賽', kind: 'quarter', year: 2026, edition: 4,
    teams: ['北隊', '南隊', '東隊'] } });
  const { room, token, id } = await host.expect('joined');
  const event = (await host.expect('lobby')).tournament;
  assert.equal(event.fixtures.length, 3);
  const fixture = event.fixtures[1];
  host.send({ type: 'select-fixture', id: fixture.id });
  await host.expect('lobby', state => state.nextFixture === fixture.id);

  const pilots = await Promise.all(Array.from({ length: 6 }, connect));
  const roles = ['striker', 'support', 'defender'];
  await Promise.all(pilots.map(async (pilot, index) => {
    pilot.send({ type: 'join', room });
    await pilot.expect('joined');
    pilot.send({ type: 'seat', team: index < 3 ? 0 : 1, role: roles[index % 3] });
    pilot.send({ type: 'ready' });
  }));
  await host.expect('lobby', state => state.members.filter(member => member.ready).length === 6);
  host.send({ type: 'start', setSeconds: 120, breakSeconds: 120 });
  const active = await host.expect('state', packet => packet.state.phase === 'playing');
  assert.deepEqual(active.state.teamNames, fixture.teams.map(index => event.teams[index]));
  assert.equal(active.state.drones.filter(drone => !drone.ai).length, 6);

  // The server continues the real match with its existing disconnect takeover.
  for (const pilot of pilots) pilot.socket.close();
  const settled = await host.expect('lobby',
    state => state.tournament.fixtures.some(fixture => fixture.result) && !state.currentFixture, 90000);
  const result = settled.tournament.fixtures.find(game => game.id === fixture.id).result;
  assert.ok(result && Math.max(...result.wins) === 2);
  assert.notEqual(settled.nextFixture, fixture.id);
  assert.equal(JSON.parse(await readFile(file)).entries.length, 1);

  await stop();
  await start();
  const guest = await connect();
  guest.send({ type: 'join', room });
  assert.equal((await guest.expect('joined')).organizer, false);
  assert.equal((await guest.expect('lobby')).hostId, id);
  const resumed = await connect();
  resumed.send({ type: 'join', room, token });
  assert.equal((await resumed.expect('joined')).organizer, true);
  const restored = (await resumed.expect('lobby')).tournament;
  assert.deepEqual(restored.fixtures.find(game => game.id === fixture.id).result, result);

  const backup = join(work, 'results.backup.json');
  await copyFile(file, backup);
  await stop();
  await rm(file);
  await copyFile(backup, file);
  await start();
  const fromBackup = await connect();
  fromBackup.send({ type: 'join', room, token });
  assert.equal((await fromBackup.expect('joined')).organizer, true);
  const recovered = (await fromBackup.expect('lobby')).tournament;
  assert.deepEqual(recovered.fixtures, restored.fixtures);
  console.log('Tournament fixtures, six human seats, settlement, organizer restart, and backup restore verified.');
} finally {
  await stop();
  await rm(work, { recursive: true, force: true });
}
