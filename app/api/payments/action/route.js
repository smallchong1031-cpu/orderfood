import { NextResponse } from "next/server";
import { sql } from "@/lib/db";
import { mapGroup } from "@/lib/mappers";
import { checkPaymentAction } from "@/lib/payments";
import { withErrorHandling, jsonError } from "@/lib/apiHelpers";

// 付款回報流程的四個動作：claim（我已付款）、unclaim（撤回）、confirm（確認收到）、reject（還沒收到）。
// body：{ action, groupId, person, actor }
//   person＝這筆款項是誰欠的；actor＝按按鈕的人（網站沒有登入，只能靠暱稱，所以伺服器至少核對身分是否合理）。
// 每個動作都是「明確設定狀態」，並且用單句 SQL 原子地改，兩個人同時按不同的人不會互相覆蓋。
export async function POST(request) {
  return withErrorHandling(async () => {
    const { action, groupId, person, actor } = await request.json();
    if (!groupId) return jsonError("缺少 groupId", 400);

    const found = await sql`select * from groups where id = ${groupId}`;
    if (found.length === 0) return jsonError("找不到這團", 404);
    const check = checkPaymentAction(mapGroup(found[0]), action, actor, person);
    if (!check.ok) return jsonError(check.error, check.status);
    if (check.noop) return NextResponse.json({ ok: true, noop: true });

    if (action === "claim") {
      await sql`
        update groups set
          payment_claims = jsonb_set(payment_claims, array[${person}]::text[], to_jsonb(now()::text), true),
          payment_rejects = payment_rejects - ${person}
        where id = ${groupId} and status = 'closed' and not (paid_status ? ${person})
      `;
    } else if (action === "unclaim") {
      await sql`
        update groups set payment_claims = payment_claims - ${person}
        where id = ${groupId} and not (paid_status ? ${person})
      `;
    } else if (action === "confirm") {
      await sql`
        update groups set
          paid_status = jsonb_set(paid_status, array[${person}]::text[], 'true'::jsonb, true),
          payment_claims = payment_claims - ${person},
          payment_rejects = payment_rejects - ${person},
          payer_confirmed = true
        where id = ${groupId}
      `;
    } else {
      // reject：只有待確認的才會走到這裡；已收款的 SQL 條件也會擋住，不會被翻回去
      await sql`
        update groups set
          payment_claims = payment_claims - ${person},
          payment_rejects = jsonb_set(payment_rejects, array[${person}]::text[], to_jsonb(now()::text), true),
          payer_confirmed = true
        where id = ${groupId} and not (paid_status ? ${person})
      `;
    }
    return NextResponse.json({ ok: true });
  });
}
