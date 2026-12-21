export const validId = id => /^\d{7}$/.test(id);

export function inspectScans(text, existing = [], unavailable = []) {
  const seen = new Set([...existing, ...unavailable]);
  const ids = [], invalid = [], duplicates = [];
  const tokens = text.split(/[\s,;]+/).filter(Boolean);
  for (const id of tokens) {
    if (!validId(id)) invalid.push(id);
    else if (seen.has(id)) duplicates.push(id);
    else {
      seen.add(id);
      ids.push(id);
    }
  }
  return {ids, invalid, duplicates, last: tokens.at(-1)};
}
