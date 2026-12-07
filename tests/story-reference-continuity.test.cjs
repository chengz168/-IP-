const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {StoryGenerator,referenceVideoPrompt,DEFAULT_CHECKPOINT,DEFAULT_H3,DEFAULT_REFERENCE_H3,REFERENCE_H3_LORA}=require('../server/story-generator.cjs');
const {StoryStudio}=require('../server/story-studio.cjs');
const {assetInput,hash}=require('../server/story-contract.cjs');

const definitions=[
 {id:'person',kind:'character',name:'小林',description:'成年男性，短黑发',prompt:'灰色翻领长袖衬衫，门襟有纽扣'},
 {id:'hall',kind:'scene',name:'玄关',description:'白色鞋柜，入口在画面左侧',prompt:'鞋柜台面右侧为道具预留位置，地面保持空置'},
 {id:'box',kind:'prop',name:'分格盒',description:'白色塑料收纳盒',prompt:'三个等宽格子，完整保留盒体，不增加盖子'}
];
function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'story-reference-continuity-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 // 假素材仅供隔离出口检查；不作真实图片或内容质量证据。
 const materials=definitions.map(a=>{const file=path.join(root,a.id+'.png');fs.writeFileSync(file,'隔离素材:'+a.id);return {id:a.id+'-image',type:'image',path:file};});
 const store={data:{settings:{provider:{storyImageProtocol:'comfy',storyVideoProtocol:'comfy-h3'}}},outputDir:()=>root,asset(id){const value=materials.find(a=>a.id===id);assert(value,'缺少测试素材：'+id);return value;}};
 const story={aspect:'9:16',style:'写实',instructions:'保持人物和道具一致',assets:structuredClone(definitions)};
 for(const a of story.assets){a.selectedImageId=a.id+'-image';a.images=[{id:a.selectedImageId,status:'ready',inputHash:hash(assetInput(story,a))}];}
 const references=StoryStudio.prototype.videoReferences.call({store},story,{assetIds:definitions.map(a=>a.id)});
 const generator=new StoryGenerator(store,{},{});
 generator.comfy.json=async()=>({
  ...Object.fromEntries(['MiniMaxH3SigmaShift','VAEDecodeAudio','CreateVideo','SaveVideo','BasicGuider','SamplerCustomAdvanced','RandomNoise','VAEDecode','LoadImage','KSampler','CLIPTextEncode','EmptyLatentImage','VAEEncode','SaveImage'].map(name=>[name,{}])),
  CheckpointLoaderSimple:{input:{required:{ckpt_name:[[DEFAULT_CHECKPOINT]]}}},
  UNETLoader:{input:{required:{unet_name:[[DEFAULT_REFERENCE_H3,DEFAULT_H3]]}}},
  CLIPLoader:{input:{required:{clip_name:[['qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors']],type:[['minimax']]}}},
  VAELoader:{input:{required:{vae_name:[['minimax_h3_video_vae_int8_convrot.safetensors','minimax_h3_audio_vae_fp32.safetensors']]}}},
  LoraLoaderModelOnly:{input:{required:{lora_name:[[REFERENCE_H3_LORA]]}}},
  KSamplerSelect:{input:{required:{sampler_name:[['res_multistep']]}}},BasicScheduler:{input:{required:{scheduler:[['simple']]}}},
  MiniMaxH3ReferenceToVideo:{input:{required:{ref_image_size:[['match']]},optional:{vae:['VAE'],audio_vae:['VAE'],ref_images:['COMFY_AUTOGROW_V3',{template:{prefix:'ref_image_',min:0,max:9}}]}}}
 });
 generator.probe=async()=>({streams:[{codec_type:'video',width:768,height:1344}]});
 const uploaded=[];
 generator.comfy.upload=async(_base,file)=>{
  const name=path.basename(file),sha256=crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  uploaded.push(name);
  return {subfolder:'test-refs',name,type:'input',sha256};
 };
 generator.preparePrimary=async ref=>ref.path;
 return {generator,references,story,uploaded};
}

test('已绑定人物、场景和道具的描述与独立提示词都进入H3实际提交图，顺序和本镜动作不变',async t=>{
 const f=fixture(t),before=JSON.stringify(f.story),action='小林从白色鞋柜台面右侧拿起分格盒，最后停在胸前，盒体保持水平';let submissions=0;
 f.generator.executeComfy=async remote=>{
  submissions++;const prompt=remote.graph['6'].inputs.prompt;
  for(const [index,a]of definitions.entries()){
   const line=prompt.split('\n').find(row=>row.startsWith('<Subject '+(index+1)+'>'));
   assert(line.includes(a.description),'H3丢失描述：'+a.id);
   assert(line.includes(a.prompt),'H3丢失提示词约束：'+a.id);
   assert(line.includes('from <Picture '+(index+1)+'>. Asset identity: '+a.name+'.'));
   assert.equal(remote.graph[String(17+index)].inputs.image,'test-refs/'+a.id+'.png');
  }
  assert(prompt.includes(action));assert(prompt.includes('不增加其他人物或道具'));
  assert.deepEqual(remote.usedStoryAssetIds,definitions.map(a=>a.id));
  assert.deepEqual(remote.references.map(a=>[a.description,a.prompt]),definitions.map(a=>[a.description,a.prompt]));
  return {id:'未验收候选',type:'video'};
 };
 await f.generator.video({prompt:action,instruction:'不增加其他人物或道具',aspect:'9:16',duration:5,referenceMode:'assets',references:f.references});
 assert.equal(submissions,1);assert.deepEqual(f.uploaded,['person.png','hall.png','box.png']);assert.equal(JSON.stringify(f.story),before);
});

test('SDXL仅上传主参考图，其余绑定的描述和提示词仍进入实际构图指令',async t=>{
 const f=fixture(t);let submissions=0;
 f.generator.executeComfy=async remote=>{
  submissions++;const prompt=remote.graph['2'].inputs.text;
  for(const a of definitions){assert(prompt.includes(a.description),'SDXL丢失描述：'+a.id);assert(prompt.includes(a.prompt),'SDXL丢失提示词约束：'+a.id);}
  assert.deepEqual(remote.usedReferenceAssetIds,['person-image']);
  assert.deepEqual(remote.unusedVisualReferenceAssetIds,['hall-image','box-image']);
  assert.equal(remote.referenceMode,'single-primary-img2img');
  return {id:'未验收构图候选',type:'image'};
 };
 await f.generator.image({prompt:'小林站在玄关鞋柜旁，双手自然垂落',aspect:'9:16',primaryReferenceAssetId:'person',references:f.references});
 assert.equal(submissions,1);assert.deepEqual(f.uploaded,['person.png']);
});

test('H3绑定兼容仅描述、仅提示词、相同文本与空白字段，不复制重复约束',()=>{
 const references=[
  {kind:'character',name:'甲',description:'仅描述约束'},
  {kind:'prop',name:'乙',prompt:'仅提示词约束'},
  {kind:'scene',name:'丙',description:'相同外观约束',prompt:' 相同外观约束 '},
  {kind:'prop',name:'丁',description:'  ',prompt:'空描述后的有效提示词'},
  {kind:'scene',name:'戊'}
 ];
 const prompt=referenceVideoPrompt({prompt:'保持同一连续镜头',duration:5,aspect:'9:16'},references);
 for(const text of ['仅描述约束','仅提示词约束','相同外观约束','空描述后的有效提示词'])assert.equal(prompt.split(text).length-1,1,text);
 assert.doesNotMatch(prompt,/undefined|null/);
});
