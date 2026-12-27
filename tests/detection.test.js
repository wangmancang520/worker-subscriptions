import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {resolveSubscription,validNetwork} from '../public/network.js';
import worker from '../src/worker.js';

test('match whole UA products regardless of case and version, never browser comments',()=>{
  for (const [ua,expected] of [
    ['OpenClash','openclash'],['openclash/0.46 mihomo/1','openclash'],
    ['clash-verge/v2.4.5','verge'],['Clash-Verge-Rev/2','verge'],
    ['Stash/3.0 CFNetwork/123 Darwin/22','stash'],['StashCore/1','stash'],
    ['MIHOMO/1.19','mihomo'],['clash.meta','mihomo'],['ClashMeta/1','mihomo']
  ]) assert.equal(resolveSubscription(ua).target,expected,ua);
  for (const ua of [null,'','Clash','Mozilla/5.0 (Stash)','curl/8 OpenClash','StashBox','NotMihomo','constructor','__proto__']){
    assert.equal(resolveSubscription(ua).source,'fallback',ua);
  }
});

test('aliases are unique, bounded literal product names and cannot choose unsupported clients',()=>{
  assert.ok(validNetwork({aliases:{openclash:'Home-Gateway_1.0'},recordUA:true}));
  for (const aliases of [null,[],{bad:'a'},{stash:0},{stash:''},{verge:'MyApp',mihomo:'myapp'},
    {stash:'*'},{verge:'foo/1'},{verge:'hello world'},{mihomo:'a'.repeat(49)},JSON.parse('{"__proto__":"X"}')]){
    assert.equal(validNetwork({aliases}),false);
  }
  assert.equal(validNetwork({recordUA:1}),false);
});

async function setup(t) {
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const dir=new URL('../migrations/',import.meta.url);
  for(const name of readdirSync(dir).filter(s=>s.endsWith('.sql')).sort()) db.exec(readFileSync(new URL(name,dir),'utf8'));
  const env={DB:{prepare(sql){return {bind(...args){return {
    first:()=>db.prepare(sql).get(...args),run:()=>({meta:db.prepare(sql).run(...args)})
  };}};}}};
  t.mock.method(globalThis,'fetch',async url=>new Response(readFileSync(new URL('./fixtures/templates/'+url.split('/').at(-1),import.meta.url),'utf8')));
  const origin='https://test.example',key='ua-test-123456789',path='/api/profiles/'+key;
  const nodes='trojan://test@example.com:443#Test';
  const network={target:'verge',clients:{openclash:{ipv6:'off'},verge:{dns:'fake'},stash:{ncsi:true}},udp:['off']};
  const save=(revision,options={})=>worker.fetch(new Request(origin+path,{method:'PUT',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({revision,nodes,network:{...network,...options}})}),env);
  const read=async()=> (await worker.fetch(new Request(origin+path),env)).json();
  const sub=(ua,q='',method='GET',ctx)=>worker.fetch(new Request(origin+'/'+key+'/sub'+q,{method,headers:{'User-Agent':ua}}),env,ctx);
  assert.equal((await save(0)).status,200);
  return {save,read,sub,db};
}

test('all unqualified URLs dispatch automatically, fixed URLs win and legacy ignores UDP',async t=>{
  const {sub,read,save}=await setup(t);
  for (const [ua,target] of [['stash/1','stash'],['OpenClash','openclash'],['clash-verge/v2.4.5','verge'],['mihomo','mihomo'],['curl/8','legacy']]){
    const auto=await sub(ua);
    assert.equal(auto.status,200);
    assert.equal(auto.headers.get('X-Nodebook-Target'),target);
    assert.equal(auto.headers.get('Vary'),'User-Agent');
    assert.equal(auto.headers.get('Cache-Control'),'no-store');
    const config=await auto.json();
    assert.deepEqual(config,await (await sub('Stash','?target='+target)).json());
    if(target==='legacy') assert.equal(config['allow-lan'],false);
    else assert.equal(config.proxies[0].udp,false);
  }
  assert.deepEqual((await read()).recent,[]);
  assert.equal((await save(1,{aliases:{openclash:'Clash-Verge'}})).status,200);
  for (const [q,target,source] of [['','openclash','custom'],['?target=auto','openclash','custom'],['?target=verge','verge','explicit'],['?target=legacy','legacy','explicit']]){
    const response=await sub('clash-verge/v2.4.5',q,'HEAD');
    assert.equal(response.headers.get('X-Nodebook-Target'),target);
    assert.equal(response.headers.get('X-Nodebook-Match'),source);
    assert.equal(await response.text(),'');
  }
  assert.equal((await sub('stash','?target=auto&target=auto')).status,400);
});

test('opt-in history is capped, strips UA details, excludes HEAD and clears on opt-out',async t=>{
  const {sub,read,save,db}=await setup(t);
  assert.equal((await save(1,{recordUA:true})).status,200);
  for(let i=0;i<10;i++) await sub('Device'+i+'/123 (private info)');
  await sub('Stash','','HEAD');
  const {recent,revision}=await read();
  assert.equal(revision,2);
  assert.deepEqual(recent.map(r=>r.product),['Device9','Device8','Device7','Device6','Device5','Device4','Device3','Device2']);
  assert.ok(recent.every(r=>r.target==='legacy' && r.source==='fallback'));
  assert.doesNotMatch(JSON.stringify(recent),/private info|Device\d\//);
  let pending;
  await sub('OpenClash','','GET',{waitUntil:promise=>{pending=promise;}});
  await pending;
  assert.equal((await read()).recent[0].target,'openclash');
  assert.equal((await save(2,{recordUA:false})).status,200);
  assert.deepEqual((await read()).recent,[]);
  await save(3,{recordUA:true});
  db.exec("CREATE TRIGGER fail_log BEFORE UPDATE OF recent ON profiles BEGIN SELECT RAISE(FAIL,'error'); END");
  t.mock.method(console,'warn',()=>{});
  assert.equal((await sub('OpenClash')).status,200);
  assert.equal(console.warn.mock.callCount(),1);
});
