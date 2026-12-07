import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
const clients = [];
const connectUrl = process.argv[2] ?? process.env.SIM_WS_URL ?? 'ws://127.0.0.1:8766/room';
const origin = process.env.SIM_WS_ORIGIN;
const soakSeconds = Number(process.env.SIM_SOAK_SECONDS ?? 0);
const checkInvite = process.env.SIM_TEST_LAN_INVITE === '1';
async function connect() {
  const socket = new WebSocket(connectUrl, { origin });
  const messages = [];
  const client = {socket, messages, send: packet => socket.send(JSON.stringify(packet)),
    wait: async (type, predicate = () => true) => {
      const deadline = Date.now() + 11000;
      while (Date.now() < deadline) {
        const index = messages.findIndex(message => message.type === type && predicate(message));
        if (index !== -1) return messages.splice(index, 1)[0];
        await new Promise(resolve => setTimeout(resolve, 35));
      }
      throw Error('Timed out waiting for ' + type + ': ' + JSON.stringify(messages.slice(-4).map(({type,message,room}) => ({type,message,room}))));
    },
  };
  socket.on('message', wire => {
    messages.push(JSON.parse(wire.toString()));
    if (messages.length > 240) messages.shift();
  });
  socket.on('error', () => {});
  clients.push(client);
  await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
  return client;
}
async function match(size) {
  const competitive = size === 3;
  const host = await connect();
  host.send({type:'create',size,competitive});
  const room = await host.wait('joined');
  const readDirectory = async () => {
    const reply = await fetch(new URL('/lan-rooms', room.lanUrls[0]));
    assert.equal(reply.status, 200);
    return (await reply.json()).find(entry => entry.code === room.room);
  };
  if (competitive && checkInvite) {
    assert.ok(room.lanUrls.length, 'LAN startup should advertise a network address');
    const discovery = await fetch(new URL('/lan-addresses', room.lanUrls[0]));
    const addresses = await discovery.json();
    assert.equal(addresses[0], room.lanUrls[0]);
    assert.deepEqual([...addresses].sort(), [...room.lanUrls].sort());
    assert.deepEqual(await readDirectory(), {
      code: room.room, title: '', size, competitive: true, online: 1, openSeats: 5, status: 'waiting',
      canPlay: true, canWatch: true,
    });
    const url = new URL('/lan-invite.svg', room.lanUrls[0]);
    url.searchParams.set('address', room.lanUrls[0]);
    assert.match(await (await fetch(url)).text(), /^<svg[\s>]/);
    url.searchParams.set('room', room.room);
    const response = await fetch(url);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /^image\/svg\+xml/);
    assert.match(await response.text(), /^<svg[\s>]/);
    url.searchParams.set('address', 'https://example.invalid/');
    assert.equal((await fetch(url)).status, 404);
  }
  const players = [host, ...await Promise.all(Array.from({length:size*2-1}, connect))];
  const spectator = await connect();
  const join = async (client, intent) => {
    client.send({type:'join',room:room.room,intent});
    return client.wait('joined');
  };
  const ids = [room, ...await Promise.all(players.slice(1).map(client => join(client, 'play')))];
  await join(spectator, 'watch');
  const roles = size === 3 ? ['striker','support','defender'] : ['striker','left','right','sweeper','defender'];
  host.send({type:'seat',team:0,role:'striker'});
  await host.wait('lobby', data => data.members.some(seat => seat.id===ids[0].id && seat.role==='striker'));
  if (competitive) {
    host.send({type:'size',size:5});
    host.send({type:'fill-ai',enabled:false});
    await host.wait('lobby', data => data.fillAI === false && data.size === 3);
    host.send({type:'start'});
    assert.match((await host.wait('error')).message,/六名/);
  }
  players[1].send({type:'seat',team:0,role:'striker'});
  assert.match((await players[1].wait('error')).message,/席位/);
  players.slice(1).forEach((client,index) => client.send({type:'seat',team:Math.floor((index+1)/size),role:roles[(index+1)%size]}));
  const seated = await host.wait('lobby', data => data.members.filter(seat=>seat.role).length===size*2);
  assert.equal(seated.size, size);
  assert.equal(seated.competitive, competitive);
  if (competitive && checkInvite) {
    const listing = await readDirectory();
    assert.equal(listing.openSeats, 0);
    assert.equal(listing.canPlay, false);
    assert.equal(listing.canWatch, true);
  }
  host.send({type:'start'});
  assert.match((await host.wait('error')).message,/準備/);
  players.forEach(client => client.send({type:'ready'}));
  await host.wait('lobby', data => data.members.filter(seat=>seat.ready).length===size*2);
  host.send({type:'start',profileId:'course-' + size + 'v' + size,setSeconds:120});
  const active = await host.wait('state', packet=>packet.state.phase==='playing');
  assert.equal(active.state.drones.length,size*2);
  assert.ok(active.state.drones.every(drone=>!drone.ai));
  if (competitive && checkInvite) {
    assert.equal((await readDirectory()).status, 'playing');
    const viewer = await connect();
    viewer.send({type:'join',room:room.room,intent:'play'});
    assert.equal((await viewer.wait('error')).code, 'seats-unavailable');
    const watching = await join(viewer, 'watch');
    const state = await viewer.wait('state', packet => packet.state.phase === 'playing');
    assert.equal(state.state.drones.some(drone => drone.id === watching.id), false);
    viewer.socket.close();
  }
  if (competitive) players.forEach(client => client.send({type:'action',action:'arm'}));
  else host.send({type:'action',action:'arm'});
  for (let i=0;i<21;i++) {
    for (const client of competitive ? players : [host]) {
      client.send({type:'input',input:{throttle:1,yaw:0,pitch:0,roll:0}});
    }
    await new Promise(resolve=>setTimeout(resolve,30));
  }
  await spectator.wait('state', packet=>packet.state.drones.find(drone=>drone.id===room.id).p.y>.65);
  if (competitive) {
    const synced = await spectator.wait('state', packet => packet.state.drones.every(drone => drone.p.y > .65));
    const copies = await Promise.all(players.map(client => client.wait('state', packet => packet.state.time === synced.state.time)));
    for (const copy of copies) assert.deepEqual(copy.state, synced.state);
    players.slice(1).forEach(client => client.send({type:'action', action:'stop'}));
  }
  {
    const clamp = value => Math.min(1, Math.max(-1, value));
    for (let attempt = 0; attempt < 190; attempt++) {
      const {state} = await host.wait('state', data => data.state.phase === 'playing');
      if (state.score[0] === 1) break;
      if (attempt === 189) throw Error(size + 'v' + size + ' did not register the client-controlled goal');
      const drone = state.drones.find(value => value.id === room.id);
      const altitude = Math.abs(drone.p.y - 2) < .022 && Math.abs(drone.v.y) < .15;
      const x = altitude || drone.p.x > .7 ? 2.36 : .65;
      host.send({type:'input',input:{
        throttle:clamp((2-drone.p.y)*1.8-drone.v.y*.55),
        pitch:clamp((x-drone.p.x)*1.4-drone.v.x*.45),roll:0,yaw:0
      }});
    }
    const packet = await spectator.wait('state', data=>data.state.score[0]===1);
    const scored = packet.state.traceGoals[0];
    host.send({type:'trace',goalId:scored.goalId,requestId:87});
    const reply = await host.wait('trace', data=>data.requestId===87);
    assert.equal(reply.full,false);
    assert.equal(reply.trace.goals[0].goalId,scored.goalId);
    assert.ok(reply.trace.samples.length>0);
    assert.ok(reply.trace.goals[0].highlight.length>0);
  }
  const left = competitive ? host : players.at(-1);
  const observer = competitive ? players[1] : host;
  left.socket.close();
  const saved = competitive ? ids[0] : ids.at(-1);
  await observer.wait('lobby', data=>data.members.some(seat=>seat.id===saved.id && !seat.online) &&
    (!competitive || ids.slice(1).some(player => data.hostId === player.id)));
  if (competitive) {
    await observer.wait('state', data=>data.state.drones.some(drone=>drone.id===saved.id && drone.ai));
    const stale = await connect();
    stale.send({type:'join',room:room.room,token:'invalid'});
    assert.match((await stale.wait('error')).message,/重新加入/);
    stale.socket.close();
  }
  const restored = await connect();
  restored.send({type:'join',room:room.room,token:saved.token});
  assert.equal((await restored.wait('joined')).id,saved.id);
  const resumed = await restored.wait('state', data=>data.state.drones.some(drone=>drone.id===saved.id && !drone.ai));
  if (competitive && soakSeconds > 0) {
    const activeClients = [restored, ...players.slice(1)];
    const deadline = Date.now() + soakSeconds * 1000;
    let lastSeen = resumed.state.time;
    let samples = 0;
    while (Date.now() < deadline) {
      const now = Date.now();
      for (const client of activeClients) {
        client.send({type:'input',input:{yaw:0,pitch:0,roll:0,throttle:0}});
        client.send({type:'ping', now});
      }
      const state = (await spectator.wait('state', packet => packet.state.time > lastSeen ||
        packet.state.phase === 'break' || packet.state.phase === 'finished')).state;
      assert.ok(state.drones.every(drone => !drone.ai && Object.values(drone.p).every(Number.isFinite)));
      await Promise.all(activeClients.map(client => client.wait('pong', packet => packet.now === now)));
      lastSeen = state.time;
      samples++;
      await new Promise(resolve => setTimeout(resolve, 550));
    }
    console.log('3v3 soak: ' + soakSeconds + ' seconds, 6 players + spectator, ' + samples + ' verified snapshot rounds.');
  }
  for (const client of [...players,spectator,restored]) client.socket.close();
  console.log(size+'v'+size+': '+(size*2)+' active clients + spectator, unique seat locks, ready, authoritative takeoff sync, reconnect, goal and trajectory.');
}
async function matchWithAI() {
  const host = await connect();
  const guest = await connect();
  host.send({type:'create',size:3,competitive:true});
  const room = await host.wait('joined');
  const initial = await host.wait('lobby', data=>data.members.some(seat=>seat.id===room.id));
  assert.ok(initial.members.some(seat=>seat.id===room.id && seat.team===0 && seat.role==='striker' && !seat.ready));
  guest.send({type:'join',room:room.room,intent:'play'});
  const player = await guest.wait('joined');
  assert.equal((await guest.wait('lobby', data => data.members.some(seat=>seat.id===player.id))).fillAI, true);
  guest.send({type:'fill-ai',enabled:false});
  guest.send({type:'seat',team:1,role:'striker'});
  assert.equal((await guest.wait('lobby', data => data.members.some(seat=>seat.id===player.id && seat.team===1))).fillAI, true);
  host.send({type:'ready'});
  await host.wait('lobby', data => data.members.some(seat=>seat.id===room.id && seat.ready));
  host.send({type:'start'});
  assert.match((await host.wait('error')).message,/準備/);
  guest.send({type:'ready'});
  await host.wait('lobby', data => data.members.filter(seat=>seat.ready).length===2);
  host.send({type:'start'});
  const { state } = await guest.wait('state', packet => packet.state.phase==='playing');
  assert.equal(state.drones.length, 6);
  assert.equal(state.drones.filter(drone=>drone.ai).length, 4);
  assert.ok([room.id, player.id].every(id => state.drones.some(drone=>drone.id===id && !drone.ai)));
  await guest.wait('state', packet => packet.state.drones.some(drone=>drone.ai && drone.p.y > .6));
  host.socket.close();
  guest.socket.close();
  console.log('3v3: two human pilots and four AI pilots in flight.');
}
async function soloScoreAttack() {
  const host = await connect();
  const viewer = await connect();
  host.send({type:'create',size:3,competitive:true});
  const room = await host.wait('joined');
  host.send({type:'brush-format',seconds:120});
  await host.wait('lobby', data=>data.brushSeconds===120 && data.fillAI===false);
  viewer.send({type:'join',room:room.room,intent:'play'});
  assert.equal((await viewer.wait('error')).code,'seats-unavailable');
  viewer.send({type:'join',room:room.room,intent:'watch'});
  await viewer.wait('joined');
  host.send({type:'ready'});
  await host.wait('lobby', data=>data.members.some(seat=>seat.id===room.id && seat.ready));
  host.send({type:'start'});
  const { state } = await viewer.wait('state', packet=>packet.state.phase==='playing');
  assert.equal(state.brushSeconds,120);
  assert.ok(state.remaining > 119 && state.remaining <= 120);
  assert.equal(state.goals.length,1);
  assert.deepEqual(state.drones.map(drone=>[drone.id,drone.ai]),[[room.id,false]]);
  host.socket.close();
  await viewer.wait('state', packet=>packet.state.time > 1);
  const after = await viewer.wait('state', packet=>packet.state.time > 1.1);
  assert.equal(after.state.drones[0].ai,false);
  viewer.socket.close();
  console.log('Score attack: host flies one drone through one goal, guests watch, and a disconnect never adds AI.');
}
try {
  if (origin) {
    const rejected = new WebSocket(connectUrl, { origin: 'https://foreign-origin.invalid', handshakeTimeout: 5000 });
    await new Promise((resolve, reject) => {
      rejected.once('open', () => { rejected.close(); reject(Error('Unlisted origin was accepted')); });
      rejected.once('error', error => {
        if (/403/.test(error.message)) resolve();
        else reject(error);
      });
    });
  }
  await match(3);
  await match(5);
  await matchWithAI();
  await soloScoreAttack();
} finally {
  for (const client of clients) client.socket.close();
}
