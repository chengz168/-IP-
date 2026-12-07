const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {Store}=require('../server/store.cjs');

function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'superip-story-duration-sync-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const store=new Store(root),draft=store.draft();
  const text='这是已经确认的非口播创作文案。';
  Object.assign(draft,{
    sourceText:text,
    rewrite:text,
    finalText:text,
    confirmed:true,
    video:{
      ...draft.video,
      mode:'story',
      routing:{
        ...draft.video.routing,
        policy:'auto',
        mode:'story',
        kind:'narrative',
        narrationMode:'upstream'
      }
    }
  });
  store.updateDraft(draft,{confirmCopy:true,preserveCurrentId:true});
  return {store,id:draft.id};
}

test('故事已创建后再生成配音，实际配音时长会同步到每集参考时长',t=>{
  const {store,id}=fixture(t);
  assert.equal(store.draft(id).story.episodeDuration,30);
  const audioPath=path.join(store.root,'voice.wav');
  fs.writeFileSync(audioPath,'时长同步夹具，不是真实音频');
  const audio=store.addAsset(audioPath,{type:'audio',duration:12.5});
  const next=structuredClone(store.draft(id));
  next.voice.audioId=audio.id;
  store.updateDraft(next,{preserveCurrentId:true});
  assert.equal(store.draft(id).story.narrationMode,'upstream');
  assert.equal(store.draft(id).story.episodeDuration,12.5);
});

test('无效或过短的配音时长不会覆盖故事参考时长',t=>{
  const {store,id}=fixture(t);
  for(const duration of [3.99,0,NaN,Infinity]){
    const file=path.join(store.root,'voice-'+String(duration)+'.wav');
    fs.writeFileSync(file,'时长边界夹具，不是真实音频');
    const audio=store.addAsset(file,{type:'audio',duration});
    const next=structuredClone(store.draft(id));
    next.voice.audioId=audio.id;
    store.updateDraft(next,{preserveCurrentId:true});
    assert.equal(store.draft(id).story.episodeDuration,30);
  }
});
