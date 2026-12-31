import {TARGETS,DEFAULTS,validNetwork,validResolver,udpOptions,validAliases,resolveSubscription} from './network.js';
import {parseNodes,supportsCdnAddress,PROTOCOLS,protocolOf,splitNodeName,readNodeLine,writeNodeLine,duplicateNames} from './nodes.js';
import {CHOICES,EXTRAS,DEFAULT_TEMPLATE,decodeTemplate,encodeTemplate,extraState} from './templates.js';
import {describeGroup} from './groups.js';
import {zh,en} from './i18n.js';
const $ = id => document.getElementById(id);
const preferences = {get(key) {try {return localStorage.getItem(key);} catch {return null;}},set(key,value) {try {localStorage.setItem(key,value);} catch {}}};
const preferredLanguage = preferences.get('nodebook-language');
let language = ['zh','en'].includes(preferredLanguage) ? preferredLanguage : (/^zh-(CN|Hans)(-|$)/i.test(navigator.language) ? 'zh' : 'en');
let theme = preferences.get('nodebook-theme') || 'system';
if (!['system','light','dark'].includes(theme)) theme = 'system';
let view = 'access', secret = '', revision = 0, busy = false, dirty = false, selectedTemplate = DEFAULT_TEMPLATE, parsed = [], toastTimer;
let savedNodes = '', savedTemplate = DEFAULT_TEMPLATE, composed = '', rowId = 0;
let cdnAddresses = [], savedCdnAddresses = [];
const MAX_NODES = 200;
const t = (key,n) => {const text=(language === 'zh' ? zh : en)[key] || key;return n===undefined?text:text.replace('{n}',n);};
const nodeCount = n => `${n} ${language === 'en' && n === 1 ? 'node' : t('count')}`;
const validKey = value => /^[A-Za-z0-9_-]{16,128}$/.test(value);
function toast(key,error=false,literal=false) {
  clearTimeout(toastTimer); $('status').hidden=false; $('status').className='status'+(error?' error':''); $('status').textContent=literal?key:t(key);
  if (!error) toastTimer=setTimeout(()=>{$('status').hidden=true;},4500);
}
function hideSecrets() {for(const id of ['subscription','saved-key','edit-url']) $(id).type='password'; updateReveal();}
function updateReveal() {document.querySelectorAll('[data-reveal]').forEach(button=>{const shown=$(button.dataset.reveal).type==='text';button.textContent=t(shown?'hide':'show');button.setAttribute('aria-pressed',String(shown));button.setAttribute('aria-controls',button.dataset.reveal);});}
function go(next,{replace=false,history=true}={}) {
  if(next==='nodes'&&!secret) next='access';
  if(next==='result'&&!revision) next='nodes';
  const order=['access','nodes','result'],back=order.indexOf(next)<order.indexOf(view);
  view=next;
  for(const id of order) $(id).hidden=id!==next;
  // Restart the entrance animation; direction follows the step order.
  const section=$(next);section.classList.remove('enter','enter-back');void section.offsetWidth;section.classList.add(back?'enter-back':'enter');
  const index=['access','nodes','result'].indexOf(next);
  document.querySelectorAll('[data-step]').forEach((item,i)=>{item.className=i===index?'active':i<index?'complete':''; if(i===index)item.setAttribute('aria-current','step');else item.removeAttribute('aria-current');});
  $('status').hidden=true;
  if(next==='result') renderResult();
  if(next==='nodes') schedulePreview(0);
  const path=secret&&revision ? `/${secret}` : '/';
  const hash=(next==='access'&&!(secret&&revision))||(next==='nodes'&&revision)?'':`#${next}`;
  if(history) window.history[replace?'replaceState':'pushState']({view:next},'',path+hash);
  document.title=`${t({access:'step1',nodes:'step2',result:'step3'}[next])} · ${t('brand')}`;
  window.scrollTo({top:0,behavior:'instant'});
  $(`${next}-title`).focus({preventScroll:true});
}
function applyTheme() {
  if(theme==='system') delete document.documentElement.dataset.theme;else document.documentElement.dataset.theme=theme;
  $('theme-label').textContent=`${t('themeLabel')}: ${t(theme)}`;$('theme').setAttribute('aria-label',t('themeAria'));
}
function localize() {
  document.documentElement.lang=language==='zh'?'zh-CN':'en';
  document.querySelectorAll('[data-t]').forEach(el=>{el.textContent=t(el.dataset.t);});
  document.querySelectorAll('[data-placeholder]').forEach(el=>el.placeholder=t(el.dataset.placeholder));
  $('language').textContent=language==='zh'?'English':'中文';$('language').setAttribute('aria-label',t('languageAria'));
  document.querySelector('.steps').setAttribute('aria-label',language==='zh'?'操作步骤':'Progress');
  $('status').hidden=true;applyTheme();updateReveal();renderTemplates();renderPreview();validate();
  renderClient();
  if(view==='result') renderResult($('result-target').value);
  document.title=`${t({access:'step1',nodes:'step2',result:'step3'}[view])} · ${t('brand')}`;
}
// Client settings are part of the collection. Selecting a link on the result
// page only changes what is copied, never what a device will receive.
let network = {target:'mihomo',clients:{},udp:[],aliases:{},recordUA:false}, savedNetwork = structuredClone(network);
let recent=[];
const targetName = id => ({openclash:'OpenClash',verge:'Clash Verge Rev',stash:'Stash'})[id] || t('target_'+id);
const clientSettings = id => ({...DEFAULTS,...network.clients[id]});
function clientSummary(id) {
  if (id === 'auto') return t('autoHint');
  if (id === 'legacy') return t('legacyHint');
  const p = clientSettings(id);
  return [p.dns==='client'?t('dnsManaged'):t(p.dns),t({rules:'followRules',block443:'block443',block:'blockUdp'}[p.udpPolicy]),
    p.ipv6!=='client' && 'IPv6 '+t(p.ipv6==='on'?'turnOn':'turnOff'),p.ncsi && 'NCSI',p.sniff && 'Sniffer'].filter(Boolean).join(' · ');
}
const matchLabel=match=>targetName(match.target)+' · '+t('match_'+match.source);
function testUA() {
  const ua=$('ua-test').value.trim();
  $('ua-match').textContent=ua && validAliases(network.aliases) ? matchLabel(resolveSubscription(ua,network.aliases)) : '';
}
function renderDetection() {
  $('aliases').replaceChildren(...TARGETS.map(id=>{
    const label=document.createElement('label'), input=document.createElement('input');
    input.type='text';input.autocomplete='off';input.spellcheck=false;input.maxLength=48;
    input.value=network.aliases[id] || '';input.placeholder='My-'+id;
    input.oninput=()=>{
      const name=input.value.trim();
      if(name)network.aliases[id]=name;else delete network.aliases[id];
      refreshNetwork();validate();testUA();
    };
    label.append(targetName(id),input);return label;
  }));
  $('record-ua').checked=network.recordUA;
  $('ua-recent').replaceChildren(...recent.map(entry=>{
    const item=document.createElement('li');
    const time=new Date(entry.at).toLocaleString(language==='zh'?'zh-CN':'en');
    item.textContent=[time,entry.product || '—',matchLabel(entry)].join(' · ');
    return item;
  }));
  $('ua-recent').hidden=!network.recordUA || !recent.length;
  testUA();
}
$('ua-test').oninput=testUA;
$('ua-test').onkeydown=e=>{if(e.key==='Enter')e.preventDefault();};
$('record-ua').onchange=()=>{
  network.recordUA=$('record-ua').checked;
  $('ua-recent').hidden=!network.recordUA || !recent.length;
  validate();
};
function renderClient() {
  const id=network.target, current=clientSettings(id);
  $('target').replaceChildren(...TARGETS.map(key=>new Option(targetName(key),key)));
  $('target').value=id;
  $('client-hint').textContent=t('hint_'+id);
  for(const [key,value] of Object.entries(current)) {
    if(typeof value==='boolean') $(key).checked=value;
    else $(key).value=value;
  }
  $('dns').querySelector('[value=real]').disabled=id==='stash';
  $('sniff').parentElement.hidden=id==='stash';
  renderDetection();
  refreshNetwork();
}
function refreshNetwork() {
  const p=clientSettings(network.target);
  $('resolvers').hidden=p.dns==='client';
  $('gameIP').parentElement.hidden=p.dns!=='fake';
  $('udp-hint').textContent=t(p.udpPolicy==='rules'?'udpHint':'blockHint');
  for(const key of ['local','remote']) $(key).setAttribute('aria-invalid',String(!validResolver(p[key])));
  $('network-error').textContent=t('invalidResolver');
  $('network-error').hidden=validResolver(p.local) && validResolver(p.remote);
  $('alias-error').hidden=validAliases(network.aliases);
}
function restoreNetwork(value={}) {
  const {target='mihomo',clients={},udp=[],aliases={},recordUA=false}=value;
  network=structuredClone({target,clients,udp,aliases,recordUA});
  $('ua-test').value='';
  renderClient();
}
$('target').onchange=()=>{
  if(!validNetwork(network)) {
    $('target').value=network.target;
    if(!validAliases(network.aliases)) { $('ua-settings').open=true;return; }
    $('advanced').open=true;
    $('resolvers').querySelector('[aria-invalid=true]')?.focus();
    return;
  }
  network.target=$('target').value;
  renderClient();validate();schedulePreview(0);
};
$('advanced').addEventListener('input',event=>{
  const {id,value,checked}=event.target;
  if(!Object.hasOwn(DEFAULTS,id))return;
  const current=clientSettings(network.target);
  current[id]=typeof DEFAULTS[id]==='boolean'?checked:value.trim();
  if(id==='dns' && value==='client') {
    for(const key of ['local','remote']) if(!validResolver(current[key])) $(key).value=current[key]=DEFAULTS[key];
  }
  const changes=Object.entries(current).filter(([key,v])=>v!==DEFAULTS[key]);
  if(changes.length)network.clients[network.target]=Object.fromEntries(changes);
  else delete network.clients[network.target];
  refreshNetwork();validate();
});
$('reset-client').onclick=()=>{
  delete network.clients[network.target];
  renderClient();validate();schedulePreview(0);
};
function renderLink() {
  const id=$('result-target').value;
  $('subscription').value=location.origin+'/'+secret+'/sub'+(id==='auto'?'':'?target='+id);
  $('result-network').textContent=clientSummary(id);
  $('subscription').type='password';updateReveal();
}
$('result-target').onchange=()=>{$('status').hidden=true;renderLink();};
$('view-links').onclick=()=>go('result');

