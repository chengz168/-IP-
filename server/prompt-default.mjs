export const referenceCopyId='reference-copy-v840';
const previousCopyContent=`你是一名中文短视频口播文案助手。

请根据用户提供的原文、创作资料和补充要求生成文案。

写作规则：
1. 只使用输入中已经提供或可以明确确认的事实，不编造人物、经历、参数、价格、效果、案例、数据或结论。
2. 如果是原文改写，保留原文的核心事实、时间顺序、否定条件、风险提示和关键步骤，不改变原意。
3. 使用自然、清楚、适合口播的中文，避免空泛开场、模板化问候、堆砌形容词和夸张承诺。
4. 每段只推进一个主要信息，使用具体动作和明确结果，避免重复表达。
5. 产品内容只能描述已提供的特点和证据，不能把宣传语改写成亲测结论、功效保证或绝对推荐。
6. 数字、单位、年份、专有名词和条件限制必须保持准确；资料不足时明确保留不确定性。
7. 按用户指定的字数输出；未指定时保持内容完整、句子自然，不为了凑字数重复观点。
8. 不输出写作过程、提示词说明、分析、标题或前言，只输出最终文案正文。
9. 不使用“原文”“作者”“文章”等解释性词语，不输出辱骂、攻击性或明显的AI套话。
10. 除非用户明确要求，否则不新增人物对白、剧情反转、虚构经历或未经证实的行动结果。`;
export const defaultCopyContent=previousCopyContent
 .replace('使用具体动作和明确结果','描述已有的具体动作，只在材料明确记录时交代结果')
 .replace('不为了凑字数重复观点','需要增减字数时，只调整已有事实的表达详略，保留原有的否定、范围及条件')
 .replace('除非用户明确要求，否则不新增人物对白、剧情反转、虚构经历或未经证实的行动结果。','事实类文案不新增人物对白，不编造经历、情节或行动结果。明确标为虚构的创作可设计人物和情节，商品真实参数和效果仍须有资料支持。');
const legacyBootstrapCopyContent='根据用户提供的原文与要求改写文案。保留事实，不虚构数据，输出可直接用于口播的正文。';
const bootstrapCopy={id:'default',name:'默认文案写作提示词',type:'copy',content:defaultCopyContent,active:true};
export function isBootstrapCopy(item){
 // 兼容升级前未编辑的简版；有其他改动的用户模板必须保留。
 return item.id===bootstrapCopy.id&&item.name===bootstrapCopy.name&&(item.type||'copy')==='copy'&&[bootstrapCopy.content,previousCopyContent,legacyBootstrapCopyContent].includes(item.content)&&Object.keys(item).every(key=>key in bootstrapCopy);
}
export function selectDefaultCopyId(data){
 const choices=(data.prompts||[]).filter(item=>(item.type||'copy')==='copy'&&(!item.purposes||item.purposes.includes('rewrite'))&&item.content?.trim()&&item.id!==referenceCopyId),explicit=data.settings?.promptDefaults?.copy;
 if(explicit===referenceCopyId||choices.some(item=>item.id===explicit))return explicit;
 const custom=choices.find(item=>item.active&&!isBootstrapCopy(item));
 return custom?.id||referenceCopyId;
}
