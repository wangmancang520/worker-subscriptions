import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseNodes,convert} from '../src/converter.js';
const uuid = '11111111-1111-4111-8111-111111111111';
const b64 = (text, url = false) => Buffer.from(text).toString(url ? 'base64url' : 'base64');

test('Hysteria2 with obfs, port hopping, pin and hy2 alias', () => {
  const [p] = parseNodes('hysteria2://pa%40ss@example.com:443/?sni=sni.example.com&insecure=1&obfs=salamander&obfs-password=secret&mport=20000-30000&pinSHA256=AB:CD&alpn=h3#日本');
  assert.deepEqual(p, {name:'节点 · 日本', type:'hysteria2', server:'example.com', port:443, password:'pa@ss', udp:true, ports:'20000-30000',
    sni:'sni.example.com', 'skip-cert-verify':true, obfs:'salamander', 'obfs-password':'secret', fingerprint:'abcd', alpn:['h3']});
  const [alias] = parseNodes('hy2://user:pass@[2001:db8::1]');
  assert.equal(alias.type, 'hysteria2'); assert.equal(alias.port, 443); assert.equal(alias.password, 'user:pass'); assert.equal(alias.server, '2001:db8::1');
  assert.throws(() => parseNodes('hysteria2://pass@example.com:443?obfs=salamander'), /混淆缺少密码/);
  assert.throws(() => parseNodes('hysteria2://pass@example.com:443?obfs=gfw&obfs-password=x'), /不支持该混淆方式/);
  assert.throws(() => parseNodes('hysteria2://example.com:443'), /认证信息/);
  assert.throws(() => parseNodes('hysteria2://pass@example.com:443?mport=abc'), /端口跳跃/);
});

test('TUIC v5', () => {
  const [p] = parseNodes(`tuic://${uuid}:pw@example.com:8443?congestion_control=bbr&udp_relay_mode=quic&sni=example.com&alpn=h3&allow_insecure=0#T`);
  assert.deepEqual(p, {name:'节点 · T', type:'tuic', server:'example.com', port:8443, uuid, password:'pw', udp:true, sni:'example.com',
    alpn:['h3'], 'congestion-controller':'bbr', 'udp-relay-mode':'quic', 'skip-cert-verify':false});
  assert.throws(() => parseNodes(`tuic://${uuid}@example.com:443`), /认证信息/);
  assert.throws(() => parseNodes(`tuic://${uuid}:pw@example.com:443?congestion_control=reno`), /拥塞控制/);
});

test('VMess v2rayN JSON with ws, grpc and h2', () => {
  const link = data => 'vmess://' + b64(JSON.stringify({v:'2', ps:'香港', add:'example.com', port:'443', id:uuid, aid:'0', scy:'auto', net:'ws', type:'none', host:'cdn.example.com', path:'/ws', tls:'tls', sni:'sni.example.com', ...data}));
  const [ws] = parseNodes(link({}));
  assert.equal(ws.name, '节点 · 香港'); assert.equal(ws.type, 'vmess'); assert.equal(ws.port, 443); assert.equal(ws.alterId, 0);
  assert.equal(ws.tls, true); assert.equal(ws.servername, 'sni.example.com'); assert.deepEqual(ws['ws-opts'], {path:'/ws', headers:{Host:'cdn.example.com'}});
  assert.equal(parseNodes(link({net:'grpc', path:'svc'}))[0]['grpc-opts']['grpc-service-name'], 'svc');
  assert.deepEqual(parseNodes(link({net:'h2', tls:''}))[0]['h2-opts'], {path:'/ws', host:['cdn.example.com']});
  assert.throws(() => parseNodes(link({net:'tcp', type:'http'})), /暂不支持传输/);
  assert.throws(() => parseNodes(link({id:'bad'})), /UUID/);
  assert.throws(() => parseNodes('vmess://not-json'), /VMess/);
});

