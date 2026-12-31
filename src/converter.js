import {adaptClient} from './clients.js';
import {parseNodes} from '../public/nodes.js';
import {composeTemplate} from './compose.js';
import {decodeTemplate} from '../public/templates.js';
export {parseNodes};

const ACL_BASE = 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/';
// Clash/Ruleset/GoogleFCM.list -> Ruleset-GoogleFCM. Stable for a given list.
export const providerKey = url => url.slice(ACL_BASE.length).replace(/\.list$/, '').replace(/[^\w.-]+/g, '-');

// template: the ACL4SSR base for the chosen size. Without templateId it is
// used exactly as given (an upstream file).
export function convert(nodes, template, templateId, {target, preferences, ...nodeOptions} = {}) {
  const options = templateId === undefined ? null : decodeTemplate(templateId);
  if (templateId !== undefined && !options) throw new Error('未知模板');
  const plan = composeTemplate(template, options);
  const proxies = parseNodes(nodes, 'zh', nodeOptions), groups = [], rules = [], providers = {};
  for (const {name,type,parts} of plan.groups) {
    if (!['select','url-test','fallback','load-balance'].includes(type)) throw new Error('模板包含不支持的分组');
    const group = {name, type, proxies: []};
    for (const part of parts) {
      if (part.startsWith('[]')) group.proxies.push(part.slice(2));
      else if (/^https?:/.test(part)) group.url = part;
      else if (/^\d+(,,\d+)?$/.test(part)) { const [interval,, tolerance] = part.split(','); group.interval = +interval; if (tolerance) group.tolerance = +tolerance; }
      else { const re = new RegExp(part); group.proxies.push(...proxies.filter(p => re.test(p.name)).map(p => p.name)); }
    }
    group.proxies = [...new Set(group.proxies)]; groups.push(group);
  }
  function provider(source) {
    if (!source.startsWith(ACL_BASE)) throw new Error('模板规则来源无效');
    // Leave path unset so clients cache by URL across subscriptions.
    const key = providerKey(source);
    providers[key] ??= {type:'http', behavior:'classical', format:'text', url:source, interval:86400};
    return key;
  }
  for (const {group, source, exclude} of plan.rulesets) {
    if (source === '[]FINAL') {
      rules.push('MATCH,' + group);
      continue;
    }
    let match = source.startsWith('[]') ? source.slice(2) : 'RULE-SET,' + provider(source);
    if (exclude) match = 'AND,((' + match + '),(NOT,((RULE-SET,' + provider(exclude) + '))))';
    rules.push(match + ',' + group);
  }
  if (!groups.length || !rules.length || !rules.at(-1).startsWith('MATCH,')) throw new Error('ACL4SSR 模板不完整');
  // Region/Netflix regex groups without matching nodes cannot be emitted empty.
  const removed = new Set();
  let changed = true;
  while (changed) {
    changed = false;
    for (const group of groups) {
      group.proxies = group.proxies.filter(name => !removed.has(name));
      if (!group.proxies.length && !removed.has(group.name)) { removed.add(group.name); changed = true; }
    }
  }
  const activeGroups = groups.filter(g => !removed.has(g.name));
  const policies = new Set(['DIRECT','REJECT', ...proxies.map(p => p.name), ...activeGroups.map(g => g.name)]);
  for (const g of activeGroups) for (const p of g.proxies) if (!policies.has(p)) throw new Error('模板引用未知分组');
  for (const rule of rules) if (!policies.has(rule.split(',').at(-1))) throw new Error('模板规则引用未知分组');
  const config = {mode:'rule', proxies, 'proxy-groups':activeGroups, 'rule-providers':providers, rules};
  if (target !== undefined) return adaptClient(config,target,preferences,options?.extras);
  return {'mixed-port':7890, 'allow-lan':false, mode:'rule', 'log-level':'info', ipv6:true, ...config};
}
