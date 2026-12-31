import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {parseNodes,convert} from '../src/converter.js';
import worker from '../src/worker.js';
const template = readFileSync(new URL('./fixtures/ACL4SSR_Online.ini',import.meta.url),'utf8');
const node = 'vless://11111111-1111-4111-8111-111111111111@example.com:443?security=reality&pbk=test-public-key&sni=example.com&flow=xtls-rprx-vision#香港';
test('VLESS Reality, duplicate names, IPv6, WS and Trojan mapping', () => {
  const p = parseNodes(node+'\n'+node);
  assert.equal(p[0]['reality-opts']['public-key'],'test-public-key');
  assert.notEqual(p[0].name,p[1].name);
  assert.equal(p[0].flow,'xtls-rprx-vision');
  const ws = parseNodes('trojan://pass%40word@[::1]:443?type=ws&path=%2Fws&host=cdn.example.com&sni=tls.example.com')[0];
  assert.equal(ws.password,'pass@word'); assert.equal(ws.server,'::1'); assert.equal(ws.sni,'tls.example.com'); assert.equal(ws['ws-opts'].path,'/ws');
  const grpc = parseNodes(node.replace('flow=xtls-rprx-vision','type=grpc&serviceName=service'))[0];
  assert.equal(grpc['grpc-opts']['grpc-service-name'],'service');
});
test('rejects unsupported and malformed links without silently dropping nodes', () => {
  for (const text of ['', 'ss://abc',node.replace('pbk=','unknown='),node.replace('443','0'),node.replace('security=reality','security=bogus'),node.replace('#香港','&headerType=http#香港')]) assert.throws(() => parseNodes(text));
  assert.throws(() => parseNodes(Array(201).fill(node).join('\n')));
});
test('official template keeps group and rule ordering', () => {
  const c = convert(node,template);
  assert.equal(c['proxy-groups'].length,11);
  assert.equal(Object.keys(c['rule-providers']).length,14);
  assert.equal(c['proxy-groups'][1].type,'url-test');
  assert.equal(c['proxy-groups'][1].interval,300);
  assert.equal(c['proxy-groups'][1].tolerance,50);
  assert.equal(c.rules.at(-1),'MATCH,🐟 漏网之鱼');
  assert.equal(c.rules.at(-2),'GEOIP,CN,🎯 全球直连');
  assert.equal(c['proxy-groups'][0].proxies.at(-1),c.proxies[0].name);
});
test('D1 lifecycle, optimistic concurrency, authorization and stable subscription', async () => {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../migrations/0001_profiles.sql',import.meta.url),'utf8'));
  db.exec(readFileSync(new URL('../migrations/0002_template.sql',import.meta.url),'utf8'));
  db.exec(readFileSync(new URL('../migrations/0003_cdn_addresses.sql',import.meta.url),'utf8'));
  db.exec(readFileSync(new URL('../migrations/0004_network.sql',import.meta.url),'utf8'));
  db.exec(readFileSync(new URL('../migrations/0005_recent.sql',import.meta.url),'utf8'));
  const env = {DB:{prepare(sql) {return {bind(...values) {return {async first() {return db.prepare(sql).get(...values);},async run() {return {meta:db.prepare(sql).run(...values)};}};}};}},ASSETS:{fetch:async () => new Response('<html>editor</html>')}};
  const secret = 'test-secret-123456789';
  const call = (path,method='GET',data,origin='https://test.example') => worker.fetch(new Request(`https://test.example${path}`,{method,headers:{'Content-Type':'application/json',Origin:origin},...(data ? {body:JSON.stringify(data)} : {})}),env);
  const path = `/api/profiles/${secret}`;
  assert.equal((await call(path)).status,404);
  assert.equal((await call(path,'PUT',{nodes:node,revision:0},'https://evil.example')).status,403);
  assert.equal((await call(path,'PUT',{nodes:node,revision:0})).status,200);
  assert.equal((await call(path,'PUT',{nodes:node,revision:0})).status,409);
  assert.equal((await call(path,'PUT',{nodes:node+'\n'+node,revision:1})).status,400);
  assert.equal((await (await call(path)).json()).revision,1);
  assert.equal((await (await call(path)).json()).template,'standard.auto.standard');
  assert.equal((await call(path,'PUT',{nodes:node,revision:1,template:'unknown-template'})).status,400);
  const oldFetch = globalThis.fetch;
  globalThis.fetch = async url => new Response(readFileSync(new URL('./fixtures/templates/'+url.split('/').at(-1),import.meta.url),'utf8'));
  try {
    const first = await call(`/${secret}/sub`);
    assert.equal(first.headers.get('Cache-Control'),'no-store');
    assert.equal((await first.json()).proxies[0].server,'example.com');
    assert.equal((await call(path,'PUT',{nodes:node.replace('@example.com','@new.example.com'),revision:1,template:'full-noauto'})).status,200);
    assert.equal((await (await call(path)).json()).template,'full.manual.standard');
    assert.equal((await (await call(`/${secret}/sub`)).json()).proxies[0].server,'new.example.com');
    assert.equal((await call(path,'PUT',{nodes:'# '+node.replace('#香港','#备用')+'\n'+node.replace('@example.com','@new.example.com'),revision:2,template:'full-noauto'})).status,200);
    assert.deepEqual((await (await call(`/${secret}/sub`)).json()).proxies.map(p=>p.name),['节点 · 香港']);
    assert.equal((await call(path,'PUT',{nodes:'# '+node,revision:3})).status,400);
    assert.equal((await call(path,'PUT',{nodes:node,revision:3})).status,200);
    assert.equal((await (await call(path)).json()).template,'full.manual.standard');
    assert.equal((await call(path,'PUT',{nodes:node,revision:4,template:'full-noauto-steam-web'})).status,200);
    assert.equal((await (await call(path)).json()).template,'full.manual.standard+steam');
    const steamConfig=await (await call(`/${secret}/sub`)).json();
    assert.ok(steamConfig.rules.includes('DOMAIN,login.steampowered.com,🔑 Steam 登录'));
    // The store is no longer caught by a broad steampowered.com direct rule.
    assert.ok(!steamConfig.rules.includes('DOMAIN-SUFFIX,steampowered.com,DIRECT'));
    const cdn = 'trojan://pass@example.com:443?type=ws#CDN';
    const direct = cdn.replace('#CDN','#Direct');
    const getProxies = async () => (await (await call(`/${secret}/sub`)).json()).proxies;
    const mixed = {nodes:[cdn,direct].join('\n'),cdnAddresses:['203.0.113.10',null],template:'mini.auto.off+epic'};
    assert.equal((await call(path,'PUT',{...mixed,revision:5})).status,200);
    const saved = await (await call(path)).json();
    assert.equal(saved.template,mixed.template);
    const epicConfig=await (await call(`/${secret}/sub`)).json();
    assert.ok(epicConfig.rules.includes('DOMAIN,artifact-delivery-service-public-prod.ol.epicgames.com,📥 Epic 下载'));
    assert.equal(saved.nodes,mixed.nodes);
    assert.deepEqual(saved.cdnAddresses,mixed.cdnAddresses);
    const cdnPreview = await (await call('/api/preview','POST',mixed)).json();
    assert.deepEqual(cdnPreview.cdnChanges,[{name:'节点 · CDN',from:'example.com',to:'203.0.113.10'}]);
    assert.deepEqual(await getProxies(),[{
      ...parseNodes(cdn)[0],server:'203.0.113.10',sni:'example.com','ws-opts':{path:'/',headers:{Host:'example.com'}}
    },parseNodes(direct)[0]]);
    const reordered = [direct,cdn].join('\n');
    assert.equal((await call(path,'PUT',{nodes:reordered,revision:6})).status,409);
    assert.equal((await call(path,'PUT',{...mixed,nodes:reordered,cdnAddresses:[null,'203.0.113.10'],revision:6})).status,200);
    assert.deepEqual((await getProxies()).map(p=>[p.name,p.server]),[['节点 · Direct','example.com'],['节点 · CDN','203.0.113.10']]);
    assert.equal((await call(path,'PUT',{nodes:reordered,cdnAddresses:[],revision:7})).status,200);
    assert.deepEqual(await getProxies(),parseNodes(reordered));
    assert.equal((await call('/unknown-secret-12345/sub')).status,404);
    // Preview: groups for the editor's nodes, or sample nodes when they are not valid yet.
    const preview=await (await call('/api/preview','POST',{nodes:node,template:'mini.auto.off+epic+steam'})).json();
    assert.equal(preview.sample,false);assert.equal(preview.nodes,1);
    assert.deepEqual(preview.groups.map(g=>g.name),['🚀 节点选择','🕹️ Steam','🔑 Steam 登录','📥 Steam 下载','🕹️ Epic Games','📥 Epic 下载','♻️ 自动选择','🎯 全球直连','🐟 漏网之鱼']);
    assert.deepEqual(preview.routes.find(r=>r.host==='login.steampowered.com').path,['🔑 Steam 登录','DIRECT']);
    assert.equal(preview.routes.find(r=>r.host==='store.epicgames.com').proxy,true);
    const sample=await (await call('/api/preview','POST',{nodes:'',template:'full-noauto'})).json();
    assert.equal(sample.sample,true);assert.ok(sample.groups.some(g=>g.name==='🇯🇵 日本节点'&&g.type==='select'));
    assert.equal((await call('/api/preview','POST',{nodes:node,template:'nope'})).status,400);
    assert.equal((await call('/api/preview','POST',{nodes:node,template:'mini.auto.off'},'https://evil.example')).status,403);
    assert.equal((await call('/api/preview')).status,405);
    assert.equal((await call(`/${secret}`)).status,200);
    assert.equal((await call('/api/not-found')).status,404);
    assert.equal((await call(path,'PUT',{nodes:'x'.repeat(140000),revision:2})).status,413);
  } finally {globalThis.fetch = oldFetch; db.close();}
});

