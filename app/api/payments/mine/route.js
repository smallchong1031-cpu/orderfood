import { NextResponse } from "next/server";
import { sql } from "@/lib/db";
import { mapGroup } from "@/lib/mappers";
import { buildMyPayments } from "@/lib/payments";
import { withErrorHandling, jsonError } from "@/lib/apiHelpers";

// 我的待付款（owe）與等我確認的（collect）。
// 只看最近結單的團：結清前最多留 8 天，多抓幾天當緩衝。
export async function GET(request) {
  return withErrorHandling(async () => {
    const name = (new URL(request.url).searchParams.get("name") || "").trim();
    if (!name) return jsonError("缺少 name", 400);
    const rows = await sql`
      select * from groups
      where status = 'closed' and closed_at > now() - interval '10 days'
    `;
    return NextResponse.json(buildMyPayments(rows.map(mapGroup), name));
  });
}
