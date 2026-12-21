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

// Only normalize an append. Leave selections and edits in the middle alone so
// the caret stays where the user is correcting an ID. Never split a long paste.
export function scanInput(previous, next, caret = next.length) {
  if (caret !== next.length || next.length <= previous.length || !next.startsWith(previous)) return next;
  const added = next.slice(previous.length);
  const boundary = /(?:^|[\s,;])\d{7}$/.test(previous) && !/^[\s,;]/.test(added);
  const text = previous + (boundary ? "\n" : "") + added.replace(/[\s,;]+/g, "\n");
  const normalized = text.replace(/\n{2,}/g, "\n");
  return /(?:^|\n)\d{7}$/.test(normalized) ? normalized + "\n" : normalized;
}