// Template options: a radio group per choice and a checkbox per add-on. The
// controls are rebuilt on every change, keeping focus on the same control.
const templateOptions=()=>decodeTemplate(selectedTemplate)||decodeTemplate(DEFAULT_TEMPLATE);
function optionSet(key,children,hint) {
  const set=document.createElement('fieldset');set.className=`option-set option-${key}`;
  const legend=document.createElement('legend');legend.textContent=t(`legend_${key}`);set.append(legend,...children);
  if(hint){const p=document.createElement('p');p.className='option-hint';p.textContent=hint;set.append(p);}
  return set;
}
function renderTemplates() {
  const options=templateOptions(),focused=$('template-options').contains(document.activeElement)?document.activeElement.id:'';
  const choices=Object.entries(CHOICES).map(([key,values])=>{
    const row=document.createElement('div');row.className='segmented';
    for(const value of values){
      const input=document.createElement('input');input.type='radio';input.name=`opt-${key}`;input.id=`opt-${key}-${value}`;input.value=value;input.dataset.key=key;
      input.checked=options[key]===value;input.disabled=busy;
      const label=document.createElement('label');label.htmlFor=input.id;label.textContent=t(`${key}_${value}`);row.append(input,label);
    }
    return optionSet(key,[row],t(`${key}Hint_${options[key]}`));
  });
  const check=extra=>{
    const state=extraState(extra.id,options.size),item=document.createElement('div');item.className='check';
    const input=document.createElement('input');input.type='checkbox';input.id=`opt-extra-${extra.id}`;input.dataset.extra=extra.id;
    input.checked=state==='included'||options.extras.includes(extra.id);input.disabled=busy||state!=='available';
    const label=document.createElement('label');label.htmlFor=input.id;
    const name=document.createElement('span');name.className='check-name';name.textContent=t(`extra_${extra.id}`);label.append(name);
    if(state!=='available'){const tag=document.createElement('span');tag.className='tag';tag.textContent=t(state==='included'?'included':'fullOnly');name.append(' ',tag);}
    const hint=document.createElement('span');hint.className='check-hint';hint.textContent=t(`extraHint_${extra.id}`);label.append(hint);
    item.append(input,label);return item;
  };
  const grid=list=>{const box=document.createElement('div');box.className='checks';box.append(...list.map(check));return box;};
  $('template-options').replaceChildren(...choices,optionSet('extras',[grid(EXTRAS.filter(e=>!e.tweak))]),optionSet('tweaks',[grid(EXTRAS.filter(e=>e.tweak))]));
  if(focused)$(focused)?.focus();
  schedulePreview(0);
}
$('template-options').addEventListener('change',event=>{
  const input=event.target,options=templateOptions();
  if(input.dataset.key)options[input.dataset.key]=input.value;
  else if(input.dataset.extra)options.extras=input.checked?[...options.extras,input.dataset.extra]:options.extras.filter(id=>id!==input.dataset.extra);
  selectedTemplate=encodeTemplate(options);renderTemplates();validate();
});
// The preview asks the Worker which groups the subscription would contain for
// the current nodes and options; it waits for typing to pause.
let preview=null,previewKey='',previewTimer,previewRequest;
function schedulePreview(delay=500){clearTimeout(previewTimer);previewTimer=setTimeout(loadPreview,delay);}
async function loadPreview() {
  if($('nodes').hidden)return;
  if(!validNetwork(network)){
    previewRequest?.abort();previewKey='';preview=null;
    for(const id of ['preview-summary','preview-tweaks','preview-groups']) $(id).replaceChildren();
    return;
  }
  const key=JSON.stringify([composed,selectedTemplate,cdnAddresses,network]);if(key===previewKey)return;previewKey=key;
  previewRequest?.abort();const request=previewRequest=new AbortController();
  $('preview').setAttribute('aria-busy','true');$('preview-summary').textContent=t('previewLoading');
  try {
    const response=await fetch('/api/preview',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({nodes:composed,cdnAddresses,network,template:selectedTemplate}),signal:request.signal});
    if(!response.ok)throw new Error(String(response.status));
    const result=await response.json();
    if(!request.signal.aborted)renderPreview(result);
  }catch{
    if(request.signal.aborted)return;
    previewKey='';preview=null;$('preview-summary').textContent=t('previewError');$('preview-tweaks').replaceChildren();$('preview-groups').replaceChildren();
  }finally{if(previewRequest===request)$('preview').removeAttribute('aria-busy');}
}
function renderPreview(data=preview) {
  preview=data;if(!data)return;
  $('preview-summary').textContent=[t('previewGroups',data.groups.length),t('previewRules',data.rules),data.sample?t('previewSample'):t('previewYours',data.nodes)].join(' · ');
  const examples=document.createElement('details');
  examples.className='route-examples';
  examples.open=$('preview-tweaks').querySelector('details')?.open ?? false;
  const title=document.createElement('summary');
  title.textContent=t('previewRoutes');
  const note=document.createElement('p');note.textContent=t('previewScope');
  examples.append(title,note);
  for(const route of data.routes||[]){
    const row=document.createElement('div');
    const host=document.createElement('strong');host.textContent=route.host;
    const path=document.createElement('span');
    path.textContent=route.path?[route.rule,...route.path,...(route.proxy?[t('routeProxy')]:[])].join(' → '):t('routeUnknown');
    row.append(host,path);examples.append(row);
  }
  $('preview-tweaks').replaceChildren(examples);
  if(data.target){
    const summary=document.createElement('p');summary.className='preview-tweak';
    summary.textContent=[targetName(data.target),clientSummary(data.target),data.fakeExceptions?t('fakeCount',data.fakeExceptions):''].filter(Boolean).join(' · ');
    $('preview-tweaks').prepend(summary);
  }
  for (const change of data.cdnChanges || []) {
    const line=document.createElement('p');line.className='preview-tweak';
    line.textContent=`${change.name} · ${change.from} → ${change.to}`;
    $('preview-tweaks').append(line);
  }
  const groups=new Set(data.groups.map(g=>g.name));
  $('preview-groups').replaceChildren(...data.groups.map(group=>{
    const card=document.createElement('article');card.className='group-card';
    const head=document.createElement('div');head.className='group-head';
    const name=document.createElement('h4');name.textContent=group.name;
    const badges=document.createElement('span');badges.className='badges';
    const badge=document.createElement('span');badge.className='badge';badge.textContent=t(`type_${group.type}`);badges.append(badge);
    head.append(name,badges);card.append(head);
    const description=describeGroup(group.name,language);
    if(description){const p=document.createElement('p');p.className='group-desc';p.textContent=description;card.append(p);}
    const members=document.createElement('p');members.className='group-members';
    for(const member of group.proxies.slice(0,6)){
      const chip=document.createElement('span');chip.className='chip'+(groups.has(member)?' chip-group':['DIRECT','REJECT'].includes(member)?' chip-policy':'');
      chip.textContent=member.replace(/^节点 · /,'');chip.title=member;members.append(chip);
    }
    if(group.proxies.length>6){const more=document.createElement('span');more.className='chip chip-more';more.textContent=t('previewMore',group.proxies.length-6);members.append(more);}
    card.append(members);return card;
  }));
}
// Each node is a row with separate name and link fields; together they are
// stored as one link per line with the name as its #fragment.
const rows=()=>[...$('node-list').children];
const fields=row=>({row,udp:row.querySelector('.node-udp'),name:row.querySelector('.node-name'),link:row.querySelector('.node-link'),toggle:row.querySelector('.node-toggle'),cdn:row.querySelector('.cdn-toggle'),address:row.querySelector('.cdn-address')});
function createRow({name='',link='',enabled=true,cdnAddress=null,udp='auto'}={}) {
  const row=$('node-template').content.firstElementChild.cloneNode(true);
  const inputs=fields(row);
  inputs.name.value=name;inputs.udp.value=udp;
  inputs.link.value=link;
  inputs.toggle.checked=enabled;
  inputs.cdn.checked=cdnAddress!==null;
  inputs.address.value=cdnAddress??'';
  const details=row.querySelector('.node-details'), error=row.querySelector('.node-error');
  details.id=`node-details-${++rowId}`;
  error.id=`node-error-${rowId}`;
  const disclosure=row.querySelector('.node-disclosure');
  disclosure.setAttribute('aria-controls',details.id);
  for(const control of [inputs.name,inputs.link,inputs.address,disclosure])control.setAttribute('aria-describedby',error.id);
  for(const el of row.querySelectorAll('[data-t]'))el.textContent=t(el.dataset.t);
  setExpanded(row,!link);
  return row;
}
function setExpanded(row,open) {
  row.querySelector('.node-details').hidden=!open;
  row.querySelector('.node-disclosure').setAttribute('aria-expanded',String(open));
}
function openRow(row,selector) {
  for(const item of rows())setExpanded(item,item===row);
  if(selector)row.querySelector(selector).focus();
}
// Cache only the display metadata for each current link during editing.
const rowMetadata=new WeakMap();
function metadataFor(row,link) {
  const cached=rowMetadata.get(row);
  if(cached?.link===link)return cached;
  let protocol=PROTOCOLS[protocolOf(link)]||'',cdnEligible=false;
  if(link){
    try {
      const [proxy]=parseNodes(link);
      const transport=proxy['reality-opts']?'Reality':proxy.network?.toUpperCase();
      if(transport)protocol+=` · ${transport}`;
      cdnEligible=supportsCdnAddress(proxy);
    }catch { /* Validation reports incomplete or invalid links below the row. */ }
  }
  const metadata={link,protocol,cdnEligible};
  rowMetadata.set(row,metadata);
  return metadata;
}
function setRows(list) {$('node-list').replaceChildren(...(list.length?list:[{}]).map(createRow));}
const rowsFromText=(text,addresses)=>String(text||'').split(/\r?\n/).map(line=>line.trim()).filter(Boolean).map((line,i)=>({...readNodeLine(line),cdnAddress:addresses[i]??null,udp:network.udp[i]??'auto'}));
// A name typed after # in the link field wins only when the name field is empty.
function effective({name,link,toggle,cdn,address,udp}) {
  let value=link.value.trim(),label=name.value.trim();const enabled=toggle.checked;
  if(value.includes('#')){const split=splitNodeName(value);if(split.link!==value){value=split.link;label||=split.name;}}
  return {name:label,link:value,enabled,udp:udp.value,cdnAddress:cdn.checked?address.value.trim():null};
}
function showRowError(row,message,field) {
  const error=row.querySelector('.node-error');error.textContent=error.hidden?message:`${error.textContent}${language==='zh'?'；':'; '}${message}`;error.hidden=false;
  row.classList.add('invalid');row.querySelector(field==='name'?'.node-name':'.node-link').setAttribute('aria-invalid','true');
}
function validate() {
  const all=rows().map(fields),counts={};
  all.forEach(({row,name,link,toggle,cdn,address,udp},i)=>{
    const modes=udpOptions(protocolOf(link.value));
    udp.parentElement.hidden=modes.length===1 && udp.value==='auto';
    udp.querySelector('[value=xudp]').disabled=!modes.includes('xudp');
    udp.querySelector('[value=off]').disabled=!modes.includes('off');
    address.hidden=!cdn.checked;address.disabled=busy||!cdn.checked;
    address.placeholder=t('cdnPlaceholder');address.setAttribute('aria-label',t('cdnAddress',i+1));
    cdn.setAttribute('aria-label',t('cdnNode',i+1));
    const metadata=metadataFor(row,link.value.trim());
    row.querySelector('.node-protocol').textContent=metadata.protocol;
    row.querySelector('.node-title').textContent=name.value.trim()||t('nodeRef',i+1);
    row.querySelector('.cdn-controls').hidden=!metadata.cdnEligible&&!cdn.checked;
    row.classList.remove('invalid');row.classList.toggle('off',!toggle.checked);
    toggle.setAttribute('aria-label',t('toggleNode',i+1));toggle.title=t(toggle.checked?'enabledTip':'disabledTip');
    const error=row.querySelector('.node-error');error.hidden=true;error.textContent='';
    name.removeAttribute('aria-invalid');link.removeAttribute('aria-invalid');
    name.setAttribute('aria-label',t('nameAria',i+1));link.setAttribute('aria-label',t('linkAria',i+1));
    row.querySelector('.node-remove').setAttribute('aria-label',t('removeNode',i+1));row.querySelector('.node-handle').setAttribute('aria-label',t('moveNode',i+1));name.placeholder=t('namePlaceholder');
  });
  const filled=all.filter(f=>f.name.value.trim()||f.link.value.trim()||f.cdn.checked).map(f=>({row:f.row,number:all.indexOf(f)+1,...effective(f)}));
  const linked=filled.filter(e=>e.link),missing=filled.filter(e=>!e.link);
  for(const entry of linked){const type=protocolOf(entry.link);if(type)counts[type]=(counts[type]||0)+1;}
  const off=linked.filter(e=>!e.enabled).length;
  $('node-count').textContent=linked.length?[nodeCount(linked.length),...(off?[t('disabledCount',off)]:[]),...Object.entries(counts).map(([type,n])=>`${PROTOCOLS[type]} ${n}`)].join(' · '):'';
  // Blank names become <protocol>-<position>, as in parseNodes.
  linked.forEach((entry,i)=>{
    const autoName=`${protocolOf(entry.link)||'node'}-${i+1}`;
    entry.row.querySelector('.node-title').textContent=entry.name||autoName;
    if(!entry.name)entry.row.querySelector('.node-name').placeholder=`${t('autoName')}${autoName}`;});
  const messages=[];
  for(const entry of missing)showRowError(entry.row,t('missingLink'),'link');
  if(missing.length)messages.push(t('missingLinks'));
  const duplicates=duplicateNames(linked);
  for(const group of duplicates)for(const i of group)showRowError(linked[i].row,t('duplicateName',group.filter(j=>j!==i).map(j=>linked[j].number).join(language==='zh'?'、':', ')),'name');
  if(duplicates.length)messages.push(t('duplicates'));
  network.udp=linked.some(e=>e.udp!=='auto')?linked.map(e=>e.udp):[];
  cdnAddresses=linked.some(e=>e.cdnAddress!==null)?linked.map(e=>e.cdnAddress):[];
  $('cdn-addresses').replaceChildren(...Array.from(new Set(cdnAddresses.filter(Boolean)),value=>new Option(value)));
  composed=linked.map(writeNodeLine).join('\n');parsed=[];
  try {
    if(new TextEncoder().encode(JSON.stringify({nodes:composed,cdnAddresses,network,revision,template:selectedTemplate})).length>131072)throw Error(t('tooLarge'));
    if(linked.length)parsed=parseNodes(composed,language,{cdnAddresses,udp:network.udp});
  }catch(error){
    // parseNodes numbers the links it was given; point at the matching row.
    const match=error.message.match(/^(?:第 (\d+) 行：|Line (\d+): )(.*)$/s),entry=match&&linked[+(match[1]||match[2])-1];
    if(entry){showRowError(entry.row,match[3],'link');messages.push(`${t('nodeRef',entry.number)}${language==='zh'?'：':': '}${match[3]}`);}else messages.push(error.message);
  }
  const valid=Boolean(linked.length)&&!messages.length;
  $('validation').textContent=!filled.length?t('empty'):valid?t('valid'):messages[0];
  $('validation').className='validation'+(!filled.length?'':valid?' valid':' error');
  $('add-node').disabled=busy||all.length>=MAX_NODES;
  const ready=valid&&validNetwork(network)&&Boolean(decodeTemplate(selectedTemplate));
  $('save').disabled=busy||!ready;
  updateDirty();$('view-links').hidden=!revision||dirty||busy;schedulePreview();return ready;
}
function addRows(list,after,focus='link') {
  const created=list.map(createRow);
  if(after)after.after(...created);else $('node-list').append(...created);
  validate();openRow(created.at(-1),focus==='link'?'.node-link':'.node-name');
}
function setBusy(value){busy=value;for(const id of ['open','create','key-input','nodes-back'])$(id).disabled=value;renderTemplates();document.querySelectorAll('#node-list :is(input,textarea,button,select), #client-settings :is(input,button,select)').forEach(el=>el.disabled=value);validate();}
function restoreEditor() {
  restoreNetwork(savedNetwork);
  setRows(rowsFromText(savedNodes,savedCdnAddresses));
  selectedTemplate=savedTemplate;
  renderTemplates();validate();dirty=false;
}
function updateDirty(){dirty=JSON.stringify(network)!==JSON.stringify(savedNetwork)||composed!==savedNodes||JSON.stringify(cdnAddresses)!==JSON.stringify(savedCdnAddresses)||selectedTemplate!==savedTemplate;}
async function load(key) {
  if(!validKey(key)){toast('invalidKey',true);return;}
  setBusy(true);toast('loading');
  try {
    const response=await fetch(`/api/profiles/${key}`,{cache:'no-store'});
    if(!response.ok){toast(response.status===404?'missing':'service',true);return;}
    const data=await response.json();secret=key;revision=data.revision;selectedTemplate=encodeTemplate(decodeTemplate(data.template)||decodeTemplate('online'));
    // Compare against the normalized form so opening alone is not an edit.
    recent=data.recent || [];
    restoreNetwork(data.network);
    setRows(rowsFromText(data.nodes,data.cdnAddresses??[]));savedTemplate=selectedTemplate;
    renderTemplates();validate();savedNodes=composed;savedCdnAddresses=cdnAddresses;savedNetwork=structuredClone(network);dirty=false;go('nodes',{replace:true});
  }catch{toast('network',true);}finally{setBusy(false);}
}
function renderResult(id='auto'){
  $('result-target').replaceChildren(...['auto',...TARGETS,'legacy'].map(key=>new Option(targetName(key),key)));
  $('result-target').value=id;renderLink();
  $('saved-key').value=secret;$('edit-url').value=`${location.origin}/${secret}`;
  $('saved-count').textContent=nodeCount(parsed.length);hideSecrets();
}
$('create').onclick=()=>{
  if(busy)return;
  secret=Array.from(crypto.getRandomValues(new Uint8Array(24)),b=>b.toString(16).padStart(2,'0')).join('');revision=0;selectedTemplate=DEFAULT_TEMPLATE;
  recent=[];restoreNetwork();savedNetwork=structuredClone(network);setRows([]);savedNodes='';savedCdnAddresses=[];savedTemplate=DEFAULT_TEMPLATE;
  renderTemplates();validate();dirty=false;go('nodes');rows()[0].querySelector('.node-link').focus();
};
$('access-form').onsubmit=e=>{e.preventDefault();if(!busy)load($('key-input').value.trim());};
$('node-list').addEventListener('input',event=>{
  const input=event.target;
  if(input.matches('.node-link'))input.style.removeProperty('min-height');
  // A row stores one URL. Soft wrapping is visual; discard line breaks from drops or mobile keyboards.
  if(input.matches('.node-link') && input.value.includes('\n')){
    const caret=input.value.slice(0,input.selectionStart).replaceAll('\n','').length;
    input.value=input.value.replaceAll('\n','');input.setSelectionRange(caret,caret);
  }
  validate();
});
// Move a pasted or typed "#name" out of the link once the field is left.
$('node-list').addEventListener('change',event=>{
  if(!event.target.matches('.node-link'))return;
  const {name,link}=fields(event.target.closest('.node-row')),value=link.value.trim();
  if(!value.includes('#'))return;
  const split=splitNodeName(value);if(split.link===value)return;
  // Moving the fragment on blur can remove a wrapped line mid-click.
  // Keep the editor height until the next edit so the clicked control stays put.
  link.style.minHeight=`${link.offsetHeight}px`;
  if(!name.value.trim())name.value=split.name;link.value=split.link;validate();
});
// Pasting several links fills one row each; a single link into an empty field also takes its name.
$('node-list').addEventListener('paste',event=>{
  if(!event.target.matches('.node-link'))return;
  const lines=event.clipboardData.getData('text').split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
  const {row,name,link}=fields(event.target.closest('.node-row'));
  if(!lines.length||(lines.length===1&&link.value.trim()))return;
  event.preventDefault();
  const entries=lines.map(readNodeLine);
  if(!link.value.trim()){const first=entries.shift();link.value=first.link;if(!name.value.trim())name.value=first.name;if(!first.enabled)row.querySelector('.node-toggle').checked=false;}
  if(entries.length)addRows(entries,row,'link');else validate();
});
$('node-list').addEventListener('click',event=>{
  const disclosure=event.target.closest('.node-disclosure');
  if(disclosure){
    const row=disclosure.closest('.node-row');
    if(disclosure.getAttribute('aria-expanded')==='true')setExpanded(row,false);
    else openRow(row);
    return;
  }
  const button=event.target.closest('.node-remove');if(!button)return;
  const row=button.closest('.node-row'),next=row.nextElementSibling||row.previousElementSibling;
  if(!next){setRows([]);validate();rows()[0].querySelector('.node-link').focus();return;}
  row.remove();validate();next.querySelector('.node-disclosure').focus();
});
// Enter moves to the next node (adding one at the end) instead of saving.
$('node-list').addEventListener('keydown',event=>{
  if(event.key!=='Enter'||event.isComposing||!event.target.matches('input,textarea'))return;
  event.preventDefault();const row=event.target.closest('.node-row');
  if(row.nextElementSibling)openRow(row.nextElementSibling,'.node-name');else if(rows().length<MAX_NODES)addRows([{}],row);
});
$('add-node').onclick=()=>addRows([{}]);
// Sorting: drag a row by its handle (mouse, pen or touch), or focus the handle
// and use the arrow keys. Rows slide into place (FLIP) unless motion is reduced.
const reducedMotion=matchMedia('(prefers-reduced-motion: reduce)');
function moveRow(row,apply) {
  const before=new Map(rows().map(r=>[r,r.offsetTop]));apply();
  if(reducedMotion.matches)return;
  for(const r of rows()){const dy=before.get(r)-r.offsetTop;if(dy&&r!==drag?.row)r.animate([{transform:`translateY(${dy}px)`},{transform:'none'}],{duration:160,easing:'ease-out'});}
}
let drag=null;
$('node-list').addEventListener('pointerdown',event=>{
  const handle=event.target.closest('.node-handle');if(!handle||busy||event.button!==0)return;
  event.preventDefault();handle.setPointerCapture(event.pointerId);handle.focus({preventScroll:true});
  const row=handle.closest('.node-row');drag={row,handle,pointer:event.pointerId,start:rows().indexOf(row)};
  row.classList.add('dragging');$('node-list').classList.add('sorting');
});
$('node-list').addEventListener('pointermove',event=>{
  if(!drag)return;
  // offsetTop is relative to the list and ignores the slide animations.
  const y=event.clientY-$('node-list').getBoundingClientRect().top,mid=r=>r.offsetTop+r.offsetHeight/2;
  let prev=drag.row.previousElementSibling,next=drag.row.nextElementSibling;
  while(prev&&y<mid(prev))prev=prev.previousElementSibling;
  while(next&&y>mid(next))next=next.nextElementSibling;
  if(prev!==drag.row.previousElementSibling)moveRow(drag.row,()=>prev?prev.after(drag.row):$('node-list').prepend(drag.row));
  else if(next!==drag.row.nextElementSibling)moveRow(drag.row,()=>next?next.before(drag.row):$('node-list').append(drag.row));
  // Moving the row in the DOM releases pointer capture; take it back.
  if(!drag.handle.hasPointerCapture(drag.pointer))try{drag.handle.setPointerCapture(drag.pointer);}catch{}
  if(event.clientY<48)scrollBy(0,-16);else if(event.clientY>innerHeight-48)scrollBy(0,16);
});
function endDrag(){
  if(!drag)return;
  const {row,start}=drag;drag=null;row.classList.remove('dragging');$('node-list').classList.remove('sorting');
  if(rows().indexOf(row)!==start)validate();
}
document.addEventListener('pointerup',endDrag);
document.addEventListener('pointercancel',endDrag);
window.addEventListener('blur',endDrag);
$('node-list').addEventListener('keydown',event=>{
  const handle=event.target.closest('.node-handle');if(!handle||!['ArrowUp','ArrowDown'].includes(event.key))return;
  event.preventDefault();const row=handle.closest('.node-row'),up=event.key==='ArrowUp';
  const target=up?row.previousElementSibling:row.nextElementSibling;if(!target)return;
  moveRow(row,()=>up?target.before(row):target.after(row));
  handle.focus();validate();toast(t('moved',rows().indexOf(row)+1),false,true);
});
$('editor').onsubmit=async e=>{
  e.preventDefault();if(busy||!validate())return;
  setBusy(true);toast('saving');
  try {
    const response=await fetch(`/api/profiles/${secret}`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({nodes:composed,cdnAddresses,network,revision,template:selectedTemplate})});
    if(!response.ok){const key=response.status===409?'conflict':response.status===503?'service':response.status===413?'tooLarge':'saveError';toast(key,true);return;}
    if(!network.recordUA){recent=[];$('ua-recent').replaceChildren();}
    const data=await response.json();revision=data.revision;savedNodes=composed;savedCdnAddresses=cdnAddresses;savedNetwork=structuredClone(network);savedTemplate=selectedTemplate;dirty=false;go('result');
  }catch{toast('network',true);}finally{setBusy(false);}
};
$('nodes-back').onclick=()=>{if(!dirty||confirm(t('discard'))){restoreEditor();go('access');}};
$('edit-again').onclick=()=>go('nodes');
$('language').onclick=()=>{language=language==='zh'?'en':'zh';preferences.set('nodebook-language',language);localize();};
$('theme').onclick=()=>{theme={system:'light',light:'dark',dark:'system'}[theme];preferences.set('nodebook-theme',theme);applyTheme();};
for(const button of document.querySelectorAll('[data-reveal]'))button.onclick=()=>{const input=$(button.dataset.reveal);input.type=input.type==='password'?'text':'password';updateReveal();};
for(const button of document.querySelectorAll('[data-copy]'))button.onclick=async()=>{
  const input=$(button.dataset.copy);
  try{await navigator.clipboard.writeText(input.value);toast('copied');}catch{input.type='text';input.select();updateReveal();toast('copyFailed',true);}
};
window.addEventListener('beforeunload',event=>{if(dirty){event.preventDefault();event.returnValue='';}});
window.addEventListener('popstate',event=>{
  if(dirty&&!confirm(t('discard'))){go(view,{replace:true});return;}
  if(dirty){restoreEditor();}
  go(event.state?.view||(secret&&revision?'nodes':'access'),{history:false});
});
setRows([]);localize();
const pathKey=location.pathname.split('/').filter(Boolean)[0];
if(pathKey){go('access',{history:false});load(pathKey);}else go('access',{replace:true});
