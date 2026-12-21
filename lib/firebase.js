// Employee-side Firebase client: reading WIP and creating new WIP submissions only.
// Authorization is enforced by firestore.rules, NOT by the exported functions here.
import { signedBy } from "./wipSignature";
import { getApps, initializeApp } from "firebase/app";
import {
  collection,
  doc,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  where,
} from "firebase/firestore";

// Firebase's web configuration is public client configuration, not a service-account key.
const firebaseConfig = {
  apiKey: "AIzaSyCC8mn_7bMEkROlnhHtm0hkjMglrkIBxXQ",
  authDomain: "locker-site-720a7.firebaseapp.com",
  projectId: "locker-site-720a7",
  storageBucket: "locker-site-720a7.firebasestorage.app",
  messagingSenderId: "138975722760",
  appId: "1:138975722760:web:d5f48cb51f6b358efd00bd",
};

const app = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
// The read-only WIP page can show previously loaded Firestore results offline.
// Writes still go through the duplicate-safe ONLINE transaction in sendToWip;
// offline sends are queued separately in IndexedDB by offlineQueue.js.
let firestore;
try {
  firestore = initializeFirestore(app, {
    localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
  });
} catch (error) {
  console.warn("Persistent Firestore cache unavailable; using memory cache:", error);
  firestore = getFirestore(app);
}
export const db = firestore;
const ITEMS = "items";
const RECENT_WIP_LIMIT = 100;

function normalizeInternalId(value) {
  return String(value ?? "").trim().toUpperCase();
}

function timeMillis(value) {
  if (value && typeof value.toMillis === "function") return value.toMillis();
  if (value instanceof Date) return value.getTime();
  return null;
}

// Collect needs to know about recently collected IDs for immediate duplicate UX.
// This listener intentionally reads only the newest 100 WIP entries, not the entire DB.
// The Firestore transaction in sendToWip enforces duplicate prevention for ALL IDs.
export function subscribeToWip(onData, onError) {
  const wipQuery = query(
    collection(db, ITEMS),
    where("status", "==", "wip"),
    orderBy("createdAt", "desc"),
    limit(RECENT_WIP_LIMIT)
  );

  return onSnapshot(wipQuery, (snapshot) => {
    onData(snapshot.docs.map((entry) => {
      const data = entry.data();
      return {
        documentId: entry.id,
        internalId: data.internalId || entry.id,
        signatureName: signedBy(data),
        status: "wip",
        createdAt: timeMillis(data.createdAt) ?? Date.now(),
        updatedAt: timeMillis(data.updatedAt),
      };
    }));
  }, (error) => {
    console.error("WIP listener failed:", error);
    onError?.(error);
  });
}

// Remember a successful legacy write for this page session only.
let legacyRules = false;
export async function sendToWip(internalIds, signatureName = "RETAG", stamp = "") {
  const assignedName = String(signatureName ?? "").trim();
  if (!assignedName || assignedName.length + stamp.length > 250) {
    throw new Error("Signed By must contain 1–250 characters.");
  }
  const ids = [...new Set((Array.isArray(internalIds) ? internalIds : [])
    .map(normalizeInternalId)
    .filter(Boolean))];

  const results = [];
  const CONCURRENCY = 10;
  for (let index = 0; index < ids.length; index += CONCURRENCY) {
    const chunk = ids.slice(index, index + CONCURRENCY);
    const chunkResults = await Promise.all(chunk.map(async (internalId) => {
      if (!/^[A-Z0-9_-]{1,128}$/.test(internalId)) {
        return { internalId, status: "failed", error: "Internal IDs must contain 1–128 letters, numbers, underscores, or hyphens." };
      }
      const reference = doc(db, ITEMS, internalId);
      try {
        const write = separate => runTransaction(db, async (transaction) => {
          const existing = await transaction.get(reference);
          if (existing.exists()) return "skipped";
          transaction.set(reference, {
            internalId,
            signatureName: separate ? assignedName : assignedName + stamp,
            ...(separate && stamp ? { wipStamp: stamp } : {}),
            status: "wip",
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          return "added";
        });
        // Old rules accept only five fields. On a denied create, retry with
        // the complete signature in the existing field. Both paths recheck
        // document existence and never overwrite an existing package.
        let status;
        try {
          status = await write(!legacyRules);
        } catch (error) {
          if (legacyRules || !stamp || error?.code !== "permission-denied") throw error;
          status = await write(false);
          if (status === "added") legacyRules = true;
        }
        return { internalId, status };
      } catch (error) {
        return { internalId, status: "failed", error: error?.message || "Could not save to Firestore." };
      }
    }));
    results.push(...chunkResults);
  }

  return {
    added: results.filter((result) => result.status === "added").map((result) => result.internalId),
    skipped: results.filter((result) => result.status === "skipped").map((result) => result.internalId),
    failed: results.filter((result) => result.status === "failed").map(({ internalId, error }) => ({ internalId, error })),
  };
}
