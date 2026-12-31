import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {convert} from '../src/converter.js';
import {previewRoutes} from '../src/preview.js';

function generate(id) {
  const suffix = {mini:'_Mini',standard:'',full:'_Full'}[id.split('.')[0]];
  const ini = readFileSync(new URL('./fixtures/templates/ACL4SSR_Online'+suffix+'.ini',import.meta.url),'utf8');
  return convert('trojan://test@example.com:443#US',ini,id);
}
const routes = c => Object.fromEntries(previewRoutes(c).map(r => [r.host,r]));

test('Chrome follows Google and Gemini and YouTube retain their own groups',()=>{
  for (const id of ['mini.auto.off','standard.multi.plus','full.manual.standard','full.manual.plus+google']) {
    const r = routes(generate(id));
    for (const host of ['dl.google.com','dl.l.google.com']) {
      assert.deepEqual(r[host].path,r['www.google.com'].path,id);
      assert.equal(r[host].proxy,true,id);
    }
    if (id.startsWith('full')) {
      assert.equal(r['gemini.google.com'].path[0],'💬 Ai平台');
      assert.equal(r['www.youtube.com'].path[0],'📹 油管视频');
    }
  }
});

test('UnBan excludes ads without selecting a route, including Epic auth',()=>{
  for (const extra of ['','+epic']) for (const ads of ['off','standard','plus']) {
    const c = generate('full.manual.'+ads+extra);
    if (ads === 'off') assert.ok(!c['rule-providers'].UnBan);
    else assert.ok(c.rules.includes('AND,((RULE-SET,BanAD),(NOT,((RULE-SET,UnBan)))),🛑 广告拦截'));
    const account = routes(c)['account-public-service-prod03.ol.epicgames.com'];
    assert.equal(account.path[0],extra ? '🕹️ Epic Games' : '🎮 游戏平台');
    assert.equal(account.proxy,true);
  }
});

test('each platform switch changes only its own services',()=>{
  for (const size of ['mini','standard','full']) {
    const render = extra => routes(generate(size+'.manual.standard'+extra));
    const base = render(''), steam = render('+steam'), epic = render('+epic'), both = render('+steam+epic');
    for (const host of Object.keys(base)) {
      assert.deepEqual(steam[host],host.includes('steam') ? both[host] : base[host],host);
      assert.deepEqual(epic[host],host.includes('epic') ? both[host] : base[host],host);
    }
    assert.deepEqual(both['login.steampowered.com'].path,['🔑 Steam 登录','DIRECT']);
    assert.deepEqual(both['cache1.steamcontent.com'].path,['📥 Steam 下载','DIRECT']);
    assert.deepEqual(both['launcher-public-service-prod06.ol.epicgames.com'].path,['📥 Epic 下载','DIRECT']);
    assert.equal(both['store.steampowered.com'].path[0],'🕹️ Steam');
    assert.equal(both['store.epicgames.com'].path[0],'🕹️ Epic Games');
    assert.equal(base['cache1.steamcontent.com'].path[0],'🎯 全球直连');
  }
});

test('optional broad Amazon IP fallback follows domain lists',()=>{
  const c = generate('full.manual.standard+netflix');
  const index = key => c.rules.findIndex(rule=>rule.startsWith('RULE-SET,'+key+','));
  assert.ok(index('Ruleset-AmazonIp') > index('ChinaDomain'));
  assert.ok(index('Ruleset-AmazonIp') < c.rules.findIndex(rule=>rule.startsWith('GEOIP,')));
});
