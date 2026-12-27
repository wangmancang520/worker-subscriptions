// Shared by the editor and Worker. The editor's selected client only controls preview.
export const TARGETS = ['mihomo','openclash','verge','stash'];
const products = new Map([
  ['openclash','openclash'], ['open-clash','openclash'],
  ['clash-verge','verge'], ['clash-verge-rev','verge'], ['clashverge','verge'],
  ['clashvergerev','verge'], ['stash','stash'], ['stashcore','stash'],
  ['mihomo','mihomo'], ['clash.meta','mihomo'], ['clashmeta','mihomo']
]);
const productPattern = /^[a-z0-9][a-z0-9._-]{0,47}$/i;

export function validAliases(aliases) {
  if (!only(aliases,TARGETS)) return false;
  const names=Object.values(aliases);
  return names.every(name=>typeof name==='string' && productPattern.test(name))
    && new Set(names.map(name=>name.toLowerCase())).size===names.length;
}

// Match the first product only. A browser comment or trailing core name is
// not a reliable indication of which application requested the subscription.
export function resolveSubscription(ua, aliases={}, requested) {
  const name=(ua || '').trim().split(/[\/\s]/,1)[0];
  const product=productPattern.test(name) ? name : '';
  const key=product.toLowerCase();
  if (requested && requested!=='auto') return {product,target:requested,source:'explicit'};
  const custom=TARGETS.find(id=>aliases[id]?.toLowerCase()===key);
  if (custom) return {product,target:custom,source:'custom'};
  const target=products.get(key);
  return {product,target:target || 'legacy',source:target ? 'builtin' : 'fallback'};
}
export const DEFAULTS = {
  dns:'client', local:'223.5.5.5', remote:'https://1.1.1.1/dns-query',
  ipv6:'client', udpPolicy:'rules', sniff:false, ncsi:false, gameIP:false
};

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const only = (value, keys) => record(value) && Object.keys(value).every(key => keys.includes(key));

export function validResolver(value) {
  if (typeof value !== 'string' || value.length > 256) return false;
  // Plain IPv4 (including local resolvers), optionally with a port, or DoH.
  // Exclude credentials, fragments, query strings and core-specific directives.
  const plain = /^(\d{1,3}(?:\.\d{1,3}){3})(?::([1-9]\d{0,4}))?$/.exec(value);
  if (plain) return plain[1].split('.').every(s => +s <= 255 && String(+s) === s) && (!plain[2] || +plain[2] <= 65535);
  if (!/^https:\/\/[A-Za-z0-9.-]+(?::[1-9]\d{0,4})?\/[A-Za-z0-9._~/-]+$/.test(value)) return false;
  try {
    const {hostname} = new URL(value);
    return hostname.length <= 253 && hostname.includes('.') &&
      hostname.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
  } catch { return false; }
}

export function validClient(target, value) {
  if (!TARGETS.includes(target) || !only(value,Object.keys(DEFAULTS))) return false;
  const p = {...DEFAULTS,...value};
  return ['client','fake','real'].includes(p.dns) && ['client','on','off'].includes(p.ipv6)
    && ['rules','block443','block'].includes(p.udpPolicy)
    && [p.sniff,p.ncsi,p.gameIP].every(v => typeof v === 'boolean')
    && !(target === 'stash' && (p.dns === 'real' || p.sniff))
    && validResolver(p.local) && validResolver(p.remote);
}

export function validNetwork(value) {
  if (!only(value,['target','clients','udp','aliases','recordUA'])) return false;
  const {target='mihomo',clients={},udp=[],aliases={},recordUA=false} = value;
  return validAliases(aliases) && typeof recordUA==='boolean'
    && TARGETS.includes(target) && only(clients,TARGETS)
    && Object.entries(clients).every(([id,settings]) => validClient(id,settings))
    && Array.isArray(udp) && udp.length <= 200 && udp.every(v => ['auto','off','xudp'].includes(v));
}

export function udpOptions(type) {
  if (['vmess','vless'].includes(type)) return ['auto','off','xudp'];
  if (['ss','trojan'].includes(type)) return ['auto','off'];
  return ['auto'];
}
