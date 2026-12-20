import { NextResponse } from "next/server";
import { sql } from "@/lib/db";
import { mapGroup } from "@/lib/mappers";
import { safeSyncLedgerShares } from "@/lib/ledger";
import { planPayerChange } from "@/lib/payments";
import { withErrorHandling, jsonError } from "@/lib/apiHelpers";

export async function PUT(request, { params }) {
  return withErrorHandling(async () => {
    const { id } = await params;
    const { payerName } = await request.json();
    if (!payerName || !payerName.trim()) return jsonError("缺少付款人", 400);

    const found = await sql`select * from groups where id = ${id}`;
    if (found.length === 0) return jsonError("找不到這團", 404);
    // 原付款人變成欠新付款人、新付款人不欠自己、舊回報作廢（算法與理由見 lib/payments.js）。
    // 用單句 SQL 原子地套用，不整欄覆蓋，才不會蓋掉別人同時的付款操作。
    const plan = planPayerChange(mapGroup(found[0]), payerName.trim());
    const rows = await sql`
      update groups set
        payer_name = ${plan.payerName},
        payer_confirmed = true,
        paid_status = (paid_status - ${plan.removePaid}::text[]) || ${JSON.stringify(plan.addPaid)}::jsonb,
        payment_claims = payment_claims - ${plan.clearPeople}::text[],
        payment_rejects = payment_rejects - ${plan.clearPeople}::text[]
      where id = ${id} returning *
    `;
    if (rows.length === 0) return jsonError("找不到這團", 404);
    await safeSyncLedgerShares(rows[0]);
    return NextResponse.json(mapGroup(rows[0]));
  });
}
