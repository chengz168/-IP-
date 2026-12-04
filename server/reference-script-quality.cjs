const crypto=require('node:crypto');

const hash=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const normalize=value=>String(value||'').normalize('NFKC').replace(/\s+/gu,'').toLowerCase();
const unknown=/(?:不确定|待核实|待确认|待核对|未核实|未确认|未经核实|尚未确认|无法确认|不能确认|尚不明确)/u;

function uncertainTranscriptTokens(text,analysis={}){
 const source=normalize(text);
 const explicit=Array.isArray(analysis.uncertainTranscriptTokens)?analysis.uncertainTranscriptTokens:[];
 const historical=[];
 for(const note of Array.isArray(analysis.uncertainties)?analysis.uncertainties:[]){
  if(typeof note!=='string'||!/转写|转录|识别|听错/u.test(note))continue;
  // 旧报告可找回成对标注中的原词，猜测的改法不能成为事实。
  for(const match of note.matchAll(/['"“「‘]([^'"”」’\r\n]{1,60})['"”」’]\s*(?:可能|疑似|也许|或许|应当|应该)(?:为|是|系|听成|识别为)\s*['"“「‘]/gu))historical.push(match[1]);
 }
 return [...new Set([...explicit,...historical].filter(token=>typeof token==='string').map(token=>token.trim()).filter(token=>token&&token.length<=60&&source.includes(normalize(token))))].slice(0,60);
}

function removeUncertainSegments(segments,tokens,separator){
 const normalized=segments.map(normalize),source=normalized.join(''),ranges=[];
 for(const token of tokens){
  const term=normalize(token);
  for(let index=source.indexOf(term);index>=0;index=source.indexOf(term,index+1))ranges.push([index,index+term.length]);
 }
 let start=0;
 return segments.filter((_,index)=>{
  const end=start+normalized[index].length;
  const keep=!ranges.some(([left,right])=>left<end&&right>start);
  start=end;
  return keep;
 }).join(separator).trim();
}

// 只输出固定的制作方法标签，不把模型观察中的商品实体、参数或效果复制为创作事实。
function portableStructure(analysis={}){
 const methods=[
  [/提问|问题|疑问/u,'用问题引入'],[/对比|比较/u,'用对比组织表达'],
  [/整体|全景|全貌/u,'先展示整体'],[/特写|局部|细节/u,'再展示局部细节'],
  [/步骤|分步|操作/u,'按步骤推进'],[/状态|前后|变化/u,'呈现可见状态变化'],
  [/总结|收束|结尾|承接/u,'结尾承接正文']
 ];
 const tags=value=>methods.filter(([pattern])=>pattern.test(String(value||''))).map(([,label])=>label);
 const sections=Array.isArray(analysis.sections)?analysis.sections:[];
 return {version:'portable-structure-v1',contentType:['spoken','music-visual','mixed','uncertain'].includes(analysis.contentType)?analysis.contentType:'uncertain',
  hook:{stage:'开场引入',basis:['transcript','visual','none'].includes(analysis.hook?.basis)?analysis.hook.basis:'none',methods:tags([analysis.hook?.kind,analysis.hook?.explanation].join(' '))},
  sections:sections.map((row,index)=>({order:index+1,stage:'内容展开',basis:['transcript','visual'].includes(row?.basis)?row.basis:'none',methods:tags([row?.label,row?.purpose].join(' '))})),
  ending:{stage:'结尾承接',basis:['transcript','visual','none'].includes(analysis.ending?.basis)?analysis.ending.basis:'none',methods:tags(analysis.ending?.explanation)},
  limitation:'这些标签只描述内容组织方法，不证明参考商品的实体、参数、功能、效果或完整动作。'};
}

function factBasis(report={},review=null){
 const original=typeof report.transcript?.text==='string'?report.transcript.text:'';
 const tokens=uncertainTranscriptTokens(original,report.analysis);
 const alignedSegments=Array.isArray(report.transcript?.segments)&&report.transcript.segments.length>1
  &&report.transcript.segments.every(row=>typeof row?.text==='string'&&row.text.trim())
  &&report.transcript.segments.map(row=>row.text).join('')===original
  ?report.transcript.segments.map(row=>row.text):[];
 const transcript=tokens.length
  ?(alignedSegments.length
   ?removeUncertainSegments(alignedSegments,tokens,'\n')
   :removeUncertainSegments(original.split(/(?<=[。！？!?；;\n])/u),tokens,''))
  :original;
 const facts=review?.facts?structuredClone(review.facts):[];
 const value={version:tokens.length?'reference-script-facts-v2':'reference-script-facts-v1',transcript,confirmedVisualFacts:facts,visualFactsReviewSha256:review?.reviewSha256||'',...(tokens.length?{uncertainTranscriptTokens:tokens}:{})};
 return {...value,sha256:hash(value)};
}

function hasFactBasis(basis){
 if(typeof basis?.transcript==='string'&&basis.transcript.trim())return true;
 const definite=value=>typeof value==='string'&&!!value.trim()&&!unknown.test(value);
 return Array.isArray(basis?.confirmedVisualFacts)&&basis.confirmedVisualFacts.some(fact=>definite(fact?.name)&&['color','structure','use'].some(field=>definite(fact[field])));
}

function assertFactBasis(basis){
 // 调用方只传入后端校验过的核对凭据，创作要求和模型观察不能替代事实依据。
 if(!hasFactBasis(basis))throw Error('参考尚无可用于创作的事实依据，请先在视频拆解中核对实体名称及至少一项颜色、结构或用途；全部填写“不确定”不能生成或选用创作稿。');
 return basis;
}

function scriptContext(report,review,{brief,targetWords}={}){
 const basis=factBasis(report,review);
 return {basis,user:{brief,referenceStructure:portableStructure(report.analysis),
  sourceTranscript:{text:basis.transcript,basis:'仅保留未标记识别疑点的转写语句。这些语句属于来源陈述，不是独立检验结论。疑似识别错误不得自行补全。'},
  confirmedVisualFacts:basis.confirmedVisualFacts,
  factPolicy:{allowedSources:['sourceTranscript.text','confirmedVisualFacts中明确且已核对的字段'],
   unverifiedVisualEvidence:report.visual?.status==='succeeded'&&!!report.visual.observations?.length,
   limitation:'参考结构、采样观察、分享标题和创作要求都不是商品参数或性能的核实凭据；未确认的材质、尺寸、功率、能源类型、工艺和功效只能明确写待核实或省略。核对字段中的“不确定”不提供事实依据。'},targetWords}};
}

const number='(?:\\d+(?:\\.\\d+)?|[零〇一二两三四五六七八九十百千万]+)';
const quantity=new RegExp(number+'\\s*(?:毫米|厘米|千瓦|千克|公斤|毫升|摄氏度|万元|毫米|mm\\b|cm\\b|kg\\b|kw\\b|ml\\b|伏特|安培|[米克升瓦元度%℃]|[wvlga]\\b)','giu');
const parts=new RegExp(number+'\\s*(?:个|只|枚|根|块|层|档|组|台)?\\s*(?:旋钮|炉头|火头|加热区|控制器|加热管|面板|刀片|电池|风扇|发动机|摄像头)','gu');
const performance=/(?:刮铲不留痕|不刮铲|不留痕|零刮痕|耐刮擦?|永不生锈|不生锈|耐腐蚀|食品级|医用级|商用级|安全无毒|无毒无害|零甲醛|抗菌|杀菌|抑菌|防水|防火|防爆|防烫|节能|省电|受热均匀|均匀受热|升温快|快速升温|一擦(?:即|就)净|无油烟|无烟|不起烟|不粘锅|不粘|不变形|不褪色|终身保修|永久保修|百分百|100\s*%|销量第一|行业第一|治愈|治疗)/gu;
const classifications=/(?:电扒炉|燃气扒炉|燃气炉|电磁炉|燃气加热|电热(?:式)?加热|脉冲点火|不锈钢|合金钢|钢化玻璃)/gu;

function statementAt(text,index,length){
 const before=text.slice(0,index),after=text.slice(index+length),punctuation=Math.max(...['。','！','？','!','?','；',';','，',',','\n'].map(mark=>before.lastIndexOf(mark)))+1;
 const turns=[...before.matchAll(/但是|不过|然而|可是|但|而|却/gu)],turn=turns.at(-1),left=Math.max(punctuation,turn?turn.index+turn[0].length:0);
 const right=after.search(/[。！？!?；;，,\n]|但是|不过|然而|可是|但|而|却/u);
 return {before:text.slice(left,index),after:right<0?after:after.slice(0,right)};
}

function isQualified(text,index,length){
 const context=statementAt(text,index,length),local=context.before+text.slice(index,index+length)+context.after;
 // 只识别当前分句，不能用别处一句“待核实”为整篇中的断言免责。
 if(unknown.test(local))return true;
 // 当前分句明确提出问题时不当作肯定断言，别处的反问不能为前面的断言免责。
 if(/是否|能否|是不是|有无|请问/u.test(local)||/^[^，,。！？!?；;\n]*[?？]/u.test(text.slice(index+length)))return true;
 // “粘不粘盆”是观察问题，只免除这个问题对应的“不粘”，其他性能断言照常检查。
 const matched=text.slice(index,index+length);
 if((matched==='不粘'||matched==='不粘锅')&&context.before.endsWith('粘'))return true;
 if(/(?:不能|不可|不得|不要|不应|尚不能|无法|不)\s*(?:直接)?\s*(?:宣称|断言|保证|承诺|认定|声称)/u.test(context.before))return true;
 if(/(?:不是|并非|不属于|不代表|并不|未能证明|不能证明|无法证明)\s*(?:具有|具备|属于)?\s*$/u.test(context.before))return true;
 // 镜头设计的否定边界不是对商品耐用性的宣传，例如“画面保持产品不变形”。
 if(/(?:不变形|不褪色)/u.test(text.slice(index,index+length))&&/(?:画面|生成|镜头|保持|不要|不得|禁止|避免)/u.test(context.before))return true;
 return false;
}

function claims(text){
 const normalized=String(text||'').normalize('NFKC'),result=[];
 for(const [type,pattern]of [['quantity',quantity],['quantity',parts],['performance',performance],['classification',classifications]]){
  pattern.lastIndex=0;
  for(const match of normalized.matchAll(pattern))if(!isQualified(normalized,match.index,match[0].length))result.push({type,claim:match[0],key:normalize(match[0]),index:match.index});
 }
 return result;
}

function sentenceAt(text,index){
 const before=text.slice(0,index),left=Math.max(...['。','！','？','!','?','；',';','\n'].map(mark=>before.lastIndexOf(mark)))+1;
 const rest=text.slice(left),end=rest.search(/[。！？!?；;\n]/u);
 return {text:end<0?rest:rest.slice(0,end+1),start:left};
}
function sentences(text){return String(text||'').normalize('NFKC').match(/[^。！？!?；;\n]+[。！？!?；;\n]?/gu)||[];}
function affirmative(value){
 if(unknown.test(value)||/[?？]|是否|能否|是不是|有无|请问|吗(?:[，,。.!！\s]|$)|据说|可能|也许|大概|假如|如果|若是|倘若/u.test(value))return false;
 // 性能名称中的否定字不等于否定该陈述；其余否定和条件来源保守排除。
 const rest=String(value).replace(/不锈钢|不生锈|不留痕|不刮铲|不粘锅|不粘|不变形|不褪色|不起烟|无毒无害|无油烟|无烟/gu,'');
 return !/不|未|没|并非|非[，,。.!！\s]|不能|不可|不得|禁止|避免|无法|尚无/u.test(rest);
}
function canonical(value){return normalize(value).replace(/[。！？!?；;：:"“”]/gu,'').replace(/^(?:原始介绍说|原文介绍|原文说明|原文说|已核对)/u,'');}
function subjectPrefix(value){
 const clause=String(value).split(/[，,]/u)[0],items=claims(clause);if(!items.length)return '';
 const first=Math.min(...items.map(row=>row.index)),prefix=clause.slice(0,first);
 const verb=prefix.search(/采用|使用|配备|安装|具有|拥有|具备|搭载|厚度|功率|尺寸|售价|材料|材质|(?:是|为|有)/u);
 return canonical(verb<0?prefix:prefix.slice(0,verb)).replace(/的$/u,'');
}
const genericSubject=/^(?:板面|面板|厚度|功率|尺寸|材料|材质|结构|产品|设备|商品|机器|炉子|扒炉|电扒炉|燃气扒炉)?$/u;
function explicitSubject(value){
 const subject=subjectPrefix(value);
 return subject&&!genericSubject.test(subject)&&!/(?:^|的)(?:它|其|这个|这款|这台|本款|该|那款|那台|另一|其他|上述|当前)/u.test(subject)?subject:'';
}
function supportsTranscript(item,text,basis){
 const target=sentenceAt(text,item.index).text,subject=explicitSubject(target);if(!subject)return false;
 // 保守复用同一完整肯定句，避免从不同来源句抽数字、性能后重新绑定主体。
 return sentences(basis?.transcript).some(source=>affirmative(source)&&explicitSubject(source)===subject&&canonical(source)===canonical(target));
}
function supportsFact(item,text,facts){
 const sentence=sentenceAt(text,item.index),local=statementAt(text,item.index,item.claim.length),clause=local.before+item.claim+local.after;
 const candidates=facts.filter(fact=>['name','color','structure','use'].some(field=>sentences(fact[field]).some(value=>affirmative(value)&&claims(value).some(row=>row.type===item.type&&row.key===item.key))));
 if(!candidates.length)return false;
 const sameProperty=fact=>{
  if(claims(fact.name).some(row=>row.type===item.type&&row.key===item.key)&&normalize(clause).includes(normalize(fact.name)))return true;
  const property=value=>canonical(value).replace(normalize(fact.name),'').replace(/^(?:采用|使用|配备|拥有|具备|搭载|有|的)/u,'');
  return ['color','structure','use'].some(field=>sentences(fact[field]).some(value=>affirmative(value)&&property(value)===property(clause)));
 };
 const namesIn=value=>facts.filter(fact=>normalize(value).includes(normalize(fact.name)));
 const named=namesIn(clause);
 if(named.length)return named.length===1&&candidates.includes(named[0])&&sameProperty(named[0]);
 const prefix=subjectPrefix(clause);
 // 当前分句出现其他主体时不能沿用前句的实体；代词和指代词也不自动当成核对凭据。
 if(prefix&&!genericSubject.test(prefix)||/它|其|这款|这台|该款|另一|其他|新设备|新产品/u.test(clause))return false;
 const preceding=text.slice(sentence.start,item.index-local.before.length),priorNames=namesIn(preceding);
 if(priorNames.length)return priorNames.length===1&&candidates.includes(priorNames[0])&&sameProperty(priorNames[0]);
 // 缺少本句实体绑定时保守拒绝，不能把唯一核对记录自动当成所有省略主语的对象。
 return false;
}

function assessScript(text,basis){
 const normalized=String(text||'').normalize('NFKC'),facts=(basis?.confirmedVisualFacts||[]).filter(fact=>typeof fact?.name==='string'&&fact.name.trim()&&affirmative(fact.name)),seen=new Set(),issues=[];
 for(const token of basis?.uncertainTranscriptTokens||[]){
  if(!normalize(normalized).includes(normalize(token)))continue;
  issues.push({type:'transcript-uncertain',claim:token,message:'“'+token+'”是待核对的原始转写，无法作为创作稿用词。'});
 }
 for(const item of claims(normalized)){
  const key=item.type+':'+item.key+':'+sentenceAt(normalized,item.index).start;
  if(supportsTranscript(item,normalized,basis)||supportsFact(item,normalized,facts)||seen.has(key))continue;seen.add(key);
  issues.push({type:item.type,claim:item.claim,message:'“'+item.claim+'”缺少同主体的肯定来源句或已核对实体事实，请保留原句主体、补充独立核对或明确标为待核实。'});
 }
 return {version:'reference-script-quality-v2',basisSha256:basis?.sha256||'',status:issues.length?'rejected':'checked',issues,
  limitation:'只检查列明的量化规格、性能和高风险分类；转写仅保守复用主体明确的完整肯定原句，核对事实按单个实体匹配。无法可靠对应主体或改写关系时要求核实，不能证明全部语义事实或成片质量已通过。',qualityAccepted:false};
}

function assertScriptQuality(text,basis){
 const quality=assessScript(text,basis);
 if(quality.issues.length){const error=Error((quality.issues.some(row=>row.type==='transcript-uncertain')?'创作稿含待核对的原始转写或未核实事实':'创作稿存在未核实的参数或性能')+'，未选用该结果：'+quality.issues.map(row=>row.claim).join('、'));error.evidence={scriptQuality:quality};throw error;}
 return quality;
}

module.exports={portableStructure,factBasis,hasFactBasis,assertFactBasis,scriptContext,assessScript,assertScriptQuality,uncertainTranscriptTokens};
