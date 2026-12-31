const LOGIN = [
  'DOMAIN,login.steampowered.com',           // web and client sign-in
  'DOMAIN,api.steampowered.com',             // Web API used by the client
  'DOMAIN-SUFFIX,cm.steampowered.com',       // connection managers
  'DOMAIN-SUFFIX,steamserver.net',           // connection managers
];
const DOWNLOAD = [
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
const EPIC = [
  'DOMAIN,artifact-delivery-service-public-prod.ol.epicgames.com',
  'DOMAIN,launcher-public-service-prod06.ol.epicgames.com',
  'DOMAIN,egdownload.fastly-edge.com',
  'DOMAIN,epicgames-download1-1251447533.file.myqcloud.com',
  'DOMAIN,epicgames-download1.akamaized.net',
  'DOMAIN-SUFFIX,epicgamescdn.com'
];

// Each platform owns its general provider and any more specific services.
// Only the latter are candidates for the optional real-IP filter.
export const PLATFORMS = {
  steam: {
    name:'🕹️ Steam', provider:'Ruleset/Steam.list',
    services:[
      {name:'🔑 Steam 登录', matches:LOGIN},
      {name:'📥 Steam 下载', matches:DOWNLOAD, provider:'Ruleset/SteamCN.list'}
    ]
  },
  epic: {
    name:'🕹️ Epic Games', provider:'Ruleset/Epic.list',
    services:[{name:'📥 Epic 下载', matches:EPIC}]
  }
};

export function gameDomains(extras) {
  return extras.flatMap(id => PLATFORMS[id]?.services ?? []).flatMap(service =>
    service.matches.map(match => {
      const [type, domain] = match.split(',');
      return type === 'DOMAIN-SUFFIX' ? '+.' + domain : domain;
    }));
}
