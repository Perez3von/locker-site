const {test}=require("node:test");
const assert=require("node:assert/strict");
const {parseCompletedIds,lookupCompleted}=require("./lib/completedSearch.js");
test("scanner and clipboard separators, leading zeros, duplicate and legacy IDs",()=>{
  assert.deepEqual(parseCompletedIds(" 0012345,2121001\r\n2121001\txyz;XYZ 2121002 "),["0012345","2121001","XYZ","2121002"]);
  assert.deepEqual(parseCompletedIds("   "),[]);
});
test("exact matches across pages, exclusions and missing IDs",async()=>{
  const ids=Array.from({length:205},(_,i)=>String(1000000+i));
  const chunks=[];
  const result=await lookupCompleted(ids, async group=>{
    chunks.push(group);
    return group.filter(id=>id!==ids[3]).map(id=>({id,data:()=>({
      status:id===ids[1]?"wip":"completed",signatureName:id===ids[2]?"RTS":"RETAG"
    })}));
  },data=>data.signatureName==="RETAG",doc=>({documentId:doc.id,completedAt:Number(doc.id)}));
  assert.equal(result.items.length,202);
  assert.deepEqual(result.missing,[ids[1],ids[3]]);
  assert.deepEqual(result.excluded,[ids[2]]);
  assert.equal(result.items[0].internalId,ids[204]);
  assert.equal(result.items[50].internalId,ids[154]);
  assert.equal(result.items.at(-1).internalId,ids[0]);
  assert.deepEqual(chunks.flat(),ids);
  assert.ok(chunks.every(group=>group.length<=30));
});
test("errors never become a missing ID or a full history query",async()=>{
  await assert.rejects(lookupCompleted(["a/b"],()=>assert.fail()),/invalid IDs/);
  await assert.rejects(lookupCompleted(["1234567"],async()=>{throw Error("offline");}),/offline/);
});
