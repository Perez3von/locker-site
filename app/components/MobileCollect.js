"use client";
import {useEffect,useMemo,useRef,useState} from "react";
import {useOfflineRuntime} from "../../lib/useOfflineRuntime";
import {subscribeToWip} from "../../lib/firebase";
import {pendingEntries,queueWip,notifyQueueChanged,readStoredDraft,writeStoredDraft} from "../../lib/offlineQueue";
import {useScanInput} from "../../lib/useScanInput";
import {cleanScans,validId} from "../../lib/scanIds";
import {Dialog,Icon,IdField,NameField,RowButtons,Top} from "./Handheld";
import s from "./Handheld.module.css";

const DRAFT="locker-collect-draft-v1";
const NAME="locker-remember-name-v1";
const countText=n=>n+" item"+(n===1?"":"s");

export default function MobileCollect(){
  const {online,pending,storageError,lastSync}=useOfflineRuntime();
  const [ids,setIds]=useState([]);
  const [raw,setRaw]=useState("");
  const [ready,setReady]=useState(false);
  const [wip,setWip]=useState([]);
  const [waiting,setWaiting]=useState([]);
  const [modal,setModal]=useState("");
  const [name,setName]=useState("");
  const [remember,setRemember]=useState(false);
  const [value,setValue]=useState("");
  const [target,setTarget]=useState("");
  const [message,setMessage]=useState("");
  const [error,setError]=useState("");
  const [warning,setWarning]=useState("");
  const [busy,setBusy]=useState(false);
  const [selected,setSelected]=useState(null);
  const [review,setReview]=useState(null);
  const sending=useRef(false);
  const saved=useRef(0);
  const scanRef=useRef(null);

  useEffect(()=>{
    let live=true;
    (async()=>{
      let local={},backup,entries=[];
      try {
        local=JSON.parse(localStorage.getItem(DRAFT))||{};
        const old=localStorage.getItem(NAME);
        if(old!==null && live){setRemember(true);setName(old);}
      }catch{setWarning("Device storage unavailable. Keep the app open.");}
      try {backup=await readStoredDraft(); entries=await pendingEntries();}
      catch{if(live)setWarning("Offline storage unavailable. Check device storage.");}
      if(!live)return;
      saved.current=Math.max(local.savedAt||0,backup?.savedAt||0);
      const data=backup?.savedAt>(local.savedAt||0)?backup.ids:local.data;
      const queued=new Set(entries.map(item=>item.internalId));
      setIds([...new Set((Array.isArray(data)?data:[]).map(String))].filter(id=>!queued.has(id)));
      setWaiting([...queued]);
      if(typeof local.scan==="string" && local.scan) {
        const restored=cleanScans(local.scan,Array.isArray(data)?data:[],queued);
        setRaw(restored);
        if(restored)setMessage("Unfinished scans saved. Open Scan items to continue.");
      }
      setReady(true);
    })();
    const stop=subscribeToWip(items=>setWip(items.map(item=>item.internalId)),()=>{});
    return ()=>{live=false;stop();};
  },[]);
  useEffect(()=>{
    let live=true;
    pendingEntries().then(entries=>{if(live)setWaiting(entries.map(e=>e.internalId));}).catch(()=>{});
    return ()=>{live=false;};
  },[pending,lastSync,modal]);
  useEffect(()=>{
    if(!message)return;
    const timer=setTimeout(()=>setMessage(""),4500);
    return ()=>clearTimeout(timer);
  },[message]);

  // Snapshot both the working text and the accepted IDs synchronously.
  function persist(data,text=""){
    const savedAt=Math.max(Date.now(),saved.current+1);
    saved.current=savedAt;
    try{localStorage.setItem(DRAFT,JSON.stringify({savedAt,data,scan:text}));}
    catch{setWarning("Draft storage full. Keep this screen open.");}
    if(data!==ids || !text)void writeStoredDraft(data,savedAt).catch(()=>setWarning("Draft backup failed. Check device storage."));
  }
  function update(data,text=raw){
    persist(data,text);setIds(data);setRaw(text);
  }
  function open(next){setError("");setMessage("");setModal(next);}
  function close(){setError("");setModal("");}
  function savePreference(enabled,signature){
    try {
      if(enabled)localStorage.setItem(NAME,signature);
      else localStorage.removeItem(NAME);
      setRemember(enabled);
    }catch{setWarning("Could not change the saved signature. Check device storage.");setError("Device storage unavailable.");}
  }
  useEffect(()=>{
    if(!lastSync || Date.now()-lastSync.at>30000)return;
    if(lastSync.added)setMessage(countText(lastSync.added)+" sent to WIP");
  },[lastSync]);
  const blocked=useMemo(()=>new Set([...wip,...waiting]),[wip,waiting]);
  const finished=cleanScans(raw.slice(0,raw.lastIndexOf("\n")+1),ids,blocked);
  const scans=finished.trim() ? finished.trim().split("\n") : [];
  const chosen=selected?ids.filter(id=>selected.has(id)):ids;
  const invalid=chosen.filter(id=>!validId(id)||blocked.has(id));
  function changeText(text){
    setMessage("");setRaw(text);setError("");
    const complete=text.slice(0,text.lastIndexOf("\n")+1);
    if(complete!==raw.slice(0,raw.lastIndexOf("\n")+1)) persist(ids,complete);
  }
  const scanner=useScanInput(raw,changeText,ids,blocked);
  useEffect(()=>{
    if(!ready || !raw)return;
    const cut=raw.lastIndexOf("\n")+1;
    if(finished!==raw.slice(0,cut)){
      setRaw(finished+raw.slice(cut));
      persist(ids,finished);
    }
  },[ready,raw,finished,ids]);
  function acceptScans(){
    const accepted=scanner.finish().trim().split("\n").filter(Boolean);
    if(!accepted.length)return;
    update([...ids,...accepted],"");
    close();setSelected(null);
    setMessage(countText(accepted.length)+" added");
  }
  function requestRemove(list){setTarget(list);open("remove");}
  function remove(){
    const gone=new Set(target);
    update(ids.filter(id=>!gone.has(id)));
    setSelected(null);close();
    setMessage("");
  }
  function edit(){
    const id=value.trim();
    if(!validId(id))return setError("Enter exactly 7 digits.");
    if(blocked.has(id)||(target!==id && ids.includes(id)))return setError(id+" is already on a list.");
    update(ids.map(old=>old===target?id:old));
    if(selected?.has(target))setSelected(new Set([...selected].map(old=>old===target?id:old)));
    close();setMessage(target+" changed to "+id);
  }
  function signature(){
    const next=value.trim();
    if(!next)return setError("Enter your signature.");
    setName(next);
    if(remember)savePreference(true,next);
    close();setMessage("Signature ready");
  }
  async function send(){
    if(sending.current||!review?.length||!name.trim())return;
    sending.current=true;setBusy(true);setError("");
    try {
      const result=await queueWip(review,name);
      const queued=new Set([...result.queued,...result.alreadyQueued]);
      const remaining=ids.filter(id=>!queued.has(id));
      update(remaining,"");
      setSelected(null);setReview(null);
      if(!remember && !remaining.length)setName("");
      close();
      if(result.queued.length)setMessage(countText(result.queued.length)+(online?" queued for WIP":" saved in Pending"));
      notifyQueueChanged();
    }catch(err){setError(err.message||"Could not queue items. Your draft is still here.");}
    finally{sending.current=false;setBusy(false);}
  }

  const verifying=<label className={s.switch}>Verify ID before sending to WIP
    <input type="checkbox" role="switch" checked={false} onChange={()=>setError("ID verification isn’t available yet. This option stays off.")}/>
  </label>;
  const notice=storageError||warning||(lastSync?.failed && pending?"Sync failed. Check Pending.":"");
  const canReview=ready && !raw.trim() && chosen.length>0 && !invalid.length && !!name.trim() && !storageError;
  return <main className={s.screen}>
    <Top tab="Collect" pending={pending} online={online}/>
    <div className={s.wrap}>
      <div className={s.title}><h1>Collect</h1>
        <button className={s.more} aria-label="More options" disabled={!ready} onClick={()=>open("options")}>•••</button>
      </div>
      {notice && <div className={s.error} role="alert">{notice}</div>}
      <section className={s.panel}>
        <div className={s.total}><strong>{ids.length}</strong> {ids.length===1?"item":"items"}</div>
        <button className={s.primary} disabled={!ready} onClick={()=>open("scan")}><Icon name="scan"/>{raw.trim()?"Resume scanning":"Scan items"}</button>
        <button className={s.signature} aria-label={name?"Edit signature, "+name:"Add signature"} disabled={!ready} onClick={()=>{setValue(name);open("signature");}}>
          <Icon name="pen"/><span>{name||"Add signature"}</span>{name&&<Icon name="check"/>}
        </button>
      </section>

      {ids.length>0&&<>
        <div className={s.title}><h2>{selected?selected.size+" selected":"Scanned items"}</h2>
          <button className={s.link} onClick={()=>{setMessage("");setSelected(selected?null:new Set());}}>{selected?"Cancel":"Select"}</button>
        </div>
        <ul className={s.list}>{ids.map(id=><li key={id}>
          <div className={s.row}>
            {selected ? <label className={s.selectRow}>
              {id}<input type="checkbox" checked={selected.has(id)} onChange={()=>{
                const next=new Set(selected); if(next.has(id))next.delete(id);else next.add(id);setSelected(next);
              }}/>
            </label> : <>
              <span className={s.number}>{id}</span>
              <RowButtons id={id} edit={()=>{setTarget(id);setValue(id);open("edit");}} remove={()=>requestRemove([id])}/>
            </>}
          </div>
          {(!validId(id)||blocked.has(id))&&<div className={s.error}>{!validId(id)?"Needs 7 digits":"Already in WIP or Pending"}</div>}
        </li>)}</ul>
      </>}
    </div>
    <div className={s.dock}>
      <div role="status" aria-live="polite" className={s.toast}>{!selected&&message&&<div className={s.success}>{message}</div>}</div>
      <div className={selected?s.selectionActions:undefined}>
        {selected&&<button className={s.danger} disabled={!chosen.length} onClick={()=>requestRemove(chosen)}>Remove ({chosen.length})</button>}
        <button className={s.primary} disabled={!canReview} onClick={()=>{setReview([...chosen]);open("review");}}>
          {selected?"Review":<>Review &amp; send to WIP{chosen.length?" ("+chosen.length+")":""} <Icon name="arrow"/></>}
        </button>
      </div>
    </div>

    {modal==="scan"&&<Dialog title="Scan items" tall close={()=>{scanner.finish();close();}} cancel="Close" label="Done scanning" action={acceptScans} disabled={!scans.length} error={error}
      tools={<button type="button" className={s.link} onClick={()=>{scanner.finish();open("scanOptions");}}>Options</button>}>
      <div className={s.total} aria-live="polite" aria-atomic="true"><strong>{ids.length+scans.length}</strong> total · {scans.length} new</div>
      <label className={s.scanField}>
        <span className={s.scanStatus} role="status">{scans.length?"✓ Last added "+scans.at(-1):"7-digit IST IDs"}</span>
        <textarea ref={scanRef} data-focus inputMode="numeric" spellCheck={false} autoComplete="off"
          aria-label="7-digit IST IDs" placeholder="Scan or paste IDs" value={raw}
          onChange={scanner.onChange} onPaste={scanner.onPaste}
          onBlur={scanner.onBlur} onKeyDown={scanner.onKeyDown}/>
      </label>
    </Dialog>}
    {modal==="scanOptions"&&<Dialog title="Scan options" close={()=>open("scan")} cancel="Back to scanning" error={error}>
      {verifying}
      <button type="button" disabled={!raw.trim()} className={s.warnButton} onClick={()=>open("discard")}>Clear all scans</button>
    </Dialog>}
    {modal==="discard"&&<Dialog title="Clear all new scans?" close={()=>open("scan")} label="Clear all" danger action={()=>{
      update(ids,"");open("scan");
    }}><p>Only the current scan list will be cleared. Items already added to Collect will stay.</p></Dialog>}
    {modal==="signature"&&<Dialog title="Signature" close={close} action={signature} label="Save signature" error={error}>
      <NameField value={value} onChange={setValue}/>
    </Dialog>}
    {modal==="edit"&&<Dialog title="Edit ID" close={close} action={edit} label="Save ID" error={error}>
      <IdField value={value} onChange={setValue}/>
    </Dialog>}
    {modal==="remove"&&<Dialog title={target.length===1?"Remove "+target[0]+"?":"Remove "+countText(target.length)+"?"} close={close} action={remove} danger label="Remove"/>}
    {modal==="options"&&<Dialog title="More options" close={close} cancel="Done" error={error}>
      <label className={s.switch}>Remember signature on this device
        <input type="checkbox" role="switch" checked={remember} onChange={e=>savePreference(e.target.checked,name)}/>
      </label>
      {verifying}
      {ids.length>0&&<button className={s.warnButton} onClick={()=>requestRemove(ids)}>Clear all ({ids.length})</button>}
    </Dialog>}
    {modal==="review"&&<Dialog title="Review before sending" tall close={close} cancel="Back" busy={busy}
      action={send} label="Send to WIP" error={error} disabled={review.some(id=>blocked.has(id))}>
      <div className={s.total}><strong>{review.length}</strong> {review.length===1?"item":"items"}</div>
      <p className={s.by}>Signed by <strong>{name}</strong></p>
      {!online&&<div className={s.caution}>Offline · These will wait in Pending.</div>}
      <ol className={s.review}>{review.map(id=><li key={id}>{id}{blocked.has(id)?" · Already queued":""}</li>)}</ol>
    </Dialog>}
  </main>;
}
