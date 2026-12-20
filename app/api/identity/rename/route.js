import { NextResponse } from "next/server";
import { sql, transaction } from "@/lib/db";
import { mapGroup } from "@/lib/mappers";
import { trackedNames } from "@/lib/ledger";
import { planRename } from "@/lib/payments";
import { withErrorHandling, jsonError } from "@/lib/apiHelpers";

// 改自己的暱稱：還沒結清的團（開團中、或已結單但有人沒付）裡的名字一起改，
// 這樣訂單、付款狀態、先付款人都不會因為改名而消失。已結清的舊團不動。
// 所有更新放在同一個交易裡，要嘛全改、要嘛全不改。
// 已知限制：先讀再寫，改名的那一瞬間如果剛好有人在改同一團的訂單，那一筆可能被蓋掉（機率極低）。
export async function POST(request) {
  return withErrorHandling(async () => {
    const { from, to } = await request.json();

    const groups = (await sql`select * from groups where status in ('open', 'closed')`).map(mapGroup);
    const profiles = (await sql`select name from payment_profiles`).map((r) => r.name);
    const plan = planRename({ from, to, groups, profiles, tracked: trackedNames() });
    if (!plan.ok) return jsonError(plan.error, plan.status);
    if (plan.noop) return NextResponse.json({ ok: true, renamedGroups: 0 });

    const queries = plan.updates.map(({ id, next }) => sql`
      update groups set
        member_orders = ${JSON.stringify(next.memberOrders)}::jsonb,
        paid_status = ${JSON.stringify(next.paidStatus)}::jsonb,
        payment_claims = ${JSON.stringify(next.paymentClaims)}::jsonb,
        payment_rejects = ${JSON.stringify(next.paymentRejects)}::jsonb,
        payer_name = ${next.payerName},
        creator_name = ${next.creatorName},
        extra_charges = ${JSON.stringify(next.extraCharges)}::jsonb
      where id = ${id}
    `);
    if (plan.renameProfile) {
      queries.push(sql`update payment_profiles set name = ${to.trim()} where name = ${from.trim()}`);
    }
    if (queries.length) await transaction(queries);
    return NextResponse.json({ ok: true, renamedGroups: plan.updates.length });
  });
}
