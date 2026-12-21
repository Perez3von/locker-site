export const validId = id => /^\d{7}$/.test(id);

export function cleanScans(text, existing = [], unavailable = []) {
  const seen = new Set([...existing,...unavailable]);
  const ids = [];
  for (const id of text.split(/[\s,;]+/)) {
    if (!validId(id) || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids.length ? ids.join("\n")+"\n" : "";
}

// Keyboard scanners emit one character at a time. Never finalize the first
// seven characters of a longer barcode. Reject its whole tail until the
// scanner sends a delimiter or the burst ends.
export function scanInput(previous, next, existing, unavailable, dropping=false, paste=false) {
  const appended=next.startsWith(previous) && next.length>previous.length;
  let delta=appended ? next.slice(previous.length) : "";
  if (dropping && appended && !paste) {
    const separator=delta.search(/[\s,;]/);
    if (separator<0) return {text:previous, dropping:true};
    delta=delta.slice(separator+1);
    next=previous+delta;
  }
  if (paste || delta.length>1 || /[\s,;]$/.test(next) || !next) {
    return {text:cleanScans(next,existing,unavailable),dropping:false};
  }
  const split=next.lastIndexOf("\n")+1;
  const prefix=cleanScans(next.slice(0,split),existing,unavailable);
  const tail=next.slice(split);
  const duplicate=validId(tail) && (existing.includes(tail) || unavailable.has(tail) || prefix.includes(tail+"\n"));
  if (!/^\d{1,7}$/.test(tail) || duplicate) return {text:prefix,dropping:appended};
  return {text:prefix+tail,dropping:false};
}
