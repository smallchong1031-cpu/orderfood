import { NextResponse } from "next/server";
import { sql } from "@/lib/db";
import { mapGroup } from "@/lib/mappers";
import { safeSyncLedgerShares } from "@/lib/ledger";
import { withErrorHandling, jsonError } from "@/lib/apiHelpers";

export async function POST(request, { params }) {
  return withErrorHandling(async () => {
    const { id } = await params;
    const { person, order } = await request.json();
    if (!person) return jsonError("缺少 person", 400);

    const rows = order
      ? await sql`
          update groups
          set member_orders = jsonb_set(member_orders, array[${person}]::text[], ${JSON.stringify(order)}::jsonb, true)
          where id = ${id}
          returning *
        `
      : await sql`
          update groups
          set member_orders = member_orders - ${person}
          where id = ${id}
          returning *
        `;
    if (rows.length === 0) return jsonError("找不到這團", 404);
    // 結單後還能改單的話，快照也要跟著更新（未結單時這行什麼都不會寫）
    await safeSyncLedgerShares(rows[0]);
    return NextResponse.json(mapGroup(rows[0]));
  });
}
