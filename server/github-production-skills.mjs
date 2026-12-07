// 只适配已核对许可的公开方法，不执行上游脚本，也不改变本产品输出契约。
export const githubProductionSkillsVersion='2026-12-02.1';
export const githubProductionSkillSources=[
 {id:'github-video-design',name:'Video Toolkit · 视频画面设计',repository:'digitalsamba/claude-code-video-toolkit',revision:'5430de721de2d162e0ee5c02e6d824d7e774c359',path:'.claude/skills/video-design/SKILL.md',license:'MIT'},
 {id:'github-ads-creative',name:'Claude Ads · 商品创意证据',repository:'AgriciDaniel/claude-ads',revision:'fc3908e786c318776df89a3a098333da377364be',path:'skills/ads-creative/SKILL.md',license:'MIT'},
 {id:'github-viral-short-form',name:'Vyral · 短视频留存结构',repository:'vyralcontent/content-skills',revision:'349e495d97029a3e6303a7510e3f39c73f36d8fe',path:'skills/viral-short-form/SKILL.md',license:'MIT'},
 {id:'github-viral-hooks',name:'Vyral · 开场钩子批量设计',repository:'vyralcontent/content-skills',revision:'349e495d97029a3e6303a7510e3f39c73f36d8fe',path:'skills/viral-hooks/SKILL.md',license:'MIT'},
 {id:'github-viral-tiktok',name:'Vyral · 平台适配与节奏',repository:'vyralcontent/content-skills',revision:'349e495d97029a3e6303a7510e3f39c73f36d8fe',path:'skills/viral-tiktok-content/SKILL.md',license:'MIT'},
 {id:'github-video-director',name:'Media Production · 视频导演与交付',repository:'salomonMuriel/media-production-skills',revision:'6ba42845c9d355776fb10091e47ee32e035509fc',path:'skills/video-director/SKILL.md',license:'MIT'}
].map(source=>({...source,url:'https://github.com/'+source.repository+'/blob/'+source.revision+'/'+source.path,usage:'公开方法的中文适配；不执行上游工具，不代表效果已验收。'}));
const make=(id,name,description,stages,typeIds,sourceId,rules,stageRules={})=>{
 const source=githubProductionSkillSources.find(item=>item.id===sourceId);
 return {id,name,description,stages,typeIds,sourceIds:[sourceId],rules,stageRules,execution:'prompt',version:githubProductionSkillsVersion,origin:{project:source.name,revision:source.revision,files:[source.path],usage:source.usage}};
};
const skills=[
 make('product-evidence-mapping','商品卖点与画面证据','让开场、卖点和演示对应同一商品资料，避免空泛推销。',['script','rewrite','shots'],['product'],'github-ads-creative',[
  '把每个商品特点对应到已提供详情、图片或真实演示：开场提出具体用途，中段说明一个有资料依据的特点，再用对应画面承接。资料不足就减少断言，不能编造性能、亲测、价格、优惠或销量。',
  '区分创意表达、画幅适配和真实投放效果；不能凭脚本好看声称转化率提升。图标只作信息辅助，不能替代商品实物或充当检测证明。'
 ],{shots:['逐镜写清本镜要让观众看懂的一个特点以及可见依据。整体、细节与使用动作按内容需要组合，不把相同商品图的不同缩放当成不同创意；没有正确参考素材时不可虚构演示结果。']}),
 make('visual-story-focus','叙事画面与单镜焦点','先定本段信息，再设计一个主要视觉主体，减少无意义装饰。',['shots','image'],[],'github-video-design',[
  '每镜只保留一个主要视觉焦点，构图服务当前台词或动作；相邻镜头延续已确认主体、空间和视觉基调。背景、光线和色彩变化必须有场景或叙事依据，不逐镜随机换风格。',
  '先决定画面让观众看懂什么，再选择整体、细节或动作景别；已有主体本身能够说明内容时，不增加无关装饰、悬浮图标或无依据的背景。精确文字与数字交给后期，不让生图模型绘制事实图表。'
 ],{image:['首帧只呈现本镜动作起点与必要环境；为人物、商品和后期字幕保留可用空间，避免主体被画幅边缘截断。不能为构图美化而改变真实商品形状、部件或开孔结构。']})
 ,
 make('short-form-retention','短视频留存结构','用开场、升级、兑现和收束组织短视频，适配口播、演示、教程、故事和纯画面内容。',['topic','script','rewrite','shots','video'],[], 'github-viral-short-form',[
  '把前1至3秒的承诺与后续兑现对应起来；先明确观众能看懂的结果，再安排升级、证据或动作，不承诺播放量或爆款。',
  '同一条短视频只保留一个主要目标；信息密度、镜头节奏和结尾动作服从实际时长，避免无依据的口号、空泛问候和拖延进入主题。'
 ],{topic:['至少给出多个差异化切入角度，不能只把同一句话改写成多个版本。'],script:['按开场—展开—兑现—收束组织台词或画面；每个承诺必须在后文得到对应信息或可见动作。'],shots:['前几秒先呈现当前镜头能兑现的主体、变化或问题；不靠跳剪伪造完成度。'],video:['动作从镜头开始就进入，保持一个清晰目标并在镜头结尾兑现，不新增与已批准设计无关的效果。']}),
 make('short-form-hooks','短视频开场钩子','批量设计视觉、口播和屏幕文字三层开场，服务不同题材的短视频首屏。',['topic','script','rewrite','shots'],[], 'github-viral-hooks',[
  '开场同时考虑可见画面、可说台词和后期文字三层；至少提供不同类型的切入角度，不能只改几个形容词。',
  '开场承诺必须能由本条内容兑现；不使用“你绝对想不到”等空泛夸张，也不把未提供的亲测、数据或经历写进钩子。'
 ],{shots:['首镜明确观众先看到什么、听到什么、读到什么；屏幕文字交后期叠加，生成画面不绘制事实文字。']}),
 make('platform-short-video','平台节奏适配','根据目标平台和画幅调整时长、字幕安全区、声音与节奏；平台规则变化时保留不确定性。',['script','rewrite','shots','video','subtitles','compose'],[], 'github-viral-tiktok',[
  '先读取用户指定平台、画幅和时长；没有指定时只给通用短视频规则，不把某个平台的经验冒充所有平台的硬性规定。',
  '把平台适配落实为可检查的时长、字幕安全区、声音和节奏要求；不承诺推荐、流量或转化结果，实时趋势需要单独核验。'
 ],{video:['只在当前适配器支持的时长和画幅内执行；提示词不能开启平台专属功能。'],subtitles:['字幕行长、位置和对比度按实际画幅检查，精确时间仍以真实音轨为准。'],compose:['导出规格和平台字段交付前复核，不能把文件写出成功当成平台发布成功。']}),
 make('video-director-pipeline','视频导演与交付','从简报、分镜、视觉、剪辑到复核组织完整短视频制作链路。',['shots','image','video','compose','review'],[], 'github-video-director',[
  '先确定本条视频的制作模式和交付目标，再让分镜、图片、视频、字幕与剪辑服务于同一视觉和叙事方向。',
  '复核要覆盖画面连续、节奏、字幕、声音、技术规格和平台裁切；方法建议不等于已经执行，必须以实际媒体检查结果为准。'
 ],{shots:['分镜要能指导实际拍摄或生成，明确主体、动作、镜头和交付画幅，不新增本项目没有的外部运行时。'],review:['把内容复核和技术复核分开记录，未实际看图、看视频或听音的项标记为未检查。']})
];
for(const skill of skills){
 if(['short-form-retention','short-form-hooks','platform-short-video','video-director-pipeline'].includes(skill.id)){
  skill.randomOnly=true;
  skill.randomGroup=skill.id==='short-form-hooks'?'hook':skill.id==='short-form-retention'?'retention':skill.id==='platform-short-video'?'platform':'direction';
 }
}
export function githubProductionSkillCatalog(){return structuredClone(skills);}
export function resolveGithubProductionSkills(stage,typeId,options={}){
 const selected=githubProductionSkillCatalog().filter(skill=>(options.includeRandom===true||!skill.randomOnly)&&skill.stages.includes(stage)&&(!skill.typeIds.length||skill.typeIds.includes(typeId)));
 return selected.map(skill=>({...skill,rules:[...skill.rules,...(skill.stageRules[stage]||[])]}));
}
