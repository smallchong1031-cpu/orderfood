import { NextResponse } from "next/server";
import { sql } from "@/lib/db";
import { safeSyncLedgerShares } from "@/lib/ledger";
import { mapGroup } from "@/lib/mappers";
import { isSettled } from "@/lib/payments";

// 由 Vercel Cron 每天觸發一次：清掉過期的揪團。
// 已取消的、或已結單且全部付清的，超過 2 天就刪；
// 已結單但還有人沒付的，留到結單後 8 天才刪，讓「我已付款／確認收到」有時間走完。
// Vercel 會在請求上帶 Authorization: Bearer <CRON_SECRET>，用來確認這是 Vercel 自己觸發的、
// 不是別人隨便打這個網址就能清資料庫。
export async function GET(request) {
  const authHeader = request.headers.get("authorization");
  if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    // 刪除前把所有已結單的團再快照一次，確保結單後才改的付款人、額外費用也有存到。
    const closedGroups = await sql`select * from groups where status = 'closed'`;
    for (const row of closedGroups) await safeSyncLedgerShares(row);

    const candidates = await sql`
      select * from groups
      where status in ('closed', 'cancelled') and closed_at < now() - interval '2 days'
    `;
    const GRACE_MS = 8 * 24 * 3600 * 1000;
    const expiredIds = candidates
      .filter((row) => {
        const g = mapGroup(row);
        if (g.status === "cancelled" || isSettled(g)) return true;
        return Date.now() - new Date(g.closedAt).getTime() > GRACE_MS; // 沒付清的最多留 8 天
      })
      .map((row) => row.id);
    const deleted = expiredIds.length
      ? await sql`delete from groups where id = any(${expiredIds}::uuid[]) returning id`
      : [];
    return NextResponse.json({ deletedCount: deleted.length, keptUnsettled: candidates.length - expiredIds.length });
  } catch (e) {
    console.error("cleanup-old-groups 失敗：", e);
    return NextResponse.json({ error: e.message || "清除失敗" }, { status: 500 });
  }
}
