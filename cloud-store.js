import { initializeApp } from "https://www.gstatic.com/firebasejs/13.3.0/firebase-app.js";
import {
  browserLocalPersistence, indexedDBLocalPersistence, initializeAuth, onAuthStateChanged, signInAnonymously
} from "https://www.gstatic.com/firebasejs/13.3.0/firebase-auth.js";
import {
  collection, doc, getDocsFromServer, getFirestore, onSnapshot, runTransaction, setDoc
} from "https://www.gstatic.com/firebasejs/13.3.0/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";

const persistence = [indexedDBLocalPersistence, browserLocalPersistence];
const app = initializeApp(firebaseConfig, "seat-finder-shared");
const auth = initializeAuth(app, { persistence });
const database = getFirestore(app);
const sharedFloors = collection(database, "sites", "seat-finder", "floors");
let legacyServices;

export function watchLayouts(notify) {
  let loaded = false;
  let records = new Map();
  return onSnapshot(sharedFloors, { includeMetadataChanges: true }, snapshot => {
    if (!snapshot.metadata.fromCache) loaded = true;
    if (loaded) records = new Map(snapshot.docs.map(entry => [entry.id, entry.data()]));
    const status = snapshot.metadata.fromCache ? (loaded || !navigator.onLine ? "offline" : "starting") : "ready";
    notify({ status, records });
  }, () => notify({ status: "unavailable", records }));
}

export function watchEditor(notify) {
  let stop = null;
  return onAuthStateChanged(auth, user => {
    stop?.();
    stop = null;
    notify(user ? null : false);
    if (!user) {
      return;
    }
    const reference = doc(database, "seatFinderEditors", user.uid);
    stop = onSnapshot(reference, { includeMetadataChanges: true }, snapshot => {
      if (!snapshot.metadata.fromCache && !snapshot.metadata.hasPendingWrites) notify(snapshot.exists());
    }, () => notify(false));
  }, () => notify(false));
}

export async function enableEditor(token) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  const key = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, "0")).join("");
  await auth.authStateReady();
  const user = auth.currentUser ?? (await signInAnonymously(auth)).user;
  await setDoc(doc(database, "seatFinderEditors", user.uid), { key });
}

export async function readPreviousLayouts() {
  if (!legacyServices) {
    const previousApp = initializeApp(firebaseConfig);
    legacyServices = { auth: initializeAuth(previousApp, { persistence }), database: getFirestore(previousApp) };
  }
  await legacyServices.auth.authStateReady();
  const user = legacyServices.auth.currentUser;
  if (!user || user.isAnonymous) return new Map();
  const floors = collection(legacyServices.database, "accounts", user.uid, "floors");
  const snapshot = await getDocsFromServer(floors);
  return new Map(snapshot.docs.map(entry => [entry.id, entry.data()]));
}

export function updateCloudFloor(floor, update, importIds = []) {
  const reference = doc(sharedFloors, floor);
  return runTransaction(database, async transaction => {
    const existing = (await transaction.get(reference)).data();
    const imports = existing?.imports ?? [];
    if (importIds.length && imports.includes(importIds[0])) return { record: existing };
    const result = update(existing ? JSON.parse(existing.layout) : null);
    if (result.error) return result;
    const record = {
      layout: JSON.stringify(result.layout),
      imports: [...new Set([...imports, ...importIds])],
      revision: (existing?.revision ?? 0) + 1
    };
    transaction.set(reference, record);
    return { ...result, record };
  });
}
