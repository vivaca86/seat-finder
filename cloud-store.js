import { initializeApp } from "https://www.gstatic.com/firebasejs/13.3.0/firebase-app.js";
import {
  browserLocalPersistence, createUserWithEmailAndPassword, indexedDBLocalPersistence, initializeAuth,
  onAuthStateChanged, sendPasswordResetEmail, signInWithEmailAndPassword, signOut
} from "https://www.gstatic.com/firebasejs/13.3.0/firebase-auth.js";
import {
  collection, doc, getFirestore, onSnapshot, runTransaction
} from "https://www.gstatic.com/firebasejs/13.3.0/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";

const app = initializeApp(firebaseConfig);
const auth = initializeAuth(app, { persistence: [indexedDBLocalPersistence, browserLocalPersistence] });
const database = getFirestore(app);
auth.languageCode = "ko";

export function watchLayouts(notify) {
  let stop = null;
  return onAuthStateChanged(auth, user => {
    stop?.();
    stop = null;
    if (!user) {
      notify({ user: null, status: "signed-out", records: new Map() });
      return;
    }

    let loaded = false;
    let records = new Map();
    notify({ user, status: "connecting", records });
    const floors = collection(database, "accounts", user.uid, "floors");
    stop = onSnapshot(floors, { includeMetadataChanges: true }, snapshot => {
      if (auth.currentUser?.uid !== user.uid) return;
      if (!snapshot.metadata.fromCache) loaded = true;
      if (loaded) records = new Map(snapshot.docs.map(entry => [entry.id, entry.data()]));
      const status = snapshot.metadata.fromCache ? (loaded || !navigator.onLine ? "offline" : "connecting") : "ready";
      notify({ user, status, records });
    }, () => {
      if (auth.currentUser?.uid === user.uid) notify({ user, status: "unavailable", records });
    });
  }, () => notify({ user: null, status: "unavailable", records: new Map() }));
}

export function authenticate(email, password, create) {
  return create ? createUserWithEmailAndPassword(auth, email, password) :
    signInWithEmailAndPassword(auth, email, password);
}

export function resetPassword(email) {
  return sendPasswordResetEmail(auth, email);
}

export function leaveAccount() {
  return signOut(auth);
}

export function updateCloudFloor(userId, floor, update, importId) {
  const reference = doc(database, "accounts", userId, "floors", floor);
  return runTransaction(database, async transaction => {
    const existing = (await transaction.get(reference)).data();
    const imports = existing?.imports ?? [];
    if (importId && imports.includes(importId)) return { alreadyImported: true };
    const result = update(existing ? JSON.parse(existing.layout) : null);
    if (result.error) return result;
    const record = {
      layout: JSON.stringify(result.layout),
      imports: importId ? [...imports, importId] : imports,
      revision: (existing?.revision ?? 0) + 1
    };
    transaction.set(reference, record);
    return { ...result, record };
  });
}
