// Match Collect IDs, retaining leading zeros and legacy alphanumeric IDs.
export function parseCompletedIds(text) {
  return [...new Set(String(text || "").toUpperCase().split(/[\s,;]+/).filter(Boolean))];
}

export async function lookupCompleted(ids, fetchChunk, matches, mapRecord) {
  if (ids.some(id => id.includes("/") || id === "." || id === ".." || /^__.*__$/.test(id))) {
    throw new Error("Check the list for invalid IDs. Enter IDs only.");
  }
  const records = new Map();
  for (let i = 0; i < ids.length; i += 90) {
    const requests = [];
    for (let start = i; start < Math.min(i+90,ids.length); start += 30) {
      requests.push(fetchChunk(ids.slice(start,start+30)));
    }
    for (const docs of await Promise.all(requests)) {
      for (const doc of docs) {
        if (doc.data().status === "completed") records.set(doc.id, doc);
      }
    }
  }
  const items = [], missing = [], excluded = [];
  for (const id of ids) {
    const doc = records.get(id);
    if (!doc) missing.push(id);
    else if (!matches(doc.data())) excluded.push(id);
    else items.push({...mapRecord(doc), internalId:id});
  }
  items.sort((a,b) => (b.completedAt ?? 0) - (a.completedAt ?? 0) ||
    b.documentId.localeCompare(a.documentId));
  return {items, missing, excluded};
}
