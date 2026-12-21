"use client";
import {useEffect, useRef} from "react";
import s from "./Handheld.module.css";

const paths = {
  box:"M3 7l9-5 9 5v10l-9 5-9-5z M3 7l9 5 9-5 M12 12v10 M8 4.5l9 5",
  scan:"M3 8V4h4 M17 4h4v4 M3 16v4h4 M21 16v4h-4 M7 9v6 M11 9v6 M14 9v6 M17 9v6",
  pen:"M4 16l12-12 4 4-12 12-5 1z M14 6l4 4",
  bin:"M4 6h16 M9 6V3h6v3 M6 6l1 15h10l1-15 M10 10v7 M14 10v7",
  arrow:"M4 12h16 M13 5l7 7-7 7",
  check:"M4 12l5 5L20 6",
  plus:"M5 12h14 M12 5v14",
};
export function Icon({name}) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" width="23" height="23" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]}/></svg>;
}

export function Top({tab, pending, online, cached}) {
  return <header className={s.header}>
    <div className={s.brand}><strong><Icon name="box"/> Locker</strong>
      <span className={online && !cached ? s.online : s.offline}>{!online ? "Offline" : cached ? "Cached" : "Online"}</span>
    </div>
    <nav className={s.tabs} aria-label="Locker">
      {[["Collect","/"],["Pending","/pending"],["WIP","/wip"]].map(([text,url])=>
        <a key={url} href={url} aria-current={tab===text?"page":undefined}>{text}
          {text==="Pending" && pending>0 && <b>{pending}</b>}
        </a>)}
    </nav>
  </header>;
}

export function Dialog({title, tools, close, children, action, label, busy, disabled, danger, error, cancel="Cancel", tall=false}) {
  const ref=useRef(null);
  useEffect(()=>{
    const dialog=ref.current;
    const previous=document.body.style.overflow;
    document.body.style.overflow="hidden";
    dialog.showModal();
    const field=dialog.querySelector("[data-focus]");
    if(field) {
      field.focus();
      if(field.tagName==="TEXTAREA"){
        field.setSelectionRange(field.value.length,field.value.length);
        field.scrollTop=field.scrollHeight;
      }
    }
    const viewport=window.visualViewport;
    function fit() {
      if(viewport) dialog.style.setProperty("--visible",viewport.height+"px");
    }
    fit();
    viewport?.addEventListener("resize",fit);
    return ()=>{
      viewport?.removeEventListener("resize",fit);
      dialog.close();
      document.body.style.overflow=previous;
    };
  },[]);
  return <dialog className={s.dialog} ref={ref} aria-label={title} onCancel={event=>{event.preventDefault();if(!busy)close();}}>
    <div className={tall?s.tall:s.sheet}>
      <div className={s.head}><h2>{title}</h2>{tools}</div>
      <div className={s.body}>{children}</div>
      {error && <div className={s.error} role="alert">{error}</div>}
      <div className={s.actions}>
        <button type="button" disabled={busy} onClick={close} className={s.secondary}>{cancel}</button>
        {action && <button type="button" disabled={busy||disabled} onClick={action} className={danger?s.danger:s.primary}>{busy?"Saving…":label}</button>}
      </div>
    </div>
  </dialog>;
}

export function RowButtons({id,edit,remove}) {
  return <div className={s.tools}>
    <button type="button" aria-label={"Edit "+id} onClick={edit}><Icon name="pen"/></button>
    <button type="button" aria-label={"Remove "+id} onClick={remove}><Icon name="bin"/></button>
  </div>;
}

export function NameField({value,onChange,focus=true,limit=224}) {
  return <label className={s.field}>Signed by
    <input data-focus={focus||undefined} type="text" autoComplete="off" spellCheck={false}
      autoCorrect="off" maxLength={limit} value={value} placeholder="Type your signature"
      onChange={event=>onChange(event.target.value)}/>
  </label>;
}
export function IdField({value,onChange}) {
  return <label className={s.field}>7-digit IST ID
    <input data-focus type="text" inputMode="numeric" pattern="[0-9]{7}" autoComplete="off"
      value={value} onChange={event=>onChange(event.target.value)}/>
  </label>;
}
