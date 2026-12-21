"use strict";
const { readFileSync } = require("node:fs");
const path = require("node:path");
const api = require("./msptApi");
const zero = "00000000-0000-0000-0000-000000000000";
const guid = value => typeof value === "string" && value !== zero &&
  /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(value);

async function requestJson(token, endpoint, payload) {
  const response = await fetch(api.API_BASE + endpoint, {
    method: payload ? "POST" : "GET", redirect: "error", signal: AbortSignal.timeout(30000),
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  if (!response.ok) {
    const error = new Error("MSPT HTTP " + response.status);
    error.status = response.status;
    const retry = response.headers.get("retry-after");
    if (retry) {
      const ms = /^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - Date.now();
      if (Number.isFinite(ms) && ms > 0) error.retryAfterMs = ms;
    }
    await response.body?.cancel().catch(() => {});
    throw error;
  }
  return response.json();
}

// Keep the existing exact-ID contract while exposing HTTP status, Retry-After
// and a real abort signal to Bulk v2 without changing either legacy method.
const defaultClient = {
  login: api.login,
  submit: (token, payload) => requestJson(token, "/api/SignaturePackage", payload),
  async findPackage(token, id) {
    const result = await requestJson(token,
      "/api/IncomingPackage/search?Keyword=&TrackingNumber=&InternalID=" + encodeURIComponent(id));
    const exact = (Array.isArray(result) ? result : [result])
      .filter(pkg => String(pkg?.incomingPackageId) === id);
    if (exact.length !== 1) throw new Error(exact.length ? "Multiple exact matches." : "Package not found.");
    return exact[0];
  },
};

function tracking(pkg) {
  if (!Array.isArray(pkg.trackingNumbers) || !pkg.trackingNumbers.length)
    throw new Error("Missing tracking numbers.");
  return pkg.trackingNumbers.map(({id, trackingNumber}) => {
    if (!guid(id) || typeof trackingNumber !== "string" || !trackingNumber.trim())
      throw new Error("Invalid tracking record.");
    return {id, trackingNumber};
  });
}

const {parallel, workerCount, adaptivePool} = require("./bulkPool");

async function processBulkV2(job, hooks, client = defaultClient) {
  const {token, siteId} = await client.login();
  if (Number(siteId) !== 1086) throw new Error("Expected MSPT site 1086.");
  const ids = job.packageIds;
  const pool = adaptivePool(ids.length, {
    onChange: (limit, reason) => console.log(`Bulk v2: MSPT concurrency ${limit} (${reason})`),
  });
  const lookup = id => pool.request(() => client.findPackage(token, id));
  const rows = new Map();
  const diagnostics = {}, confirmedIds = [];
  await hooks.onStage(`Checking ${ids.length} IDs starting at ${pool.limit} concurrent requests`);
  await parallel(ids, async id => {
    try {
      const pkg = await lookup(id);
      if (String(pkg.incomingPackageId) !== id || pkg.archived || pkg.signatureDate ||
          pkg.signatureName || pkg.signature || pkg.signatureTypeId)
        throw new Error("Package unavailable or already signed.");
      const pieces = Number(pkg.numOfPieces);
      const name = job.signatureFields[id];
      if (!guid(pkg.profileId) || !Number.isSafeInteger(pieces) || pieces < 1 ||
          typeof name !== "string" || !name.trim() || name.length > 250)
        throw new Error("Invalid profile, piece count or signature.");
      rows.set(id, {id, name, pieces, profile: pkg.profileId, tracks: tracking(pkg)});
    } catch (error) {
      diagnostics[id] = !error?.message || error.message.startsWith("MSPT ") ? "Package lookup failed." : error.message;
    }
  });
  // Never assign an ambiguous tracking GUID to whichever lookup finished first.
  const owners = new Map();
  for (const row of rows.values()) {
    for (const track of row.tracks) {
      const key = track.id.toLowerCase();
      if (owners.has(key)) {
        diagnostics[row.id] = diagnostics[owners.get(key)] = "Duplicate tracking ID. Check MSPT.";
      } else owners.set(key, row.id);
    }
  }
  const eligible = ids.filter(id => !diagnostics[id]);
  const failedIds = ids.filter(id => diagnostics[id]);
  if (hooks.onResult) {
    await parallel(failedIds, id => hooks.onResult(id, "failed", diagnostics[id]));
  }
  if (!eligible.length) return {saveConfirmed:false, confirmedIds, failedIds, diagnostics};
  const signature = "data:image/png;base64," + readFileSync(path.join(__dirname, "ist.png"), "base64");
  await hooks.onStage(`Signing ${eligible.length} IDs with up to ${workerCount(eligible.length)} concurrent requests`);
  await hooks.onBeforeSave(eligible);
  async function signOne(id) {
    const row = rows.get(id);
    let submitted = false;
    const payload = {
      numOfPieces: row.pieces, signature, picture: null, signedBy: row.name,
      profileId: row.profile, usedIn: 1, trackingNumbers: row.tracks,
      signatureType: null, id: zero, syncFlag: null, syncBy: null, rightsLevel: null,
      archived: null,
    };
    let receipt, rejection;
    try {
      receipt = await pool.request(() => {
        payload.lastUpdatedTime = new Date().toISOString();
        submitted = true;
        return client.submit(token, payload);
      }, async () => {
        if (hooks.checkClaim && !await hooks.checkClaim(id)) throw new Error("Claim changed");
      });
    } catch (error) {
      if (!submitted) {
        failedIds.push(id);
        diagnostics[id] = "Could not confirm WIP claim. No signature sent.";
        return;
      }
      // Only explicit request rejections with an unsigned read-back are retryable.
      if ([400,401,403,404,405,413,415,422,429].includes(error?.status)) rejection = error.status;
    }
    let unsigned = false;
    for (const delay of [0, 750, 1750]) {
      if (delay) await new Promise(resolve => setTimeout(resolve, delay));
      unsigned = false;
      try {
        const after = await lookup(id);
        const tracks = tracking(after);
        if (String(after.incomingPackageId) !== id || after.profileId !== row.profile ||
            tracks.length !== row.tracks.length || !row.tracks.every(t =>
              tracks.some(a => a.id === t.id && a.trackingNumber === t.trackingNumber))) continue;
        if (after.signatureDate && after.signatureName === row.name) {
          confirmedIds.push(id);
          return;
        }
        unsigned = !after.signatureDate && !after.signatureName && !after.signature && !after.signatureTypeId;
      } catch { /* Retry only the read. Never replay a signature POST. */ }
    }
    if (rejection && unsigned) {
      failedIds.push(id);
      diagnostics[id] = `MSPT rejected this sign-out (HTTP ${rejection}). Package still unsigned.`;
    } else {
      diagnostics[id] = (guid(receipt?.id) ? "Receipt received." : "No valid receipt.") +
        " Sign-out unverified. Check MSPT before retrying.";
    }
  }
  await parallel(eligible, async id => {
    await signOne(id);
    if (hooks.onResult) {
      const status = confirmedIds.includes(id) ? "completed" : failedIds.includes(id) ? "failed" : "review";
      await hooks.onResult(id, status, diagnostics[id]);
    }
  });
  return {saveConfirmed: confirmedIds.length > 0, confirmedIds, failedIds, diagnostics};
}
module.exports = {processBulkV2};
