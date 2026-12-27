import {TARGETS,validNetwork,resolveSubscription} from '../public/network.js';
import {convert, parseNodes} from './converter.js';
import {BASE_URLS,decodeTemplate,normalizeTemplate} from '../public/templates.js';
import {TWEAKS} from './tweaks.js';
const secureHeaders = {'Cache-Control':'no-store', 'Referrer-Policy':'no-referrer', 'X-Content-Type-Options':'nosniff', 'X-Frame-Options':'DENY', 'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"};
const json = (body, status = 200) => new Response(JSON.stringify(body), {status, headers:{...secureHeaders, 'Content-Type':'application/json; charset=utf-8'}});
const validSecret = s => /^[A-Za-z0-9_-]{16,128}$/.test(s);
async function hash(s) { return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map(b => b.toString(16).padStart(2,'0')).join(''); }
const templateCache = new Map();
// Fetches the ACL4SSR base template for a size; options are applied in convert.
async function baseTemplate(size) {
  const cachedTemplate = templateCache.get(size);
  if (cachedTemplate && Date.now() - cachedTemplate.time < 3600000) return cachedTemplate.text;
  const response = await fetch(BASE_URLS[size], {signal:AbortSignal.timeout(10000)});
  if (!response.ok) throw new Error('无法获取 ACL4SSR 模板，请稍后重试');
  const text = await response.text();
  if (text.length > 100000 || !text.includes('custom_proxy_group=')) throw new Error('ACL4SSR 模板异常');
  templateCache.set(size,{time:Date.now(), text}); return text;
}
// Same-origin JSON body of at most 128 KiB, or the error response to send.
async function readJson(request, url) {
  if (request.headers.get('Origin') !== url.origin) return {error:json({error:'仅允许同源保存'},403)};
  if (!request.headers.get('Content-Type')?.startsWith('application/json')) return {error:json({error:'需要 JSON'},415)};
  const reader = request.body?.getReader(); let size = 0; const chunks = [];
  if (!reader) return {error:json({error:'缺少内容'},400)};
  while (true) { const {done,value} = await reader.read(); if (done) break; size += value.byteLength; if (size > 131072) { await reader.cancel(); return {error:json({error:'节点内容超过 128 KiB'},413)}; } chunks.push(value); }
  const bytes = new Uint8Array(size); let offset = 0; for (const c of chunks) {bytes.set(c,offset); offset += c.length;}
  try { return {data:JSON.parse(new TextDecoder().decode(bytes))}; } catch { return {error:json({error:'无效 JSON'},400)}; }
}
// Shown in the preview when the editor has no valid enabled nodes yet.
const SAMPLE_NODES = ['HK 香港 01','JP 日本 01','US 美国 01','SG 新加坡 01','TW 台湾 01','KR 韩国 01']
  .map(name => `hysteria2://sample@example.com:443#${encodeURIComponent(name)}`).join('\n');
// Keep at most eight successful GETs. Append atomically without modifying the
// editor revision. A concurrent save (including opt-out) invalidates the write.
async function recordDownload(db,id,revision,match) {
  try {
    const entry=JSON.stringify({...match,at:new Date().toISOString()});
    await db.prepare(`UPDATE profiles SET recent = json_insert(
      CASE WHEN json_array_length(recent) >= 8 THEN json_remove(recent,'$[0]') ELSE recent END,
      '$[#]', json(?)) WHERE id = ? AND revision = ?`).bind(entry,id,revision).run();
  } catch {
    console.warn('Unable to update subscription history');
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url), parts = url.pathname.split('/').filter(Boolean);
    try {
      // Groups the subscription would contain for a template and the editor's nodes.
      if (parts[0] === 'api' && parts[1] === 'preview' && parts.length === 2) {
        if (request.method !== 'POST') return json({error:'不支持的方法'},405);
        const {data, error} = await readJson(request, url); if (error) return error;
        const options = decodeTemplate(data?.template);
        if (!options) return json({error:'未知模板'},400);
        const {network = {}} = data;
        if (!validNetwork(network)) return json({error:'客户端网络设置无效'},400);
        const {target,clients = {}} = network;
        let nodes = typeof data.nodes === 'string' ? data.nodes : '', sample = false;
        let cdnAddresses = data.cdnAddresses, udp = network.udp;
        try { parseNodes(nodes, 'zh', {cdnAddresses,udp}); } catch (e) {
          // Keep the existing sample preview for unfinished links. A bad override
          // on otherwise valid links should instead surface its own error.
          try { parseNodes(nodes); } catch { sample = true; }
          if (!sample) return json({error:e.message},400);
          nodes = SAMPLE_NODES;
          cdnAddresses = []; udp = [];
        }
        const cdnChanges = [];
        let config; try { config = convert(nodes, await baseTemplate(options.size), data.template, {cdnAddresses, udp, target, preferences:clients[target], onCdnOverride:change => cdnChanges.push(change)}); } catch { return json({error:'预览生成失败'},502); }
        return json({sample, cdnChanges, target, fakeExceptions:config.dns?.['fake-ip-filter']?.length ?? 0, nodes:config.proxies.length, rules:config.rules.length,
          tweaks:options.extras.filter(id => TWEAKS[id]).map(id => ({id, rules:TWEAKS[id].length})),
          groups:config['proxy-groups'].map(g => ({name:g.name, type:g.type, proxies:g.proxies}))});
      }
      if (parts[0] === 'api' && parts[1] === 'profiles' && parts.length === 3) {
        const secret = parts[2];
        if (!validSecret(secret)) return json({error:'暗号需为 16–128 位字母、数字、下划线或短横线'},400);
        const id = await hash(secret);
        if (request.method === 'GET') {
          const row = await env.DB.prepare('SELECT nodes, template, cdn_addresses, network, recent, revision, updated_at FROM profiles WHERE id = ?').bind(id).first();
          if (!row) return json({error:'未找到此暗号，可在此页面创建'},404);
          const {cdn_addresses, network, recent, ...profile} = row;
          return json({...profile, network:JSON.parse(network), recent:JSON.parse(recent).reverse(), cdnAddresses:JSON.parse(cdn_addresses)});
        }
        if (request.method !== 'PUT') return json({error:'不支持的方法'},405);
        const {data, error} = await readJson(request, url); if (error) return error;
        if (!data || !Number.isInteger(data.revision) || data.revision < 0) return json({error:'版本无效，请重新打开页面'},400);
        const needsPrevious = data.revision > 0 && (data.template === undefined || data.cdnAddresses === undefined || data.network === undefined);
        const previous = needsPrevious ? await env.DB.prepare('SELECT nodes, template, cdn_addresses, network FROM profiles WHERE id = ?').bind(id).first() : null;
        let cdnAddresses = data.cdnAddresses;
        if (cdnAddresses === undefined) {
          cdnAddresses = JSON.parse(previous?.cdn_addresses ?? '[]');
          // A client without per-row settings cannot safely reorder configured nodes.
          if (cdnAddresses.length && previous.nodes !== data.nodes) return json({error:'请刷新编辑器后再修改带优选地址的节点'},409);
        }
        const {network = JSON.parse(previous?.network ?? '{}')} = data;
        if (!validNetwork(network)) return json({error:'客户端网络设置无效'},400);
        if (data.network === undefined && network.udp?.length && previous.nodes !== data.nodes) return json({error:'请刷新编辑器后再修改带 UDP 设置的节点'},409);
        try { parseNodes(data.nodes, 'zh', {unique:true, cdnAddresses, udp:network.udp}); } catch(e) {return json({error:e.message},400);}
        const storedAddresses = JSON.stringify(cdnAddresses.some(value => value !== null) ? cdnAddresses : []);
        // Earlier template ids are accepted and stored in the current form.
        const selectedTemplate = normalizeTemplate(data.template ?? previous?.template ?? 'online');
        if (!selectedTemplate) return json({error:'未知模板'},400);
        const now = new Date().toISOString();
        const result = data.revision === 0
          ? await env.DB.prepare('INSERT INTO profiles (id,nodes,template,cdn_addresses,network,revision,updated_at) VALUES (?,?,?,?,?,1,?) ON CONFLICT(id) DO NOTHING').bind(id,data.nodes,selectedTemplate,storedAddresses,JSON.stringify(network),now).run()
          : await env.DB.prepare(`UPDATE profiles SET nodes = ?, template = ?, cdn_addresses = ?, network = ?,
              recent = CASE WHEN ? THEN recent ELSE '[]' END, revision = revision + 1, updated_at = ?
              WHERE id = ? AND revision = ?`).bind(data.nodes,selectedTemplate,storedAddresses,JSON.stringify(network),network.recordUA ? 1 : 0,now,id,data.revision).run();
        if (!result.meta.changes) return json({error:'此页面已在其他地方更新，请重新打开后再编辑'},409);
        return json({revision:data.revision + 1, updated_at:now});
      }
      if (parts.length === 2 && parts[1] === 'sub') {
        if (!['GET','HEAD'].includes(request.method)) return json({error:'不支持的方法'},405);
        if (!validSecret(parts[0])) return json({error:'订阅不存在'},404);
        const targets = url.searchParams.getAll('target'), [requested] = targets;
        if (targets.length && (targets.length !== 1 || ![...TARGETS,'auto','legacy'].includes(requested))) return json({error:'未知客户端'},400);
        const id=await hash(parts[0]);
        const row = await env.DB.prepare('SELECT nodes, template, cdn_addresses, network, revision FROM profiles WHERE id = ?').bind(id).first();
        if (!row) return json({error:'订阅不存在'},404);
        const options = decodeTemplate(row.template ?? 'online');
        const network = JSON.parse(row.network);
        const match=resolveSubscription(request.headers.get('User-Agent'),network.aliases,requested);
        const target=match.target==='legacy' ? undefined : match.target;
        let config;
        try {
          config = convert(row.nodes, await baseTemplate(options?.size), row.template ?? 'online', {
            cdnAddresses:JSON.parse(row.cdn_addresses), udp:target ? network.udp : undefined, target, preferences:network.clients?.[target]
          });
        } catch { return json({error:'配置生成失败，请检查节点或稍后重试 ACL4SSR 模板'},502); }
        if (network.recordUA && request.method==='GET') {
          const task=recordDownload(env.DB,id,row.revision,match);
          if (ctx?.waitUntil) ctx.waitUntil(task);
          else await task;
        }
        // JSON is valid YAML 1.2 and accepted by Mihomo's YAML configuration loader.
        return new Response(request.method === 'HEAD' ? null : JSON.stringify(config,null,2),{headers:{
          ...secureHeaders,'Content-Type':'text/yaml; charset=utf-8','Content-Disposition':'attachment; filename="subscription.yaml"',
          'profile-update-interval':'6','Vary':'User-Agent','X-Nodebook-Target':match.target,'X-Nodebook-Match':match.source
        }});
      }
      if (!['GET','HEAD'].includes(request.method)) return json({error:'不支持的方法'},405);
      const asset = ['/app.js','/style.css','/favicon.svg','/nodes.js','/network.js','/templates.js','/i18n.js','/groups.js'].includes(url.pathname);
      if (!asset && url.pathname !== '/' && !(parts.length === 1 && validSecret(parts[0]))) return json({error:'页面不存在'},404);
      const target = new URL(asset ? url.pathname : '/index.html',url.origin);
      const res = await env.ASSETS.fetch(new Request(target,{method:request.method}));
      const headers = new Headers(res.headers); for (const [k,v] of Object.entries(secureHeaders)) headers.set(k,v);
      return new Response(res.body,{status:res.status,headers});
    } catch { return json({error:'服务暂时不可用，请检查 D1 绑定和数据库迁移'},503); }
  }
};
