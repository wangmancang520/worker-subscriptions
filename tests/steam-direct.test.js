import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {convert} from '../src/converter.js';
const fixture=file=>readFileSync(new URL(`./fixtures/templates/ACL4SSR_Online${file}.ini`,import.meta.url),'utf8');
const nodes='vless://11111111-1111-4111-8111-111111111111@example.com:443?security=tls#HK';
const tuned=convert(nodes,fixture('_Full'),'full.manual.standard+steam');
const prefix=tuned.rules.filter(r=>r.startsWith('DOMAIN'));
// Policy of the first optimization rule matching a host, if any.
function policy(host,rules=prefix){return rules.find(rule=>{
  const [type,value]=rule.split(',');
  return type==='DOMAIN'?host===value:type==='DOMAIN-SUFFIX'&&(host===value||host.endsWith('.'+value));
})?.split(',').at(-1);}
test('Steam sign-in and download groups default to direct',()=>{
  for(const host of ['login.steampowered.com','api.steampowered.com','cm1-hkg1.cm.steampowered.com','ext1-hkg1.steamserver.net',
    'cache1-tyo1.steamcontent.com','steampipe.akamaized.net','steampipe-kr.akamaized.net','client-update.queniuqe.com'])assert.equal(policy(host),/steampowered|steamserver/.test(host)?'🔑 Steam 登录':'📥 Steam 下载',host);
  for(const name of ['🔑 Steam 登录','📥 Steam 下载']){
    const group=tuned['proxy-groups'].find(g=>g.name===name);
    assert.deepEqual(group.proxies.slice(0,2),['DIRECT','🚀 节点选择']);
  }
});
test('store, community and user content escape the download and login rules',()=>{
  for(const host of ['store.steampowered.com','checkout.steampowered.com','help.steampowered.com','steamcommunity.com','community.steam-api.com',
    'shared.akamai.steamstatic.com','steam-chat.com','images.steamusercontent.com','steamcommunity-a.akamaihd.net','store.steampowered.com.evil.test',
    'evilsteamcontent.com','example.com'])assert.equal(policy(host),undefined,host);
});
test('platform providers have a single owner on every size',()=>{
  for(const [size,file] of [['mini','_Mini'],['standard',''],['full','_Full']]){
    const c=convert(nodes,fixture(file),size+'.auto.off+steam+epic');
    for(const [key,group] of [['Steam','🕹️ Steam'],['SteamCN','📥 Steam 下载'],['Epic','🕹️ Epic Games']]){
      const start='RULE-SET,Ruleset-'+key+',';
      assert.deepEqual(c.rules.filter(r=>r.startsWith(start)),[start+group]);
      assert.ok(!c['proxy-groups'].find(g=>g.name===group).proxies.includes('🎮 游戏平台'));
    }
  }
});
test('legacy template IDs enable Steam split routing',()=>{
  assert.deepEqual(convert(nodes,fixture('_Full'),'full-noauto-steam-web'),tuned);
  assert.deepEqual(convert(nodes,fixture('_Full'),'full.manual.standard+wmc'),tuned);
});

test('Steam mainland download rules are limited to the listed hosts',()=>{
  for(const host of ['dl.steam.clngaa.com','dl.steam.ksyna.com','st.dl.eccdnx.com','st.dl.bscstorage.net',
    'st.dl.pinyuncloud.com','steampipe.steamcontent.tnkjmec.com','trts.baishancdnx.cn','st-bak.viv.wanwang.space',
    'cdn-ali.content.steamchina.com','cdn-ws.content.steamchina.com','cdn-qc.content.steamchina.com',
    'xz.pphimalayanrt.com','lv.queniujq.cn','alibaba.cdn.steampipe.steamcontent.com'])assert.equal(policy(host),'📥 Steam 下载',host);
  for(const host of ['store.steamchina.com','other.dl.eccdnx.com','other.clngaa.com','other.akamaized.net'])assert.equal(policy(host),undefined,host);
});
test('Epic routes manifests and downloads independently of Steam and template groups',()=>{
  const epic=convert(nodes,fixture('_Full'),'full.manual.standard+epic');
  const rules=epic.rules.filter(r=>r.startsWith('DOMAIN')&&r.endsWith(',📥 Epic 下载'));
  for(const host of ['artifact-delivery-service-public-prod.ol.epicgames.com','launcher-public-service-prod06.ol.epicgames.com',
    'egdownload.fastly-edge.com','epicgames-download1-1251447533.file.myqcloud.com','epicgames-download1.akamaized.net',
    'egs-cloudfront-chunks.epicgamescdn.com','cloudflare.epicgamescdn.com'])assert.equal(policy(host,rules),'📥 Epic 下载',host);
  for(const host of ['accounts.epicgames.com','account-public-service-prod03.ol.epicgames.com','store.epicgames.com',
    'other.file.myqcloud.com','other.akamaized.net','fakeepicgamescdn.com','epicgamescdn.com.example.org','login.steampowered.com'])
    assert.equal(policy(host,rules),undefined,host);
  assert.ok(!epic.rules.includes('DOMAIN,login.steampowered.com,🔑 Steam 登录'));
  const both=convert(nodes,fixture('_Full'),'full.manual.standard+epic+steam');
  assert.deepEqual(both.rules.filter(r=>r.endsWith(',📥 Epic 下载')),rules);
});
