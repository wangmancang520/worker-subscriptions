import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {convert,parseNodes} from '../src/converter.js';
import {TARGETS,validNetwork,validResolver} from '../public/network.js';

const template=readFileSync(new URL('./fixtures/templates/ACL4SSR_Online_Mini.ini',import.meta.url),'utf8');
const uuid='11111111-1111-4111-8111-111111111111';
const hy='hy2://a%40b@example.net:443?pinSHA256=AB:CD&mport=20000-30000&obfs=salamander&obfs-password=test#HK';
const vless='vless://'+uuid+'@example.com:443?security=tls&type=ws#JP';
const tuic='tuic://'+uuid+':test@example.net:443?congestion_control=new_reno&udp_relay_mode=quic#US';
const trojan='trojan://example@example.net:443#TW';
const nodes=[hy,vless,tuic,trojan].join('\n');
const render=(target,preferences={},id='mini.multi.standard+steam+epic')=>convert(nodes,template,id,{target,preferences});

test('client adapters share groups and rule providers and leave app networking alone',()=>{
  const original=render(undefined);
  assert.equal(original.ipv6,true);
  assert.equal(original['allow-lan'],false);
  assert.equal(original['mixed-port'],7890);
  for(const target of TARGETS){
    const c=render(target);
    for(const key of ['proxy-groups','rules','rule-providers']) assert.deepEqual(c[key],original[key]);
    for(const key of ['allow-lan','external-controller','tun','dns','sniffer','ipv6','log-level']) assert.ok(!(key in c));
    assert.equal(c['mixed-port'],target==='mihomo'?7890:undefined);
  }
});

test('Stash maps credentials, pin and TUIC congestion without changing Mihomo output',()=>{
  const [h,v,t,tr]=render('stash').proxies;
  assert.equal(h.auth,'a@b');
  assert.equal(h['server-cert-fingerprint'],'abcd');
  assert.equal(h.ports,'20000-30000');
  assert.equal(h['obfs-password'],'test');
  assert.ok(!('fingerprint' in h || 'password' in h));
  assert.equal(t['congestion-controller'],'new-reno');
  assert.equal(t.password,'test');
  assert.equal(tr.password,'example');
  const normal=render('verge').proxies;
  assert.equal(normal[0].password,'a@b');
  assert.equal(normal[0].fingerprint,'abcd');
  assert.equal(normal[2]['congestion-controller'],'new_reno');
  assert.deepEqual(normal[1],v);
});

test('game groups do not override DNS and real-IP opt-in keeps exact host vs suffix scope',()=>{
  const local='192.168.1.1:5353',remote='https://dns.example.com/dns-query';
  for (const target of TARGETS) {
    const c=render(target,{dns:'fake',local,remote,gameIP:true,ncsi:true,ipv6:'off'});
    const dns=c.dns, policy=dns['nameserver-policy'], filter=dns['fake-ip-filter'];
    assert.deepEqual(dns.nameserver,[remote]);
    assert.deepEqual(dns['proxy-server-nameserver'],[local]);
    assert.equal(policy['rule-set:ChinaDomain'],local);
    assert.equal(c.ipv6,false);
    assert.equal(dns.ipv6,false);
    assert.equal(dns['enhanced-mode'],target==='stash'?undefined:'fake-ip');
    assert.equal(dns.enable,target==='stash'?undefined:true);
    for(const domain of ['+.steamcontent.com','login.steampowered.com','+.epicgamescdn.com','dns.msftncsi.com']){
      assert.equal(policy[domain],domain === 'dns.msftncsi.com' ? local : undefined);
      assert.ok(filter.includes(domain));
    }
    assert.ok(!filter.includes('+.steampowered.com'));
    assert.ok(c.rules.includes('DOMAIN,dns.msftncsi.com,DIRECT'));
    assert.equal(c.rules.at(-1),'MATCH,🐟 漏网之鱼');
  }
  const plain=render('verge',{dns:'fake',gameIP:true},'mini.manual.off');
  assert.equal(plain.dns['nameserver-policy']['+.steamcontent.com'],undefined);
  assert.ok(!plain.dns['fake-ip-filter'].includes('dns.msftncsi.com'));
  const fake=render('verge',{dns:'fake'});
  assert.ok(!fake.dns['fake-ip-filter'].includes('+.steamcontent.com'));
  const real=render('openclash',{dns:'real',sniff:true,ipv6:'on'});
  assert.ok(!('fake-ip-filter' in real.dns));
  assert.equal(real.dns['enhanced-mode'],'redir-host');
  assert.equal(real.sniffer['override-destination'],false);
  assert.equal(real.ipv6,true);
});

test('UDP policies precede direct rules and preserve the rest of the template',()=>{
  for(const target of TARGETS){
    const base=render(target,{ncsi:true}).rules;
    for(const [udpPolicy,first] of [['block443','AND,((NETWORK,UDP),(DST-PORT,443)),REJECT'],['block','NETWORK,UDP,REJECT']]){
      const c=render(target,{udpPolicy,ncsi:true});
      assert.deepEqual(c.rules,[first,...base]);
      assert.ok(!c.dns);
    }
  }
});

test('per-row overrides count disabled rows and validate protocol combinations',()=>{
  const text=['# '+hy,vless,trojan].join('\n');
  const [v,t]=parseNodes(text,'en',{udp:['auto','xudp','off'],cdnAddresses:[null,'192.0.2.1',null]});
  assert.equal(v['packet-encoding'],'xudp');
  assert.equal(v.servername,'example.com');
  assert.equal(t.udp,false);
  for(const udp of [null,{},['off'],['auto','auto','xudp'],['off','auto','auto'],['auto','bogus','off']]){
    assert.throws(()=>parseNodes(text,'en',{udp}),/UDP/);
  }
});

test('reject malformed preferences and unsupported Stash options before conversion',()=>{
  for(const value of [null,'',[],{target:'other'},{clients:null},{clients:{stash:{dns:'real'}}},
    {clients:{stash:{sniff:true}}},{clients:{verge:{udpPolicy:'DIRECT'}}},{clients:{verge:{sniff:1}}},
    {clients:{openclash:{'allow-lan':true}}},{udp:['enable']},JSON.parse('{"__proto__":{}}')]){
    assert.equal(validNetwork(value),false);
  }
  for(const value of ['192.168.1.1:0','256.1.1.1','127.0.0.1:65536','https://user:pass@dns.example.com/q','https://dns.example.com/q#proxy','https://a..b/q','system','',null]){
    assert.equal(validResolver(value),false);
  }
  assert.throws(()=>render('stash',{dns:'real'}));
  assert.throws(()=>render('unsupported'));
});
