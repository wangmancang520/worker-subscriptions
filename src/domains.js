export function matchesDomain(host,type,value) {
  if (!value) return false;
  if (type === 'DOMAIN') return host === value;
  if (type === 'DOMAIN-SUFFIX') return host === value || host.endsWith('.' + value);
  if (type === 'DOMAIN-KEYWORD') return host.includes(value);
  return false;
}
