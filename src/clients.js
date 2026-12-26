import {DEFAULTS,validClient} from '../public/network.js';
import {TWEAKS} from './tweaks.js';

const NCSI = ['dns.msftncsi.com','www.msftncsi.com','ipv6.msftncsi.com','www.msftconnecttest.com','ipv6.msftconnecttest.com'];
const LAN = ['+.lan','+.local','+.home.arpa','localhost'];

function dnsConfig(config, settings, stash, extras) {
  const {dns,local,remote,ncsi,gameIP,ipv6} = settings;
  const games = extras.flatMap(id => TWEAKS[id] || []).map(rule => {
    const [type,domain] = rule.split(',');
    return type === 'DOMAIN-SUFFIX' ? '+.' + domain : domain;
  });
  const exceptions = [...LAN,...(ncsi ? NCSI : [])];
  const localDomains = ['+.cn',...exceptions,...games];
  if (config['rule-providers'].ChinaDomain) localDomains.push('rule-set:ChinaDomain');
  return {
    ...(!stash ? {enable:true,'enhanced-mode':dns === 'fake' ? 'fake-ip' : 'redir-host'} : {}),
    ...(ipv6 === 'client' ? {} : {ipv6:ipv6 === 'on'}),
    nameserver:[remote],
    'proxy-server-nameserver':[local],
    'nameserver-policy':Object.fromEntries(localDomains.map(domain => [domain,local])),
    ...(dns === 'fake' ? {'fake-ip-filter':[...exceptions,...(gameIP ? games : [])]} : {})
  };
}

function stashProxy(proxy) {
  const p = {...proxy};
  if (p.type === 'hysteria2') {
    p.auth = p.password;
    delete p.password;
    if (p.fingerprint) {
      p['server-cert-fingerprint'] = p.fingerprint;
      delete p.fingerprint;
    }
  }
  if (p.type === 'tuic' && p['congestion-controller'] === 'new_reno') p['congestion-controller'] = 'new-reno';
  return p;
}

// Only standalone Mihomo needs a listener. Apps own their TUN and LAN settings.
// The unqualified /sub keeps the old port, LAN and IPv6 defaults.
export function adaptClient(config, target, preferences = {}, extras = []) {
  if (!validClient(target,preferences)) throw new Error('客户端网络设置无效');
  const p = {...DEFAULTS,...preferences}, stash = target === 'stash';
  const result = {
    mode:config.mode,
    proxies:stash ? config.proxies.map(stashProxy) : config.proxies,
    'proxy-groups':config['proxy-groups'],
    'rule-providers':config['rule-providers'],
    rules:[...config.rules]
  };
  if (target === 'mihomo') result['mixed-port'] = 7890;
  if (p.ipv6 !== 'client') result.ipv6 = p.ipv6 === 'on';
  if (p.dns !== 'client') result.dns = dnsConfig(config,p,stash,extras);
  if (p.sniff) result.sniffer = {
    enable:true, 'override-destination':false,
    sniff:{HTTP:{ports:[80,8080]},TLS:{ports:[443,8443]},QUIC:{ports:[443,8443]}}
  };
  if (p.ncsi) result.rules.unshift(...NCSI.map(domain => 'DOMAIN,' + domain + ',DIRECT'));
  // Explicit rejects must also cover DIRECT exceptions and the final MATCH.
  if (p.udpPolicy === 'block443') result.rules.unshift('AND,((NETWORK,UDP),(DST-PORT,443)),REJECT');
  if (p.udpPolicy === 'block') result.rules.unshift('NETWORK,UDP,REJECT');
  return result;
}
