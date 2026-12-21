const {test} = require("node:test");
const assert = require("node:assert/strict");
const {randomUUID} = require("node:crypto");
const {processBulkV2} = require("./worker/bulkV2");
const {wipStamp, signedBy} = require("./lib/wipSignature.js");
const hooks = {onStage() {}, onBeforeSave() {}};
function fixture() {
  const profileId = randomUUID(), posts = [];
  const packageIds = ["1111111","2222222","3333333"];
  const packages = Object.fromEntries(packageIds.map((id,index) =>
    [id,{profileId, incomingPackageId:id,numOfPieces:index+1,
      trackingNumbers:Array.from({length:index+1},(_,i)=>({id:randomUUID(),trackingNumber:id+"-"+i}))}]));
  const job = {packageIds,signatureFields:{1111111:"A",2222222:"A",3333333:"B"}};
  const client = {
    login:async()=>({siteId:1086}),
    findPackage:async(_,id)=>packages[id],
    submit:async(_,payload)=>{
      posts.push(payload);
      for(const pkg of Object.values(packages)) {
        if(payload.trackingNumbers.some(t=>t.id===pkg.trackingNumbers[0]?.id))
          Object.assign(pkg,{signatureName:payload.signedBy,signatureDate:new Date().toISOString()});
      }
      return {id:randomUUID(),trackingNumbers:[{trackingNumber:"MockTracking"}]};
    }
  };
  return {job,packages,posts,client};
}
test("Eastern send time survives overrides, old items stay unchanged",()=>{
  const stamp=wipStamp(new Date("2026-12-20T15:45:02Z"));
  assert.equal(stamp," · 12/20/2026 10:45:02 EST");
  assert.match(wipStamp(new Date("2026-07-20T15:45:02Z")),/11:45:02 EDT/);
  const record={signatureName:"RETAG",wipStamp:stamp};
  assert.equal(signedBy(record),"RETAG"+stamp);
  assert.equal(signedBy(record,"RTS"),"RTS"+stamp);
  assert.equal(signedBy({signatureName:"old"}),"old");
});
test("each ID keeps its own tracks and piece count",async()=>{
  const {job,client,posts,packages}=fixture();
  const result=await processBulkV2(job,hooks,client);
  assert.deepEqual(result.confirmedIds,job.packageIds);
  assert.equal(posts.length,3);
  assert.deepEqual(posts.map(p=>p.numOfPieces),[1,2,3]);
  assert.deepEqual(posts.flatMap(p=>p.trackingNumbers),Object.values(packages).flatMap(p=>p.trackingNumbers));
  assert.match(posts[0].signature,/^data:image\/png;base64,iVBOR/);
});
test("invalid IDs fail independently",async()=>{
  for(const patch of [{trackingNumbers:[]},{signatureDate:"already signed"},{profileId:null}]){
    const {job,client,posts,packages}=fixture();
    Object.assign(packages["2222222"],patch);
    const result=await processBulkV2(job,hooks,client);
    assert.deepEqual(result.failedIds,["2222222"]);
    assert.deepEqual(result.confirmedIds,["1111111","3333333"]);
    assert.equal(posts.length,2);
  }
});
test("receipt alone cannot complete an ID and never triggers a second POST",async()=>{
  const {job,client,posts,packages}=fixture();
  const submit=client.submit;
  client.submit=async(...args)=>{
    const result=await submit(...args);
    packages["1111111"].signatureName=null;
    return result;
  };
  const result=await processBulkV2(job,hooks,client);
  assert.deepEqual(result.confirmedIds,job.packageIds.slice(1));
  assert.match(result.diagnostics["1111111"],/unverified/);
  assert.equal(posts.length,3);
});
test("20 selected, one lookup failure, 19 completed in WIP",async t=>{
  const fs=require("node:fs/promises"),path=require("node:path");
  const dir=await fs.mkdtemp(path.join(require("node:os").tmpdir(),"bulk-test-"));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const profileId=randomUUID(), statuses={}, writes=[];
  const packageIds=Array.from({length:20},(_,i)=>String(1000000+i));
  const bad=packageIds[7];
  const rows=Object.fromEntries(packageIds.map(id=>[id,{incomingPackageId:id,profileId,numOfPieces:1,
    trackingNumbers:[{id:randomUUID(), trackingNumber:id}]}]));
  const client={
    login:async()=>({siteId:1086}),
    findPackage:async(_,id)=>{if(id===bad)throw Error("Lookup failed");return rows[id];},
    submit:async(_,payload)=>{
      const id=payload.trackingNumbers[0].trackingNumber;
      writes.push(id);
      Object.assign(rows[id],{signatureDate:"today",signatureName:payload.signedBy});
      return {id:randomUUID()};
    }
  };
  const mocks={
    "./bulkPool":require("./worker/bulkPool"),
    "./firebaseAdmin":{
      setAutomationStatus:async(id,_,status)=>{statuses[id]=status;return true;},
      setAutomationStage:async()=>true,
      completeWipItem:async id=>{statuses[id]="completed";return {completed:true};}
    },
    "./bulkV2":{processBulkV2:(job,h)=>processBulkV2(job,h,client)},
    "./batchSignature":{}, "./queueHousekeeping":{},
  };
  const mod={exports:{}};
  const source=await fs.readFile(path.join(__dirname,"worker/batchJob.js"),"utf8");
  new Function("module","require",source)(mod,name=>mocks[name]??require(name));
  const job={id:randomUUID(),method:"bulkV2",packageIds,filepath:path.join(dir,"job.json"),
    signatureFields:Object.fromEntries(packageIds.map(id=>[id,"RETAG"]))};
  await mod.exports.processBatchJob(job);
  assert.deepEqual(job.failedIds,[bad]);
  assert.equal(statuses[bad],"failed");
  assert.deepEqual(job.reviewIds,[]);
  assert.equal(writes.length,19);
  assert.ok(!writes.includes(bad));
  assert.equal(Object.values(statuses).filter(s=>s==="completed").length,19);
});
test("one explicit rejection, one uncertain response and one success",async()=>{
  const {job,client,posts}=fixture();
  const submit=client.submit;
  client.submit=async(token,payload)=>{
    const n=payload.numOfPieces;
    if(n===1)throw Object.assign(Error("Rejected"),{status:422});
    if(n===2)throw Error("Timeout");
    return submit(token,payload);
  };
  const result=await processBulkV2(job,hooks,client);
  assert.deepEqual(result.failedIds,["1111111"]);
  assert.deepEqual(result.confirmedIds,["3333333"]);
  assert.match(result.diagnostics["2222222"],/unverified/);
  assert.equal(posts.length,1);
});
test("dynamic worker limit scales and honors a lower configured cap",()=>{
  const {workerCount}=require("./worker/bulkPool");
  assert.deepEqual([0,1,5,10,20,30,50,100,200].map(n=>workerCount(n,10)),[0,1,4,5,7,8,10,10,10]);
  assert.equal(workerCount(200,3),3);
  assert.equal(workerCount(200,50),10);
});
test("measured parallel sign-outs, unique posts, and progress during slow verification",async t=>{
  const previous=process.env.BULK_V2_MAX_WORKERS;
  t.after(()=>{if(previous===undefined) delete process.env.BULK_V2_MAX_WORKERS;else process.env.BULK_V2_MAX_WORKERS=previous;});
  process.env.BULK_V2_MAX_WORKERS="10";
  for(const [size,expected] of [[1,1],[10,5],[20,7],[30,8],[200,10]]){
    const packageIds=Array.from({length:size},(_,i)=>String(2000000+i));
    const profileId=randomUUID();
    const rows=new Map(packageIds.map(id=>[id,{incomingPackageId:id,profileId,numOfPieces:1,
      trackingNumbers:[{id:randomUUID(),trackingNumber:id}]}]));
    const job={packageIds,signatureFields:Object.fromEntries(packageIds.map(id=>[id,"Signature "+id]))};
    let peak=0,active=0,logins=0,release;
    const posts=[],finished=[];
    const gate=new Promise(resolve=>{release=resolve;});
    const client={
      login:async()=>{logins++;return {siteId:1086};},
      findPackage:async(_,id)=>{
        if(size===200 && id===packageIds[0] && rows.get(id).signatureDate)await gate;
        return rows.get(id);
      },
      submit:async(_,payload)=>{
        const id=payload.trackingNumbers[0].trackingNumber;
        posts.push(id);
        peak=Math.max(peak,++active);
        await new Promise(resolve=>setImmediate(resolve));
        active--;
        Object.assign(rows.get(id),{signatureName:payload.signedBy,signatureDate:"today"});
        return {id:randomUUID()};
      }
    };
    const timer=setTimeout(release,3000);
    try {
      const result=await processBulkV2(job,{...hooks,onResult:async(id,status)=>{
        assert.equal(status,"completed");
        finished.push(id);
        if(finished.length===199)release();
      }},client);
      assert.equal(result.confirmedIds.length,size);
      assert.equal(logins,1);
      assert.equal(posts.length,size);
      assert.equal(new Set(posts).size,size);
      assert.equal(peak,expected);
      if(size===200)assert.equal(finished.at(-1),packageIds[0]);
      for(const [id,row] of rows)assert.equal(row.signatureName,job.signatureFields[id]);
      t.diagnostic(size+" IDs: "+peak+" simultaneous submissions");
    } finally {clearTimeout(timer);release();}
  }
});
test("slow responses and timeouts reduce concurrency, then quick requests restore it",async()=>{
  const {adaptivePool}=require("./worker/bulkPool");
  let clock=0;
  const changes=[];
  const pool=adaptivePool(200,{now:()=>clock,backoff:{resumeAt:0},onChange:n=>changes.push(n)});
  const fast=async()=>{clock+=90;};
  for(let i=0;i<42;i++)await pool.request(fast);
  assert.equal(pool.limit,10);
  await pool.request(async()=>{clock+=3000;});
  assert.equal(pool.limit,5);
  await assert.rejects(pool.request(async()=>{throw new DOMException("expired","TimeoutError");}));
  assert.equal(pool.limit,2);
  for(let i=0;i<6;i++)await pool.request(fast);
  assert.equal(pool.limit,4);
  assert.deepEqual(changes.slice(-4),[5,2,3,4]);
  assert.equal(pool.active,0);
});
test("429 pauses queued requests for Retry-After and never repeats the rejected call",async t=>{
  const {adaptivePool}=require("./worker/bulkPool");
  t.mock.timers.enable({apis:["setTimeout","Date"],now:10000});
  const backoff={resumeAt:0};
  const pool=adaptivePool(100,{now:Date.now,backoff});
  let calls=0;
  await assert.rejects(pool.request(async()=>{
    calls++;
    throw Object.assign(Error("rate limited"),{status:429,retryAfterMs:6000});
  }));
  assert.equal(pool.limit,1);
  const next=pool.request(async()=>{calls++;});
  t.mock.timers.tick(5999);
  assert.equal(calls,1);
  t.mock.timers.tick(1);
  await next;
  assert.equal(calls,2);
  assert.equal(pool.active,0);
});
test("a decrease drains in-flight requests before allowing new ones", async()=>{
  const {adaptivePool}=require("./worker/bulkPool");
  const pool=adaptivePool(50,{backoff:{resumeAt:0}});
  const gates=Array.from({length:3},()=>Promise.withResolvers());
  const started=[];
  const jobs=[0,1,2,3].map(i=>pool.request(async()=>{
    started.push(i);
    if(i<3)await gates[i].promise;
  }));
  gates[0].reject(new Error("timeout"));
  await assert.rejects(jobs[0]);
  assert.equal(pool.limit,1);
  gates[1].resolve();
  await jobs[1];
  assert.deepEqual(started,[0,1,2]);
  gates[2].resolve();
  await Promise.all(jobs.slice(2));
  assert.deepEqual(started,[0,1,2,3]);
  assert.equal(pool.active,0);
});
