/**
 * Klien Firebase (Web SDK v10 modular).
 * Persistent cache + multi-tab manager: aman saat offline, refresh, atau koneksi ngelag.
 * Semua sinkron lewat onSnapshot - tanpa polling, tanpa BroadcastChannel.
 */
import { initializeApp, getApps, getApp, type FirebaseApp } from "firebase/app";
import {
  getAuth,
  setPersistence,
  browserLocalPersistence,
  type Auth,
} from "firebase/auth";
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  memoryLocalCache,
  type Firestore,
} from "firebase/firestore";

export const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY ?? "",
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN ?? "",
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ?? "",
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET ?? "",
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID ?? "",
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID ?? "",
};

export const isClient = typeof window !== "undefined";

function getFirebaseApp(): FirebaseApp {
  return getApps().length ? getApp() : initializeApp(firebaseConfig);
}

let _db: Firestore | null = null;
let _auth: Auth | null = null;

export function getDb(): Firestore {
  if (_db) return _db;
  const app = getFirebaseApp();
  try {
    _db = initializeFirestore(app, {
      localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
      ignoreUndefinedProperties: true,
    });
  } catch {
    // Lingkungan tanpa IndexedDB (mis. private mode tertentu) -> fallback memori
    _db = initializeFirestore(app, { ignoreUndefinedProperties: true, localCache: memoryLocalCache() });
  }
  return _db;
}

export function getAuthClient(): Auth {
  if (_auth) return _auth;
  const app = getFirebaseApp();
  const a = getAuth(app);
  _auth = a;
  // Persistence auth: sesi (operator & juri anonim) bertahan setelah refresh / tablet mati
  setPersistence(a, browserLocalPersistence).catch(() => undefined);
  return a;
}

/** App sekunder untuk membuat akun operator baru tanpa menggeser sesi yang sedang login. */
export function getSecondaryApp(name?: string): FirebaseApp {
  return initializeApp(firebaseConfig, name ?? `secondary-${Date.now()}`);
}

export { getFirebaseApp };
