import assert from 'node:assert/strict';
import { test } from 'node:test';
import { once } from 'node:events';
import { createServer as netServer, connect as netConnect } from 'node:net';
import { createServer as tlsServer, request as tlsRequest } from 'node:https';
import { request as httpRequest } from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateKeyPairSync, sign } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { WebSocket } from 'ws';

// A local ephemeral TLS proxy exercises real encrypted WSS transport. The
// self-signed test cert is generated here and never used for actual accounts.
test('same-brand 5v5 / 3v3 authenticated WSS, capacity and format locks', { timeout: 60000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cloud-room-format-qa-'));
  const clients = [], upstreams = new Set();
  let proxy, child;
  try {
    execFileSync('openssl', ['req','-x509','-newkey','rsa:2048','-nodes','-keyout',join(dir,'tls.key'),
      '-out',join(dir,'tls.crt'),'-days','1','-subj','/CN=localhost'],{stdio:'ignore'});
    const reserve = netServer(); reserve.listen(0,'127.0.0.1'); await once(reserve,'listening');
    const port=reserve.address().port; await new Promise(resolve=>reserve.close(resolve));
    proxy=tlsServer({key:await readFile(join(dir,'tls.key')),cert:await readFile(join(dir,'tls.crt'))},(req,res)=>{
      const upstream=httpRequest({host:'127.0.0.1',port,method:req.method,path:req.url,headers:req.headers},
        reply=>{res.writeHead(reply.statusCode,reply.headers);reply.pipe(res);});
      upstream.on('error',()=>res.writeHead(502).end());req.pipe(upstream);
    });
    proxy.on('upgrade',(req,socket,head)=>{
      const upstream=netConnect(port,'127.0.0.1',()=>{
        upstream.write(req.method+' '+req.url+' HTTP/1.1\r\n'+
          req.rawHeaders.reduce((all,header,i)=>all+(i%2?header+'\r\n':header+': '),'')+'\r\n');
        if(head.length)upstream.write(head);
        socket.pipe(upstream);upstream.pipe(socket);
      });
      upstreams.add(socket);upstreams.add(upstream);
      for (const connection of [socket,upstream]) {
        connection.on('error',()=>{socket.destroy();upstream.destroy();});
        connection.on('close',()=>{upstreams.delete(connection);socket.destroy();upstream.destroy();});
      }
    });
    proxy.listen(0,'127.0.0.1');await once(proxy,'listening');
    const origin='https://127.0.0.1:'+proxy.address().port;
    const clientId='fixture.apps.googleusercontent.com';
    const tokens={league:'league-fixture-only-'.padEnd(40,'x'),creator:'creator-fixture-only-'.padEnd(40,'y')};
    const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
    const jwk={...publicKey.export({format:'jwk'}),kid:'test-key',alg:'RS256',use:'sig'};
    const override=`const realFetch=globalThis.fetch;globalThis.fetch=(url,...rest)=>String(url)==='https://www.googleapis.com/oauth2/v3/certs'?
      Promise.resolve(new Response(JSON.stringify({keys:[${JSON.stringify(jwk)}]}),{headers:{'cache-control':'max-age=300'}})):realFetch(url,...rest);`;
    const env={...process.env,NODE_ENV:'test',SIM_CLOUD_ACCOUNTS:'1',SIM_CLOUD_LOOPBACK_QA:'1',
      SIM_PUBLIC_ORIGIN:origin,SIM_GOOGLE_CLIENT_ID:clientId,SIM_HOST:'127.0.0.1',SIM_PORT:String(port),
      SIM_CLOUD_OPERATOR_WORKBENCH:'1',SIM_CLOUD_OPERATORS_JSON:JSON.stringify(Object.keys(tokens).map(brand=>({brand,id:brand+'-format-qa',secret:tokens[brand]}))),
      SIM_LEAGUE_RESULTS_FILE:join(dir,'league-results.json'),SIM_CLOUD_ACCOUNT_FILE:join(dir,'accounts.json'),SIM_TOURNAMENT_FILE:join(dir,'tournaments.json'),
      SIM_METRICS_INTERVAL_SECONDS:'0',SIM_MAX_ROOM_MEMBERS:'12',SIM_MAX_CONNECTIONS:'24',SIM_MAX_ACTIVE_MATCHES:'3'};
    for(const name of ['SIM_ADMIN_TOKEN','SIM_DEVICE_LICENSES','SIM_ONLINE_ROOMS','SIM_ALLOWED_ORIGINS'])delete env[name];
    child=spawn(process.execPath,['--import','data:text/javascript;base64,'+Buffer.from(override).toString('base64'),'scripts/server.mjs'],{env,stdio:['ignore','pipe','pipe']});
    let logs='';child.stdout.on('data',c=>logs+=c);child.stderr.on('data',c=>logs+=c);

    function http(path,input,cookie,headers={}){
      return new Promise((resolve,reject)=>{
        const method=input===undefined?'GET':'POST';
        const req=tlsRequest(new URL(path,origin),{method,rejectUnauthorized:false,headers:{origin,
          ...(input===undefined?{}:{'content-type':'application/json'}),...(cookie?{cookie}:{}),...headers}},res=>{
          let raw='';res.setEncoding('utf8');res.on('data',c=>raw+=c);res.on('end',()=>{
            let body;try{body=JSON.parse(raw);}catch{body=raw;}
            resolve({status:res.statusCode,body,cookies:res.headers['set-cookie']||[]});
          });
        });req.on('error',reject);req.end(input===undefined?undefined:JSON.stringify(input));
      });
    }
    let online=false;for(let i=0;i<100;i++){
      if(child.exitCode!==null)throw Error('backend exited: '+logs);
      try{online=(await http('/healthz')).status===200;if(online)break;}catch{}
      await delay(50);
    }assert.ok(online,logs);
    async function account(sub,brand){
      const nonce=await http('/api/cloud/nonce',{});
      const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
      const now=Math.floor(Date.now()/1000);
      const data=encode({alg:'RS256',kid:jwk.kid})+'.'+encode({iss:'https://accounts.google.com',aud:clientId,sub,iat:now,exp:now+300,nonce:nonce.body.nonce});
      const credential=data+'.'+sign('RSA-SHA256',Buffer.from(data),privateKey).toString('base64url');
      const logged=await http('/api/cloud/login',{credential},nonce.cookies[0].split(';')[0]);
      assert.equal(logged.status,200);
      const cookie=logged.cookies[0].split(';')[0],accountId=logged.body.account.id;
      const op=await http('/api/cloud/operator/login',{brand,operatorId:brand+'-format-qa',secret:tokens[brand]});
      assert.equal(op.status,200);const opCookie=op.cookies[0].split(';')[0];
      const order=await http('/api/cloud/operator/order/create',{accountId,plan:'player',amountNTD:999,note:'synthetic format QA',requestId:crypto.randomUUID()},opCookie);
      assert.equal(order.status,201);const orderId=order.body.order.id;
      assert.equal((await http('/api/cloud/operator/order/confirm',{orderId,receivedNTD:999,receiptReference:'QA-'+sub,confirmed:true},opCookie)).status,200);
      assert.equal((await http('/api/cloud/operator/order/activate',{orderId,confirmed:true},opCookie)).status,200);
      const started=await http('/api/cloud/play/start',{brand},cookie);
      assert.equal(started.status,200);
      return {cookie,lease:started.body.lease,accountId};
    }
    async function connect(a){
      const ws=new WebSocket(origin.replace('https:','wss:')+'/room',['sim-play.'+a.lease],{origin,rejectUnauthorized:false,headers:{cookie:a.cookie}});
      clients.push(ws);ws.on('error',()=>{});await once(ws,'open');return ws;
    }
    function listen(ws,type,predicate=()=>true,timeoutMs=5000){
      return new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>{ws.off('message',handle);reject(Error('missing '+type+' '+logs.slice(-300)));},timeoutMs);
        function handle(raw){const item=JSON.parse(raw);if(item.type!==type||!predicate(item))return;
          clearTimeout(timer);ws.off('message',handle);resolve(item);}
        ws.on('message',handle);
      });
    }
    function send(ws,packet,type,predicate){const reply=listen(ws,type,predicate);ws.send(JSON.stringify(packet));return reply;}
    const leagueAccount=await account('league-0','league');
    const standings=await http('/api/cloud/league/standings',undefined,leagueAccount.cookie);
    assert.equal(standings.status,200);
    assert.match(standings.body.myPilotId,/^P-[a-f0-9]{24}$/);
    assert.ok(!JSON.stringify(standings.body).includes(leagueAccount.accountId));
    assert.equal((await http('/api/cloud/league/standings')).status,403);
    const host=await connect(leagueAccount);
    assert.equal((await send(host,{type:'create',size:5,ranked:true,fillAI:true},'error')).code,'rank-ineligible');
    assert.equal((await send(host,{type:'create',size:4,roundSeconds:60},'error')).code,'invalid-format');
    const created=await send(host,{type:'create',size:5,roundSeconds:60,fillAI:false,competitive:false,ranked:true},'joined');
    const code=created.room;
    // Host is already seated, but cannot create a match with incomplete roster.
    assert.equal((await send(host,{type:'start'},'error')).code,'seats-unready');
    let change=await send(host,{type:'room-format',size:5,roundSeconds:120},'lobby',m=>m.roundSeconds===120);
    assert.equal(change.competitive,true);assert.equal(change.ranked,true);
    assert.equal((await send(host,{type:'fill-ai',enabled:true},'error')).code,'rank-ineligible');
    assert.equal(change.size,5);assert.equal(change.requiresFullRoster,true);
    change=await send(host,{type:'room-format',size:5,roundSeconds:60},'lobby',m=>m.roundSeconds===60);
    assert.equal(change.roundSeconds,60);
    const roster=[{ws:host,id:created.id,team:0,role:'striker'}];
    const roles=['striker','left','right','sweeper','defender'];
    for(const team of [0,1]) for(const role of roles){
      if(team===0&&role==='striker')continue;
      const ws=await connect(await account('league-'+roster.length,'league'));
      const joined=await send(ws,{type:'join',room:code,intent:'play'},'joined');
      if(roster.length===1){
        assert.match((await send(ws,{type:'seat',team:0,role:'striker'},'error')).message,/席位/);
        assert.equal((await send(ws,{type:'room-format',size:3,roundSeconds:180},'error')).code,'format-locked');
      }
      await send(ws,{type:'seat',team,role},'lobby',m=>m.members.some(p=>p.id===joined.id&&p.team===team&&p.role===role));
      roster.push({ws,id:joined.id,team,role});
    }
    const spectator=await connect(await account('league-extra','league'));
    assert.equal((await send(spectator,{type:'join',room:code,intent:'play'},'error')).code,'seats-unavailable');
    const creatorAccount=await account('creator-host','creator');
    assert.equal((await http('/api/cloud/league/standings',undefined,creatorAccount.cookie)).status,403);
    const creator=await connect(creatorAccount);
    assert.equal((await send(creator,{type:'create',size:3,ranked:true,fillAI:false},'error')).code,'rank-ineligible');
    assert.equal((await send(creator,{type:'join',room:code},'error')).code,'room-missing');
    for(const {ws,id} of roster) await send(ws,{type:'ready'},'lobby',m=>m.members.some(p=>p.id===id&&p.ready));
    // Ignore forged start-packet settings. Only the lobby's authorized settings count.
    const state=listen(host,'state',m=>m.state.phase==='playing',8000);
    host.send(JSON.stringify({type:'start',profileId:'fai-f9ab-2026',setSeconds:300,height:4}));
    const match=(await state).state;
    assert.equal(match.profileId,'course-5v5');assert.equal(match.field.height,3);
    assert.ok(match.remaining<=60&&match.remaining>55,match.remaining);
    assert.equal(match.drones.length,10);assert.equal(match.drones.filter(d=>!d.ai).length,10);
    assert.deepEqual(new Set(match.drones.map(d=>d.id)),new Set(roster.map(p=>p.id)));
    assert.equal((await send(host,{type:'room-format',size:3,roundSeconds:180},'error')).code,'format-locked');
    const watching=await send(spectator,{type:'join',room:code,intent:'watch'},'joined');
    assert.ok(watching.id);
    assert.match((await send(spectator,{type:'seat',team:0,role:'striker'},'error')).message,/鎖定/);
    const voided=listen(host,'lobby',m=>m.rankStatus==='void-disconnect');roster[1].ws.close();await voided;
    assert.equal((await http('/api/cloud/league/standings',undefined,leagueAccount.cookie)).body.periods.month.matches,0);

    // Creator brand can run casual 3v3. Full roster mode enforced even though noncompetitive;
    // AI setting changes reset readiness and a real match includes one pilot + five AI.
    const casual=await send(creator,{type:'create',size:3,roundSeconds:120,fillAI:false,competitive:true},'joined');
    let lobby=await send(creator,{type:'ready'},'lobby',m=>m.members.some(p=>p.id===casual.id&&p.ready));
    assert.equal(lobby.competitive,false);assert.equal(lobby.requiresFullRoster,true);
    assert.equal((await send(creator,{type:'start'},'error')).code,'seats-unready');
    lobby=await send(creator,{type:'fill-ai',enabled:true},'lobby',m=>m.fillAI===true);
    assert.equal(lobby.members.find(p=>p.id===casual.id).ready,false);
    await send(creator,{type:'ready'},'lobby',m=>m.members.some(p=>p.id===casual.id&&p.ready));
    const other=listen(creator,'state',m=>m.state.phase==='playing',8000);
    creator.send(JSON.stringify({type:'start',setSeconds:180}));
    const practice=(await other).state;
    assert.equal(practice.profileId,'course-3v3');assert.ok(practice.remaining<=120&&practice.remaining>115);
    assert.equal(practice.drones.length,6);assert.equal(practice.drones.filter(d=>d.ai).length,5);
  } finally{
    for(const ws of clients)if(ws.readyState!==WebSocket.CLOSED)ws.terminate();
    for(const connection of upstreams)connection.destroy();
    if(proxy?.listening)await new Promise(resolve=>proxy.close(resolve));
    if(child&&child.exitCode===null){child.kill('SIGTERM');await once(child,'exit');}
    await rm(dir,{recursive:true,force:true});
  }
});
