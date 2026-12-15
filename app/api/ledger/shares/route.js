import { NextResponse } from "next/server";
import { sql } from "@/lib/db";
import { trackedNames } from "@/lib/ledger";

// 給記帳系統查詢：某段期間內，追蹤對象在揪呷團的每一張單。
// GET /api/ledger/shares?from=2026-11-01&to=2026-12-31&name=強
// 需要帶 Authorization: Bearer <LEDGER_API_KEY>，沒設定 LEDGER_API_KEY 的話整支關閉。
export async function GET(request) {
  const key = process.env.LEDGER_API_KEY;
  if (!key || request.headers.get("authorization") !== `Bearer ${key}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const url = new URL(request.url);
  const from = url.searchParams.get("from") || "1970-01-01";
  const to = url.searchParams.get("to") || "2999-12-31";
  const name = url.searchParams.get("name");
  const names = name ? [name] : trackedNames();

  try {
    const rows = await sql`
      select * from ledger_shares
      where person = any(${names})
        and closed_at >= ${from}::date
        and closed_at < (${to}::date + 1)
      order by closed_at asc
    `;
    return NextResponse.json({
      shares: rows.map((r) => ({
        groupId: r.group_id,
        person: r.person,
        storeName: r.store_name,
        groupName: r.group_name,
        payer: r.payer_name,
        iPaid: r.payer_name === r.person,
        grandTotal: r.grand_total,
        myShare: r.share,
        items: r.items || [],
        closedAt: r.closed_at,
      })),
    });
  } catch (e) {
    console.error("ledger shares 查詢失敗：", e);
    return NextResponse.json({ error: e.message || "查詢失敗" }, { status: 500 });
  }
}
