import {samples} from './samples.js';
import {matchesDomain} from './domains.js';

// TCP domain examples only. IP rules, client selections and DNS are unknown.
export function previewRoutes(config) {
  const groups = new Map(config['proxy-groups'].map(g => [g.name,g]));
  const rules = config.rules.map(rule => {
    const [type,value] = rule.split(',');
    const group = rule.slice(rule.lastIndexOf(',') + 1);
    // The compiler emits a positive provider and a whitelist exclusion for ads.
    const [include,exclude] = [...rule.matchAll(/RULE-SET,([^,)]+)/g)].map(m => m[1]);
    return {type,value,group,include,exclude};
  });
  return Object.entries(samples).map(([host,providers]) => {
    const hit = rules.find(({type,value,include,exclude}) => include
      ? providers.includes(include) && !providers.includes(exclude)
      : matchesDomain(host,type,value));
    if (!hit) return {host};
    const path = [hit.group];
    while (groups.has(path.at(-1))) {
      const g = groups.get(path.at(-1));
      if (g.type !== 'select' || path.includes(g.proxies[0])) break;
      path.push(g.proxies[0]);
    }
    const end = path.at(-1);
    if (!groups.has(end) && !['DIRECT','REJECT'].includes(end)) path.pop();
    return {host,rule:hit.include ?? hit.type,path,
      proxy:!['DIRECT','REJECT'].includes(end)};
  });
}
