import { addDoc, collection, serverTimestamp } from "firebase/firestore";
import { getDb } from "./firebase";

export interface AuditEntry {
  actor: string;
  action: string;
  detail: string;
  before?: unknown;
  after?: unknown;
}

/** Setiap perubahan penting dicatat ke events/{eventId}/auditLogs (baca: tab Audit). */
export async function logAudit(eventId: string, entry: AuditEntry): Promise<void> {
  await addDoc(collection(getDb(), "events", eventId, "auditLogs"), {
    actor: entry.actor,
    action: entry.action,
    detail: entry.detail,
    before: entry.before ?? null,
    after: entry.after ?? null,
    createdAt: serverTimestamp(),
  });
}