test('Shadowsocks SIP002, plain 2022 userinfo, legacy form and plugins', () => {
  const [sip] = parseNodes(`ss://${b64('aes-256-gcm:pa:ss', true)}@example.com:8388/?plugin=${encodeURIComponent('obfs-local;obfs=http;obfs-host=www.bing.com')}#US`);
  assert.deepEqual(sip, {name:'节点 · US', type:'ss', server:'example.com', port:8388, cipher:'aes-256-gcm', password:'pa:ss', udp:true,
    plugin:'obfs', 'plugin-opts':{mode:'http', host:'www.bing.com'}});
  const [plain] = parseNodes(`ss://2022-blake3-aes-128-gcm:${encodeURIComponent('a2V5/Zm9v+YmFy==')}@[::1]:443#P`);
  assert.equal(plain.cipher, '2022-blake3-aes-128-gcm'); assert.equal(plain.password, 'a2V5/Zm9v+YmFy=='); assert.equal(plain.server, '::1');
  const [legacy] = parseNodes(`ss://${b64('chacha20-ietf-poly1305:pw@1.2.3.4:443')}#L`);
  assert.equal(legacy.server, '1.2.3.4'); assert.equal(legacy.cipher, 'chacha20-ietf-poly1305');
  const [v2] = parseNodes(`ss://${b64('aes-128-gcm:pw')}@example.com:443?plugin=${encodeURIComponent('v2ray-plugin;tls;host=cdn.example.com;path=/ws')}`);
  assert.deepEqual(v2['plugin-opts'], {mode:'websocket', tls:true, host:'cdn.example.com', path:'/ws'});
  assert.equal(v2.name, '节点 · ss-1');
  assert.throws(() => parseNodes(`ss://${b64('bogus-cipher:pw')}@example.com:443`), /加密方式/);
  assert.throws(() => parseNodes(`ss://${b64('aes-128-gcm:pw')}@example.com:443?plugin=kcptun`), /插件/);
  assert.throws(() => parseNodes(`ss://${b64('aes-128-gcm:pw')}@example.com`), /服务器和端口/);
});

test('mixed protocols convert with an official template', () => {
  const template = readFileSync(new URL('./fixtures/ACL4SSR_Online.ini', import.meta.url), 'utf8');
  const nodes = [
    `vless://${uuid}@example.com:443?security=tls#HK`,
    'hysteria2://pw@example.com:443#HK',
    `tuic://${uuid}:pw@example.com:443#JP`,
    `ss://${b64('aes-128-gcm:pw', true)}@example.com:8388#US`,
    'vmess://' + b64(JSON.stringify({ps:'SG', add:'example.com', port:443, id:uuid, net:'tcp'}))
  ].join('\n');
  const config = convert(nodes, template);
  assert.deepEqual(config.proxies.map(p => p.type), ['vless','hysteria2','tuic','ss','vmess']);
  assert.equal(new Set(config.proxies.map(p => p.name)).size, 5);
  assert.ok(config['proxy-groups'][0].proxies.includes('节点 · SG'));
});

test('VLESS Reality share links with headerType, spx and gRPC extras', () => {
  const [p] = parseNodes(`vless://${uuid}@example.com:443?encryption=none&flow=xtls-rprx-vision&security=reality&sni=example.com&fp=chrome&pbk=KEY&sid=ab&spx=%2F&type=tcp&headerType=none#R`);
  assert.deepEqual(p, {name:'节点 · R', type:'vless', server:'example.com', port:443, uuid, udp:true, tls:true, servername:'example.com',
    'client-fingerprint':'chrome', 'reality-opts':{'public-key':'KEY', 'short-id':'ab'}, flow:'xtls-rprx-vision', network:'tcp'});
  const [g] = parseNodes(`vless://${uuid}@example.com:443?security=tls&type=grpc&serviceName=svc&mode=multi&authority=example.com#G`);
  assert.deepEqual(g['grpc-opts'], {'grpc-service-name':'svc'});
  assert.throws(() => parseNodes(`vless://${uuid}@example.com:443?type=tcp&headerType=http`), /暂不支持传输 tcp\/http/);
});

test('VLESS XHTTP', () => {
  const [p] = parseNodes(`vless://${uuid}@cdn.example.com:443?encryption=none&security=tls&sni=cdn.example.com&fp=chrome&alpn=h2&type=xhttp&host=cdn.example.com&path=%2Fxh&mode=packet-up#X`);
  assert.deepEqual(p, {name:'节点 · X', type:'vless', server:'cdn.example.com', port:443, uuid, udp:true, tls:true, servername:'cdn.example.com',
    'client-fingerprint':'chrome', alpn:['h2'], network:'xhttp', 'xhttp-opts':{path:'/xh', host:'cdn.example.com', mode:'packet-up'}});
  const [auto] = parseNodes(`vless://${uuid}@example.com:443?security=tls&type=xhttp&mode=auto`);
  assert.deepEqual(auto['xhttp-opts'], {path:'/'});
  assert.throws(() => parseNodes(`vless://${uuid}@example.com:443?security=tls&type=xhttp&mode=bogus`), /XHTTP 模式/);
  assert.throws(() => parseNodes(`trojan://pw@example.com:443?type=xhttp`), /暂不支持传输 xhttp/);
});

