// Special optimizations: DIRECT rules placed ahead of every template rule, so
// they hold whatever the template's groups are switched to. They add no
// groups. Each one is an add-on in public/templates.js (EXTRAS, tweak: true).
// Limit suffix matches to dedicated domains: anything not listed keeps the template's routing.

// Steam sign-in and game downloads. Store (store/checkout.steampowered.com,
// steamstatic.com), community (steamcommunity.com, steam-chat.com) and
// workshop/user content (steamusercontent.com) are deliberately not listed.
const STEAM = [
  'DOMAIN,login.steampowered.com',           // web and client sign-in
  'DOMAIN,api.steampowered.com',             // Web API used by the client
  'DOMAIN-SUFFIX,cm.steampowered.com',       // connection managers
  'DOMAIN-SUFFIX,steamserver.net',           // connection managers
  'DOMAIN-SUFFIX,steamcontent.com',          // game content
  'DOMAIN,steampipe.akamaized.net',          // game content (Akamai)
  'DOMAIN,steampipe-kr.akamaized.net',
  'DOMAIN,steampipe-partner.akamaized.net',
  // Mainland download hosts from MetaCubeX game downloads @cn and ACL4SSR SteamCN.
  'DOMAIN,dl.steam.clngaa.com',
  'DOMAIN,dl.steam.ksyna.com',
  'DOMAIN,st.dl.eccdnx.com',
  'DOMAIN,st.dl.bscstorage.net',
  'DOMAIN,st.dl.pinyuncloud.com',
  'DOMAIN,steampipe.steamcontent.tnkjmec.com',
  'DOMAIN,trts.baishancdnx.cn',
  'DOMAIN,st-bak.viv.wanwang.space',
  'DOMAIN,cdn-ali.content.steamchina.com',
  'DOMAIN,cdn-ws.content.steamchina.com',
  'DOMAIN,cdn-qc.content.steamchina.com',
  'DOMAIN,xz.pphimalayanrt.com',
  'DOMAIN,lv.queniujq.cn',
  'DOMAIN,client-update.queniuqe.com'        // client updates (China CDN)
];

// Epic manifest services and downloads (khzw/my-clash-rules game_download.list).
// Leave account authentication and the store on the template's routes.
const EPIC = [
  'DOMAIN,artifact-delivery-service-public-prod.ol.epicgames.com',
  'DOMAIN,launcher-public-service-prod06.ol.epicgames.com',
  'DOMAIN,egdownload.fastly-edge.com',
  'DOMAIN,epicgames-download1-1251447533.file.myqcloud.com',
  'DOMAIN,epicgames-download1.akamaized.net',
  'DOMAIN-SUFFIX,epicgamescdn.com'
];

const direct = rules => rules.map(rule => `${rule},DIRECT`);
export const TWEAKS = {steam: direct(STEAM), epic: direct(EPIC)};

export function applyTweaks(config, options) {
  const rules = options.extras.flatMap(id => TWEAKS[id] || []);
  return rules.length ? {...config, rules: [...rules, ...config.rules]} : config;
}
