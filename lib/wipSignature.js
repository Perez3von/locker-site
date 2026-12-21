// One instant per Collect action, including across Firestore transaction retries.
export function wipStamp(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
    timeZoneName: "shortOffset",
  }).formatToParts(now);
  const p = Object.fromEntries(parts.map(({type,value}) => [type,value]));
  return ` · ${p.month}/${p.day}/${p.year} ${p.hour}:${p.minute}:${p.second} ${p.timeZoneName === "GMT-4" ? "EDT" : "EST"}`;
}

export function signedBy(record, override) {
  const value = override ?? record.signatureName ?? "RETAG";
  if (typeof value !== "string" || !value.trim()) return "";
  return value.trim() + (record.wipStamp || "");
}