test('node names split from and join back into links', async () => {
  const {splitNodeName, joinNodeName, duplicateNames} = await import('../public/nodes.js');
  const vless = `vless://${uuid}@example.com:443?security=tls`;
  assert.deepEqual(splitNodeName(`${vless}#%E9%A6%99%E6%B8%AF%201`), {name:'香港 1', link:vless});
  assert.deepEqual(splitNodeName(vless), {name:'', link:vless});
  for (const name of ['香港 1', 'a#b', '100%', '']) {
    const line = joinNodeName(name, vless);
    assert.deepEqual(splitNodeName(line), {name, link:vless});
    assert.equal(parseNodes(line)[0].name, `节点 · ${name || 'vless-1'}`);
  }
  assert.equal(joinNodeName('香港', vless), `${vless}#香港`);
  const ss = `ss://${b64('aes-256-gcm:pw')}@example.com:8388`;
  assert.equal(parseNodes(joinNodeName('a#b c', ss))[0].name, '节点 · a#b c');
  // VMess: ps is the name until a fragment overrides it; an empty fragment means automatic.
  const vmess = 'vmess://' + b64(JSON.stringify({ps:'旧名', add:'example.com', port:'443', id:uuid}));
  assert.deepEqual(splitNodeName(vmess), {name:'旧名', link:vmess});
  assert.equal(parseNodes(joinNodeName('新名', vmess))[0].name, '节点 · 新名');
  assert.equal(parseNodes(joinNodeName('', vmess))[0].name, '节点 · vmess-1');
  assert.equal(parseNodes(vmess)[0].name, '节点 · 旧名');
  // Clashes ignore case, width and spacing, and include automatic names.
  assert.deepEqual(duplicateNames([{name:'HK', link:vless}, {name:'ｈｋ ', link:ss}, {name:'JP', link:ss}]), [[0, 1]]);
  assert.deepEqual(duplicateNames([{name:'', link:vless}, {name:'vless-1', link:ss}]), [[0, 1]]);
  assert.deepEqual(duplicateNames([{name:'', link:vless}, {name:'', link:vless}]), []);
  assert.throws(() => parseNodes(`${vless}#HK\n${vless}#hk`, 'zh', {unique:true}), /第 2 行：节点名称与第 1 行重复/);
  assert.throws(() => parseNodes(`${vless}#HK\n${vless}#HK`, 'en', {unique:true}), /Line 2: Node name duplicates line 1/);
  assert.equal(parseNodes(`${vless}#HK\n${vless}#HK`)[1].name, '节点 · HK (2)');
});

test('disabled nodes are saved but left out of the subscription', async () => {
  const {readNodeLine, writeNodeLine, duplicateNames} = await import('../public/nodes.js');
  const vless = `vless://${uuid}@example.com:443?security=tls`, hy2 = 'hysteria2://pw@example.com:443';
  assert.equal(writeNodeLine({enabled:false, name:'HK', link:vless}), `# ${vless}#HK`);
  assert.deepEqual(readNodeLine(`# ${vless}#HK`), {enabled:false, name:'HK', link:vless});
  assert.deepEqual(readNodeLine(`${vless}#HK`), {enabled:true, name:'HK', link:vless});
  assert.equal(writeNodeLine({enabled:false, name:'x', link:''}), '');
  // Automatic names and line numbers still count disabled lines.
  const nodes = parseNodes(`# ${vless}#HK\n${hy2}\n${vless}#HK`, 'zh', {unique:true});
  assert.deepEqual(nodes.map(p => p.name), ['节点 · hysteria2-2', '节点 · HK']);
  assert.throws(() => parseNodes(`${hy2}\n# vless://bad`), /第 2 行/);
  assert.throws(() => parseNodes(`# ${hy2}`), /请至少启用一个节点/);
  assert.throws(() => parseNodes(`# ${hy2}`, 'en'), /Enable at least one node/);
  assert.deepEqual(duplicateNames([{name:'HK', link:vless, enabled:false}, {name:'HK', link:hy2}]), []);
  const config = convert(`${hy2}#On\n# ${vless}#Off`, readFileSync(new URL('./fixtures/ACL4SSR_Online.ini', import.meta.url), 'utf8'));
  assert.deepEqual(config.proxies.map(p => p.name), ['节点 · On']);
  assert.ok(!JSON.stringify(config['proxy-groups']).includes('Off'));
});

