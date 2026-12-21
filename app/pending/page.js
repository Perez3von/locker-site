"use client";
import {useEffect,useState} from "react";
import {useOfflineRuntime} from "../../lib/useOfflineRuntime";
import {changePending,queueWip,pendingEntries,notifyQueueChanged,syncPending,QUEUE_CHANGED,SYNC_CHANGED} from "../../lib/offlineQueue";
import {validId} from "../../lib/scanIds";
import {Dialog,IdField,NameField,Icon,RowButtons,Top} from "../components/Handheld";
import s from "../components/Handheld.module.css";

export default function Pending(){
  const {online,lastSync,storageError}=useOfflineRuntime();
  const [entries,setEntries]=useState([]);
  const [loading,setLoading]=useState(true);
  const [problem,setProblem]=useState("");
  const [mode,setMode]=useState("");
  const [entry,setEntry]=useState(null);
  const [id,setId]=useState("");
  const [name,setName]=useState("");
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [busy,setBusy]=useState(false);

  useEffect(()=>{
    let seq=0;
    async function load(){
      const key=++seq;
      try{
        const rows=await pendingEntries();
        if(key!==seq)return;
        setEntries(rows.sort((a,b)=>b.queuedAt-a.queuedAt));
        setProblem("");
      }catch(err){if(key===seq)setProblem(err.message);}
      finally{if(key===seq)setLoading(false);}
    }
    const events=[QUEUE_CHANGED,SYNC_CHANGED,"storage","pageshow","focus"];
    events.forEach(event=>window.addEventListener(event,load));
    void load();
    return ()=>{seq++;events.forEach(event=>window.removeEventListener(event,load));};
  },[]);
  useEffect(()=>{
    if(!notice)return;
    const timer=setTimeout(()=>setNotice(""),4000);
    return ()=>clearTimeout(timer);
  },[notice]);

  function open(next,item=null){
    setEntry(item);setId(item?.internalId||"");setName(item?.signatureName||"");
    setError("");setNotice("");setMode(next);
  }
  async function save(){
    if(busy)return;
    const key=id.trim();
    if(mode!=="remove"){
      if(!validId(key))return setError("Enter exactly 7 digits.");
      if(!name.trim())return setError("Enter your signature.");
    }
    setBusy(true);
    try{
      if(mode==="new"){
        const result=await queueWip([key],name);
        if(!result.queued.length)throw new Error(key+" is already pending.");
        notifyQueueChanged();
      }else{
        await changePending(entry,mode==="remove"?null:{internalId:key,signatureName:name});
      }
      setMode("");setNotice(key+(mode==="remove"?" removed":mode==="new"?" queued":" updated"));
    }catch(err){setError(err.message||"Could not update Pending.");}
    finally{setBusy(false);}
  }
  async function sync(){
    setBusy(true);
    try{await syncPending();}
    catch(err){setProblem(err.message);}
    finally{setBusy(false);}
  }
  const stale=entry&&!entries.some(row=>row.internalId===entry.internalId&&row.queuedAt===entry.queuedAt&&row.revision===entry.revision);
  return <main className={s.screen}>
    <Top tab="Pending" pending={entries.length} online={online}/>
    <div className={s.wrap}>
      <div className={s.title}><h1>Pending</h1>
        <button className={s.secondary} onClick={()=>open("new")} disabled={busy||loading||!!storageError}><Icon name="plus"/> Add ID</button>
      </div>
      <div className={s.row}>
        <div className={s.total}><strong>{entries.length}</strong> on device</div>
        {online&&entries.length>0&&<button className={s.link} disabled={busy} onClick={sync}>{busy?"Working…":"Sync now"}</button>}
      </div>
      {(storageError||problem)&&<div role="alert" className={s.error}>{storageError||problem}</div>}
      <div role="status">
        {notice&&<div className={s.success}>{notice}</div>}
        {!online&&entries.length>0&&<div className={s.caution}>Waiting for internet</div>}
        {online&&lastSync?.failed>0&&entries.length>0&&<div className={s.error}>{lastSync.error||"Could not sync. Try Sync now."}</div>}
        {lastSync?.skipped>0&&<p>Last sync · {lastSync.skipped} already on file</p>}
      </div>
      {loading?<p>Loading…</p>:!entries.length&&!problem&&!storageError?<p className={s.empty}>No items waiting to sync</p>:null}
      <ul className={s.list}>{entries.map(row=><li key={row.internalId}>
        <div className={s.row}><strong className={s.number}>{row.internalId}</strong>
          <RowButtons id={row.internalId} edit={()=>open("edit",row)} remove={()=>open("remove",row)}/>
        </div>
        <div className={s.meta}>{row.signatureName}<br/>{row.wipStamp?.replace(/^ · /,"")||new Date(row.queuedAt).toLocaleString()}</div>
      </li>)}</ul>
    </div>
    {mode&&<Dialog title={mode==="new"?"Add pending item":mode==="edit"?"Edit pending item":"Remove "+entry.internalId+"?"}
      close={()=>setMode("")} busy={busy} danger={mode==="remove"} disabled={stale}
      label={mode==="new"?"Add to Pending":mode==="edit"?"Save changes":"Remove"}
      action={save} error={stale?"This item changed or synced. Close to refresh.":error}>
      {mode==="remove"?<p>This removes the unsent item from this device.</p>:<>
        <IdField value={id} onChange={setId}/>
        <NameField value={name} onChange={setName} focus={false} limit={entry&&!entry.wipStamp?250:224}/>
        {online&&<div className={s.caution}>Online · Saved items sync automatically to WIP.</div>}
      </>}
    </Dialog>}
  </main>;
}
