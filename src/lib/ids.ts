import { collection, doc, type Firestore } from "firebase/firestore";

/** ID dokumen baru yang dibuat offline-safe oleh SDK Firestore. */
export function newDocId(db: Firestore, scope = "_ids"): string {
  return doc(collection(db, scope)).id;
}

export function shortId(id: string, len = 6): string {
  return id.length <= len ? id : id.slice(0, len);
}
