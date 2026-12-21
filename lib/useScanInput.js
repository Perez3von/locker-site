"use client";
import {useEffect,useRef} from "react";
import {cleanScans,scanInput} from "./scanIds";

export function useScanInput(text, change, existing, unavailable) {
  const timer=useRef(null);
  const dropping=useRef(false);
  const pasted=useRef(false);
  const suffix=useRef(false);
  const last=useRef(null);
  useEffect(()=>()=>clearTimeout(timer.current),[]);

  function cancel(){
    clearTimeout(timer.current);
    dropping.current=false;
    pasted.current=false;
  }
  function finish(){
    cancel();
    const clean=cleanScans(text,existing,unavailable);
    if (clean!==text)change(clean);
    return clean;
  }
  function onChange(event){
    clearTimeout(timer.current);
    const el=event.target;
    const original=el.value;
    const paste=pasted.current || event.nativeEvent?.inputType==="insertFromPaste";
    pasted.current=false;
    const result=scanInput(text,original,existing,unavailable,dropping.current,paste);
    dropping.current=result.dropping;
    suffix.current=true;
    last.current=el;
    change(result.text);
    const tail=result.text.slice(result.text.lastIndexOf("\n")+1);
    if(result.dropping || tail.length===7){
      timer.current=setTimeout(()=>{
        dropping.current=false;
        if(!result.dropping && last.current===el && el.isConnected && el.value===result.text){
          change(cleanScans(result.text,existing,unavailable));
          requestAnimationFrame(()=>{if(el.isConnected)el.scrollTop=el.scrollHeight;});
        }
      },180);
    }
  }
  function onKeyDown(event){
    if(event.shiftKey||event.ctrlKey||event.metaKey||event.nativeEvent?.isComposing)return;
    if(event.key!=="Tab" && event.key!=="Enter")return;
    if(event.key==="Tab"&&!suffix.current)return;
    event.preventDefault();
    suffix.current=false;
    const el=event.currentTarget;
    const clean=finish();
    requestAnimationFrame(()=>{
      if(el.isConnected && el.value===clean){
        el.setSelectionRange(clean.length,clean.length);
        el.scrollTop=el.scrollHeight;
      }
    });
    return clean;
  }
  return {onChange,onKeyDown,onPaste:()=>{pasted.current=true;},onBlur:()=>{suffix.current=false;finish();},finish,cancel};
}
