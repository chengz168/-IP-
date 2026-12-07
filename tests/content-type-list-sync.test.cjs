const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');

// 类型清单必须与 server/content-types.mjs 的 v2.status 逐行一致，避免文档与代码口径漂移。
const heading={ready:'## 【已支持】',candidate:'status=candidate',draft:'status=draft）',['draft-v2']:'status=draft-v2'};

function sections(doc){
 const lines=doc.split(/\r?\n/),result=[];let current=null;
 for(const line of lines){
  if(/^#{2,3} /.test(line)){current={title:line,items:[]};result.push(current);continue;}
  const match=/^- .*?（([a-z0-9-]+)）\s*$/.exec(line);
  if(match&&current)current.items.push(match[1]);
 }
 return result;
}

test('docs/类型清单.md 的小节与 content-types.mjs 的 v2.status 逐类型一致',async()=>{
 const {contentTypeCatalog}=await import('../server/content-types.mjs');
 const doc=fs.readFileSync(path.join(__dirname,'..','docs','类型清单.md'),'utf8');
 const parts=sections(doc),catalog=contentTypeCatalog();
 const sectionOf=id=>{const hits=parts.filter(part=>part.items.includes(id));assert.equal(hits.length,1,id+' 必须且只能出现在一个小节');return hits[0].title;};
 for(const type of catalog){
  const status=type.v2?.status;
  assert.ok(heading[status],type.id+' 的 status 未知：'+status);
  assert.ok(sectionOf(type.id).includes(heading[status]),type.id+' 状态为 '+status+'，清单小节不一致：'+sectionOf(type.id));
 }
 // 反向：清单里不能出现目录中不存在的类型。
 const ids=new Set(catalog.map(item=>item.id));
 for(const part of parts)for(const id of part.items)assert.ok(ids.has(id),'清单含目录中不存在的类型：'+id);
 // 没有 ready 类型时，「已支持」栏不得列出任何类型，也不得写完成度百分比。
 assert.ok(!/\d+\s*%/.test(doc),'清单不得标完成度百分比');
 const supported=parts.find(part=>part.title.includes('已支持'));
 assert.equal(supported.items.length,catalog.filter(item=>item.v2.status==='ready').length);
});
