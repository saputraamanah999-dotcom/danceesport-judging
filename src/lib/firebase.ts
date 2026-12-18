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

/**
 * Konfigurasi web Firebase bersifat PUBLIK (dibundel ke setiap klien & dilindungi
 * Firestore Rules — bukan rahasia). Nilai di bawah hanya FALLBACK agar build Vercel
 * tetap jalan tanpa Environment Variables; override kapan saja lewat NEXT_PUBLIC_*.
 */
const FALLBACK_CONFIG = {
  apiKey: "AIzaSyA1TPwYoHa9mti9tITdMzJzZ9xZDl7IcI8",
  authDomain: "danceeco-650ec.firebaseapp.com",
  projectId: "danceeco-650ec",
  storageBucket: "danceeco-650ec.firebasestorage.app",
  messagingSenderId: "833963818055",
  appId: "1:833963818055:web:8dbbc4ec6b8ed420e34562",
};

export const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY || FALLBACK_CONFIG.apiKey,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN || FALLBACK_CONFIG.authDomain,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || FALLBACK_CONFIG.projectId,
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET || FALLBACK_CONFIG.storageBucket,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID || FALLBACK_CONFIG.messagingSenderId,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID || FALLBACK_CONFIG.appId,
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
