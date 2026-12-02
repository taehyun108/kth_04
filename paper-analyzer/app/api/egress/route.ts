import { recentEgress } from "@/lib/egress";

/** The local record of everything sent out: where, what kind, how many bytes, and what was refused. */
export async function GET() {
  return Response.json({ rows: recentEgress(200) }, { headers: { "Cache-Control": "no-store" } });
}
