// 前后端共用分享文字解析，只识别唯一网址，不把短链识别当作采集成功。
export function shareLink(value,kind='video'){
 const label=kind==='profile'?'账号主页':'视频';
 if(typeof value!=='string'||value.length>10000)throw Error('分享文本为空或超过10000字');
 const matches=value.match(/https?:\/\/[^\s<>"'`\u3000-\u303f\uff00-\uffef]+/gi)||[];
 const links=[...new Set(matches.map(link=>link.replace(/[,.!?;:)\]}]+$/gu,'')))];
 if(links.length!==1)throw Error(links.length?`请只保留一个${label}分享链接`:`没有识别到HTTP或HTTPS${label}链接${kind==='profile'?'，请粘贴账号主页的完整分享文字或网址，抖音号不能代替链接':''}`);
 let url;try{url=new URL(links[0]);}catch{throw Error(`${label}分享链接无效`);}
 if(!url.hostname||url.username||url.password)throw Error(`${label}分享链接不能包含账号或密码`);
 url.hash='';
 if(kind!=='profile')assertVideoLink(url.href);
 return url.href;
}

function isHost(hostname,domain){return hostname===domain||hostname.endsWith('.'+domain);}

function assertVideoLink(href){
 const url=new URL(href),host=url.hostname.toLowerCase(),pathname=url.pathname.toLowerCase();
 const douyin=isHost(host,'douyin.com')||isHost(host,'iesdouyin.com');
 if(douyin&&!url.searchParams.has('modal_id')&&/^\/(?:share\/)?(?:user|profile)\//u.test(pathname))
  throw Error('这是抖音账号主页链接，请在“学习对标 → IP大脑”中使用；单条作品请粘贴作品分享链接');
 if((isHost(host,'jinritemai.com')||isHost(host,'douyin.com'))&&/^\/ecommerce\/trade\/detail(?:\/|$)/u.test(pathname))
  throw Error('这是商品详情链接，请在“商品宣传”中读取商品资料；单条视频请粘贴作品分享链接');
}

export function profileShareLink(value){
 const href=shareLink(value,'profile'),url=new URL(href);
 const douyin=['douyin.com','iesdouyin.com'].some(host=>url.hostname===host||url.hostname.endsWith('.'+host));
 if((isHost(url.hostname,'jinritemai.com')||isHost(url.hostname,'douyin.com'))&&/^\/ecommerce\/trade\/detail(?:\/|$)/u.test(url.pathname.toLowerCase()))
  throw Error('这是商品详情链接，请在“商品宣传”中读取商品资料；账号学习请粘贴账号主页链接');
 if(douyin&&(/^\/(?:share\/)?(?:video|note)\//u.test(url.pathname)||url.searchParams.has('modal_id')))
  throw Error('这是单条抖音作品链接，请在“提取文案”或“视频拆解”中使用；学习账号请粘贴账号主页分享链接');
 return href;
}

export const brainCollectionUnavailable='已识别账号分享链接，但主页采集服务尚未配置。请在“设置 → 模型设置”填写“账号主页文案采集接口”，或导入本地文案/视频样本；单条视频提取服务不能代替账号主页采集。';