test('upgrade, preview and independently update stable client URLs without changing legacy output',async t=>{
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const migrate=name=>db.exec(readFileSync(new URL('../migrations/'+name+'.sql',import.meta.url),'utf8'));
  for(const name of ['0001_profiles','0002_template','0003_cdn_addresses']) migrate(name);
  const key='network-test-123456789',path='/api/profiles/'+key,sub='/'+key+'/sub';
  const hash=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key))).toString('hex');
  db.prepare('INSERT INTO profiles (id,nodes,updated_at) VALUES (?,?,?)').run(hash,node,'2026-01-01');
  migrate('0004_network');
  migrate('0005_recent');
  const env={DB:{prepare(sql){return {bind(...args){return {
    first:()=>db.prepare(sql).get(...args), run:()=>({meta:db.prepare(sql).run(...args)})
  };}};}}};
  const origin='https://test.example';
  const call=(url,method='GET',data)=>worker.fetch(new Request(origin+url,{method,headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(data)}),env);
  t.mock.method(globalThis,'fetch',async url=>new Response(readFileSync(new URL('./fixtures/templates/'+url.split('/').at(-1),import.meta.url),'utf8')));
  const read=async url=>(await call(url)).json();
  const before=await read(sub);
  assert.deepEqual((await read(path)).network,{});
  const network={target:'verge',clients:{verge:{dns:'fake',ncsi:true,udpPolicy:'block443'},stash:{ipv6:'off'}},udp:['off']};
  const data={nodes:node,template:'standard.auto.standard',network,revision:1};
  for(const bad of [null,{udp:['auto','auto']},{target:'somewhere'},{clients:{stash:{sniff:true}}}]){
    assert.equal((await call(path,'PUT',{...data,network:bad})).status,400);
    assert.equal((await call('/api/preview','POST',{...data,network:bad})).status,400);
  }
  assert.equal((await call(path,'PUT',data)).status,200);
  assert.equal((await call(path,'PUT',data)).status,409);
  assert.deepEqual((await read(path)).network,network);
  assert.deepEqual(await read(sub),before);
  const preview=await (await call('/api/preview','POST',data)).json();
  const verge=await read(sub+'?target=verge');
  assert.equal(preview.target,'verge');
  assert.equal(preview.rules,verge.rules.length);
  assert.equal(preview.fakeExceptions,verge.dns['fake-ip-filter'].length);
  assert.equal(verge.proxies[0].udp,false);
  assert.equal((await read(sub+'?target=stash')).ipv6,false);
  assert.equal((await read(sub+'?target=openclash')).dns,undefined);
  const head=await call(sub+'?target=mihomo','HEAD');
  assert.equal(head.status,200);
  assert.equal(await head.text(),'');
  assert.equal(head.headers.get('Cache-Control'),'no-store');
  for(const q of ['?target=','?target=bad','?target=verge&target=stash'])assert.equal((await call(sub+q)).status,400);
  assert.equal((await call(path,'PUT',{nodes:node+'\n'+node.replace('香港','东京'),revision:2})).status,409);
  assert.equal((await call(path,'PUT',{nodes:node,revision:2})).status,200);
  assert.deepEqual((await read(path)).network,network);
  const updated={...data,revision:3,network:{...network,clients:{...network.clients,verge:{dns:'real'}}}};
  assert.equal((await call(path,'PUT',updated)).status,200);
  assert.equal((await read(sub+'?target=verge')).dns['enhanced-mode'],'redir-host');
  assert.equal((await read(sub+'?target=stash')).ipv6,false);
  assert.deepEqual(await read(sub),before);
});