test('CDN overrides preserve WebSocket identity per protocol and validate opted-in rows', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const vless = `vless://${id}@origin.example:8443?type=ws&security=tls&path=%2Fws`;
  const trojan = 'trojan://pass@origin.example:8443?type=ws';
  const vmess = 'vmess://' + btoa(JSON.stringify({id,add:'origin.example',port:443,net:'ws',tls:'tls',host:'host.example'}));
  const preferred = (link,address) => parseNodes(link,'en',{cdnAddresses:[address]})[0];
  const v = preferred(vless+'&sni=cert.example','[2001:db8::8]');
  assert.equal(v.server,'2001:db8::8');
  assert.equal(v.port,8443);
  assert.equal(v.servername,'cert.example');
  assert.deepEqual(v['ws-opts'],{path:'/ws',headers:{Host:'origin.example'}});
  const vm = preferred(vmess,'edge.example');
  assert.equal(vm.server,'edge.example');
  assert.equal(vm.servername,'host.example');
  assert.equal(vm['ws-opts'].headers.Host,'host.example');
  const tr = preferred(trojan+'&sni=cert.example','edge.example');
  assert.equal(tr['ws-opts'].headers.Host,'cert.example');
  assert.equal(preferred(trojan+'&host=route.example','203.0.113.10').sni,'origin.example');
  assert.equal(preferred(vless+'&host=route.example&sni=cert.example','edge.example')['ws-opts'].headers.Host,'route.example');
  for (const target of ['',false,123,'999.1.1.1','https://host.example','host.example:443','bad.example/path','[::gg]']) {
    assert.throws(()=>preferred(vless,target),/Line 1/);
  }
  for (const link of [vless.replace('type=ws','type=grpc'),vless.replace('tls','none'),vless.replace('tls','reality&pbk=test')]) {
    assert.throws(()=>preferred(link,'edge.example'),/TLS and WebSocket/);
  }
  const changes=[];
  assert.deepEqual(parseNodes('# '+vless+'\n'+trojan,'en',{cdnAddresses:['edge.example',null],onCdnOverride:c=>changes.push(c)}),parseNodes('# '+vless+'\n'+trojan));
  assert.deepEqual(changes,[]);
  assert.throws(()=>parseNodes(vless,'en',{cdnAddresses:[null,'edge.example']}),/do not match/);
});

test('VLESS XHTTP packet-up CDN override preserves the HTTP and TLS identities', () => {
  const base = `vless://${uuid}@origin.example:443?encryption=none&security=tls&alpn=h2&type=xhttp&path=%2Fupload&mode=packet-up`;
  for (const extra of ['', '&host=http.example', '&sni=tls.example', '&host=http.example&sni=tls.example']) {
    const link = base + extra;
    const mixed = [link.replace('vless:', 'vless\\:')+'#CDN', link+'#Direct'].join('\n');
    const [cdn,direct] = parseNodes(mixed,'en',{cdnAddresses:['203.0.113.10',null]});
    assert.deepEqual(direct,parseNodes(link+'#Direct')[0]);
    assert.deepEqual(cdn,{...direct,name:'节点 · CDN',server:'203.0.113.10',servername:direct.servername || 'origin.example'});
    assert.deepEqual(cdn.alpn,['h2']);
    assert.equal(cdn['xhttp-opts'].mode,'packet-up');
    assert.equal(cdn['xhttp-opts'].path,'/upload');
  }
  for (const security of ['none', 'reality&pbk=test']) {
    assert.throws(()=>parseNodes(base.replace('security=tls','security='+security),'en',{cdnAddresses:['edge.example']}),/CDN address/);
  }
});
