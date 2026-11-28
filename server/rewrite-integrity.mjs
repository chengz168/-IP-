// 只识别可复现的长句重复和正文截断迹象，不把格式检查当作语义质量认证。
export function rewriteIntegrityIssues(text,{finishReason,paragraphs,sourceText}={}){
 const value=String(text||'').trim(),issues=[];
 const complete=value=>/[。！？!?…][”’」』）)\]]*$/u.test(value.trim());
 if(finishReason==='length')issues.push('模型因输出长度限制结束，正文可能未完成，当前文案保留。');
 if(value&&!complete(value))issues.push('正文没有完整句末标点，可能在半句话中结束，请重新生成完整正文。');
 // 不能借后一段的句号掩盖前一字段的截断，结构化正文各段都须完成。
 if(Array.isArray(paragraphs))for(let i=0;i<paragraphs.length;i++)if(paragraphs[i].trim()&&!complete(paragraphs[i]))issues.push('第'+(i+1)+'段正文没有完整句末标点，可能在半句话中结束，请重新生成完整段落。');
 const clean=s=>s.replace(/[\s\p{P}\p{S}]/gu,''),body=clean(value),seen=new Set();let repeated=0;
 for(const sentence of value.split(/[。！？!?\n]+/u)){
  const key=clean(sentence);if(key.length<16)continue;
  if(seen.has(key))repeated+=key.length;seen.add(key);
 }
 if(repeated>=24&&repeated/Math.max(1,body.length)>=.12)issues.push('正文有大段重复句，不能通过重复内容凑足指定字数。');
 // 有限词面门禁只在提供来源时启用，不把常见安抚词或引语检查冒充完整事实审查。
 if(sourceText!==undefined){
  const source=String(sourceText);
  for(const phrase of ['不用担心','不必担心','放心','安心'])if(value.includes(phrase)&&!source.includes(phrase))issues.push('正文新增了来源没有的安抚或保证用语：'+phrase+'，不能据此强化原有结论。');
  for(const match of source.matchAll(/“([^”\n]+)”|「([^」\n]+)」|『([^』\n]+)』/gu))if(!value.includes(match[0]))issues.push('原有引语未原样保留引用标记与内容：'+match[0]+'，不能改成作者的新建议或确定结论。');
  const numeric=text=>new Set(text.match(/\d+(?:\.\d+)?(?:亿股|万股|亿元|万元|毫米|厘米|千米|千克|公斤|毫升|千瓦|小时|分钟|%|‰|斤|股|元|米|克|升|瓦|秒|天|年|[A-Za-z]+)?/gu)||[]);
  const before=numeric(source),after=numeric(value);
  for(const token of before)if(!after.has(token))issues.push('原有数字及相邻标识未原样保留：'+token+'。');
  for(const token of after)if(!before.has(token))issues.push('正文新增了来源没有的数字及相邻标识：'+token+'。');
 }
 return issues;
}
