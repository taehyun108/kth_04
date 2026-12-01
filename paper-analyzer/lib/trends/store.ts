import { getDb } from "@/lib/db";
import type { FutureReport } from "./future";

export function latestFutureReport(paperId: string): { id: number; createdAt: string; report: FutureReport } | null {
  const row = getDb().prepare("SELECT id, created_at, result_json FROM future_reports WHERE paper_id = ? ORDER BY id DESC LIMIT 1").get(paperId) as
    | { id: number; created_at: string; result_json: string }
    | undefined;
  return row ? { id: row.id, createdAt: row.created_at, report: JSON.parse(row.result_json) as FutureReport } : null;
}
