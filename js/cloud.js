/**
 * Real-time Cloud Sync module using Firebase Firestore (Web v10 modular CDN).
 * Uses a conflict-free schema:
 *   trips/{tripId}                  -> trip metadata + travelers
 *   trips/{tripId}/expenses/{expId} -> individual expenses (concurrent-safe)
 */

import { FIREBASE_CONFIG, isCloudConfigured } from "./firebase-config.js?v=21";

const FIREBASE_VERSION = "10.14.1";

let sdk = null;
let db = null;

async function ensureDb() {
  if (!isCloudConfigured()) return null;
  if (db) return db;

  const [appMod, fsMod] = await Promise.all([
    import(`https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/firebase-app.js`),
    import(`https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/firebase-firestore.js`),
  ]);

  const app = appMod.getApps().length
    ? appMod.getApp()
    : appMod.initializeApp(FIREBASE_CONFIG);

  db = fsMod.getFirestore(app);
  sdk = fsMod;
  return db;
}

export function isCloudEnabled() {
  return isCloudConfigured();
}

export function getTripIdFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const id = params.get("trip");
  return id ? id.trim() : null;
}

export function setTripIdInUrl(tripId) {
  const url = new URL(window.location.href);
  if (tripId) url.searchParams.set("trip", tripId);
  else url.searchParams.delete("trip");
  window.history.replaceState({}, "", url.toString());
}

export function getShareableTripUrl(tripId) {
  const url = new URL(window.location.href);
  url.search = "";
  url.hash = "";
  url.searchParams.set("trip", tripId);
  return url.toString();
}

/**
 * Creates or updates trip metadata in Firestore.
 */
export async function saveTripMeta(trip) {
  const firestore = await ensureDb();
  if (!firestore) return;

  const ref = sdk.doc(firestore, "trips", trip.id);
  const payload = {
    id: trip.id,
    name: trip.name,
    currency: trip.currency || "THB",
    ready: Boolean(trip.ready),
    status: trip.status || "open",
    travelers: trip.travelers || [],
    createdAt: trip.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  if (typeof trip.totalSpent === "number") payload.totalSpent = trip.totalSpent;
  if (typeof trip.expenseCount === "number") payload.expenseCount = trip.expenseCount;
  if (typeof trip.remainingTransfers === "number") payload.remainingTransfers = trip.remainingTransfers;

  await sdk.setDoc(ref, payload, { merge: true });
}

/**
 * Deletes a trip document and its expenses from Firestore.
 */
export async function deleteCloudTrip(tripId, expenseIds = []) {
  const firestore = await ensureDb();
  if (!firestore) return;
  await Promise.all(
    expenseIds.map((id) => sdk.deleteDoc(sdk.doc(firestore, "trips", tripId, "expenses", id)))
  );
  await sdk.deleteDoc(sdk.doc(firestore, "trips", tripId));
}

/**
 * Subscribes to the shared list of all trips created by anyone in the group.
 */
export async function subscribeToAllTrips({ onUpdate, onError }) {
  const firestore = await ensureDb();
  if (!firestore) return () => {};

  const tripsCol = sdk.collection(firestore, "trips");
  return sdk.onSnapshot(
    tripsCol,
    (snap) => {
      const list = snap.docs
        .map((d) => ({ status: "open", ...d.data() }))
        .sort((a, b) => (b.updatedAt || b.createdAt || "").localeCompare(a.updatedAt || a.createdAt || ""));
      onUpdate?.(list);
    },
    (err) => onError?.(err)
  );
}

/**
 * Adds or updates a single expense document inside trips/{tripId}/expenses/{expenseId}.
 */
export async function saveCloudExpense(tripId, expense) {
  const firestore = await ensureDb();
  if (!firestore) return;

  const ref = sdk.doc(firestore, "trips", tripId, "expenses", expense.id);
  await sdk.setDoc(ref, {
    ...expense,
    createdAt: expense.createdAt || Date.now(),
  });
}

/**
 * Deletes a single expense document.
 */
export async function deleteCloudExpense(tripId, expenseId) {
  const firestore = await ensureDb();
  if (!firestore) return;

  const ref = sdk.doc(firestore, "trips", tripId, "expenses", expenseId);
  await sdk.deleteDoc(ref);
}

/**
 * Clears all expenses in a trip.
 */
export async function clearCloudExpenses(tripId, expenseIds) {
  const firestore = await ensureDb();
  if (!firestore) return;
  await Promise.all(
    expenseIds.map((id) => sdk.deleteDoc(sdk.doc(firestore, "trips", tripId, "expenses", id)))
  );
}

/**
 * Subscribes to live updates for a trip (both metadata and expenses subcollection).
 * Returns an unsubscribe function.
 */
export async function subscribeToTrip(tripId, { onUpdate, onNotFound, onError }) {
  const firestore = await ensureDb();
  if (!firestore) return () => {};

  let metaData = null;
  let expensesData = [];
  let metaLoaded = false;
  let expLoaded = false;

  const emitIfReady = () => {
    if (!metaLoaded || !expLoaded) return;
    if (!metaData) {
      onNotFound?.();
      return;
    }
    onUpdate?.({
      ...metaData,
      expenses: expensesData,
    });
  };

  const tripRef = sdk.doc(firestore, "trips", tripId);
  const expCol = sdk.collection(firestore, "trips", tripId, "expenses");

  const unsubMeta = sdk.onSnapshot(
    tripRef,
    (snap) => {
      metaLoaded = true;
      metaData = snap.exists() ? snap.data() : null;
      emitIfReady();
    },
    (err) => onError?.(err)
  );

  const unsubExp = sdk.onSnapshot(
    expCol,
    (snap) => {
      expLoaded = true;
      expensesData = snap.docs
        .map((d) => d.data())
        .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
      emitIfReady();
    },
    (err) => onError?.(err)
  );

  return () => {
    unsubMeta();
    unsubExp();
  };
}
