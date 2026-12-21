"use client";
import {useEffect,useMemo,useRef,useState} from "react";
import {useOfflineRuntime} from "../../lib/useOfflineRuntime";
import {subscribeToWip} from "../../lib/firebase";
import {pendingEntries,queueWip,notifyQueueChanged,readStoredDraft,writeStoredDraft} from "../../lib/offlineQueue";
import {inspectScans,validId,scanInput} from "../../lib/scanIds";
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
  const [storageNotice,setStorageNotice]=useState("");
  const [error,setError]=useState("");
  const [warning,setWarning]=useState("");
  const [busy,setBusy]=useState(false);
  const [selected,setSelected]=useState(null);
  const [review,setReview]=useState(null);
  const sending=useRef(false);
  const saved=useRef(0);
  const scanRef=useRef(null);
  const autoBreak=useRef(false);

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
        setRaw(local.scan);
        setMessage("Unfinished scans saved. Open Scan items to continue.");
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
    if(lastSync.skipped)setStorageNotice(lastSync.skipped+" already on file · not added again");
    else if(lastSync.added)setMessage(countText(lastSync.added)+" sent to WIP");
    const timer=setTimeout(()=>setStorageNotice(""),5500);
    return ()=>clearTimeout(timer);
  },[lastSync]);
  const blocked=useMemo(()=>new Set([...wip,...waiting]),[wip,waiting]);
  const scans=useMemo(()=>inspectScans(raw,ids,blocked),[raw,ids,blocked]);
  const typing=scans.invalid.length===1 && /^\d{1,6}$/.test(scans.last) && !/[\s,;]$/.test(raw);
  const chosen=selected?ids.filter(id=>selected.has(id)):ids;
  const invalid=chosen.filter(id=>!validId(id)||blocked.has(id));
  const changeText=text=>{setMessage("");setRaw(text);persist(ids,text);setError("");};
  function handleScan(event){
    const field=event.target;
    const next=scanInput(raw,field.value,field.selectionStart);
    autoBreak.current=next.endsWith("\n") && !field.value.endsWith("\n");
    changeText(next);
    if(autoBreak.current && scanRef.current){
      requestAnimationFrame(()=>{
        const el=scanRef.current;
        if(el && el.value===next)el.scrollTop=el.scrollHeight;
      });
    }
  }
  function acceptScans(){
    if(scans.invalid.length){
      setError("Correct or remove the highlighted ID. Use 7 digits.");
      const field=scanRef.current;
      if(field){
        const token=[...raw.matchAll(/[^\s,;]+/g)].find(m=>!validId(m[0]));
        field.focus();
        if(token)field.setSelectionRange(token.index,token.index+token[0].length);
      }
      return;
    }
    update([...ids,...scans.ids],"");
    close();setSelected(null);
    setMessage(countText(scans.ids.length)+" added"+(scans.duplicates.length?" · "+scans.duplicates.length+" skipped":""));
  }
  function requestRemove(list){setTarget(list);open("remove");}
  function remove(){
    const gone=new Set(target);
    update(ids.filter(id=>!gone.has(id)));
    setSelected(null);close();
    setMessage((target.length===1?target[0]:countText(target.length))+" removed");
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
      setMessage(countText(result.queued.length)+(online?" queued for WIP":" saved in Pending")+
        (result.alreadyQueued.length?" · "+result.alreadyQueued.length+" already pending":""));
      notifyQueueChanged();
    }catch(err){setError(err.message||"Could not queue items. Your draft is still here.");}
    finally{sending.current=false;setBusy(false);}
  }

  const verifying=<label className={s.switch}>Verify ID before sending to WIP
    <input type="checkbox" role="switch" checked={false} onChange={()=>setError("ID verification isn’t available yet. This option stays off.")}/>
  </label>;
  const notice=storageError||warning||storageNotice||(lastSync?.failed && pending?"Sync failed. Check Pending.":"");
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
          <button className={s.link} onClick={()=>setSelected(selected?null:new Set())}>{selected?"Cancel":"Select"}</button>
        </div>
        {selected?.size>0&&<button className={s.warnButton} onClick={()=>requestRemove(chosen)}>Remove selected ({chosen.length})</button>}
        <ul className={s.list}>{ids.map(id=><li key={id}>
          <div className={s.row}>
            <label className={s.number}>{selected&&<input type="checkbox" checked={selected.has(id)} onChange={()=>{
              const next=new Set(selected); if(next.has(id))next.delete(id);else next.add(id);setSelected(next);
            }}/>}{id}</label>
            <RowButtons id={id} edit={()=>{setTarget(id);setValue(id);open("edit");}} remove={()=>requestRemove([id])}/>
          </div>
          {(!validId(id)||blocked.has(id))&&<div className={s.error}>{!validId(id)?"Needs 7 digits":"Already in WIP or Pending"}</div>}
        </li>)}</ul>
      </>}
    </div>
    <div className={s.dock}>
      <div role="status" aria-live="polite">{message&&<div className={s.success}>{message}</div>}</div>
      <button className={s.primary} disabled={!canReview} onClick={()=>{setReview([...chosen]);open("review");}}>
      Review &amp; send to WIP{chosen.length?" ("+chosen.length+")":""} <Icon name="arrow"/>
    </button></div>

    {modal==="scan"&&<Dialog title="Scan items" tall close={close} cancel="Close" label="Done scanning" action={acceptScans} disabled={!!scans.invalid.length || (!scans.ids.length && !scans.duplicates.length)} error={error}
      tools={<button type="button" className={s.link} onClick={()=>open("scanOptions")}>Options</button>}>
      <div className={s.total} aria-live="polite" aria-atomic="true"><strong>{ids.length+scans.ids.length}</strong> total · {scans.ids.length} new</div>
      <div className={s.feedback} role="status">
        {!raw&&message&&<div className={s.success}>{message}</div>}
        {typing && <div>{scans.last.length} of 7 digits</div>}
        {!typing && scans.invalid.length>0 && <div className={s.error}>Needs 7 digits · {scans.invalid.slice(0,3).map(id=>id.slice(0,18)).join(", ")}{scans.invalid.length>3?" …":""}</div>}
        {scans.duplicates.length>0 && <div className={s.caution}>{scans.duplicates.length} repeated or already queued · skipped</div>}
        {scans.ids.length>0&&<div className={s.success}>✓ Last added {scans.ids.at(-1)}</div>}
      </div>
      <label className={s.scanField}>7-digit IST IDs
        <textarea ref={scanRef} data-focus inputMode="numeric" spellCheck={false} autoComplete="off"
          placeholder="Scan or paste IDs" value={raw} aria-invalid={!typing && scans.invalid.length>0} onChange={handleScan}
          onKeyDown={event=>{
            if(event.shiftKey || event.ctrlKey || event.metaKey || event.nativeEvent?.isComposing)return;
            if(event.key!=="Tab" && event.key!=="Enter")return;
            const el=event.currentTarget;
            if(el.selectionStart!==raw.length || el.selectionEnd!==raw.length)return;
            // Hardware scanners may send Enter or Tab after the automatic break.
            // Only consume one suffix so keyboard users can still tab away.
            if(autoBreak.current && raw.endsWith("\n")){
              autoBreak.current=false;
              event.preventDefault();
              return;
            }
            if(event.key==="Tab" && raw && !raw.endsWith("\n")){
              event.preventDefault();
              changeText(raw+"\n");
            }
          }}/>
      </label>
    </Dialog>}
    {modal==="scanOptions"&&<Dialog title="Scan options" close={()=>open("scan")} cancel="Back to scanning" error={error}>
      {verifying}
      <button type="button" disabled={!raw.trim()} className={s.warnButton} onClick={()=>open("discard")}>Clear all scans</button>
    </Dialog>}
    {modal==="discard"&&<Dialog title="Clear all new scans?" close={()=>open("scan")} label="Clear all" danger action={()=>{
      update(ids,"");open("scan");setMessage("Scan list cleared");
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
