import { NextResponse } from "next/server";
import { sql } from "@/lib/db";
import { mapGroup } from "@/lib/mappers";
import { safeSyncLedgerShares } from "@/lib/ledger";
import { pushToLineTargets, buildBillText, getPayerProfile } from "@/lib/lineNotify";
import { DEFAULT_CLOSE_HOURS } from "@/lib/deadline";

// 把超過截止時間（close_at）還沒結單的團自動結單，並把帳單推到 LINE 群組。
// 舊資料沒有 close_at 的話，照以前的規則用「開團後 3 小時」。
// 付款人先預設為發起人，之後在收據上隨時可以改。
// 這支可以被兩種方式觸發：
//  1. 外部排程（GitHub Actions）帶 Authorization: Bearer <CRON_SECRET>
//  2. 網站自己在有人開頁面時順手呼叫（帶 ?self=1，不需要密碼，只做必要的事）
async function runAutoClose() {
  const due = await sql`
    select * from groups
    where status = 'open'
      and coalesce(close_at, created_at + make_interval(hours => ${DEFAULT_CLOSE_HOURS}::int)) < now()
    order by created_at asc
    limit 20
  `;
  if (due.length === 0) return { closed: 0, pushed: [] };

  let closed = 0;
  const pushed = [];
  for (const row of due) {
    const updated = await sql`
      update groups
      set status = 'closed', closed_at = now(),
          payer_name = coalesce(payer_name, creator_name)
      where id = ${row.id} and status = 'open'
      returning *
    `;
    if (updated.length === 0) continue;
    closed += 1;

    const group = mapGroup(updated[0]);
    await safeSyncLedgerShares(group);
    const hasOrders = Object.values(group.memberOrders || {}).some((o) => o && !o.skipped);
    if (!hasOrders) continue; // 沒人點餐就不用吵群組

    // 同上：推播會吃掉按人數計算的額度，預設不推，等人進網站自己把帳單貼到群組
    if (process.env.LINE_AUTO_PUSH !== "1") continue;

    const payerProfile = await getPayerProfile(group.payerName || group.creatorName);
    const result = await pushToLineTargets([{ type: "text", text: buildBillText(group, payerProfile) }]);
    pushed.push({ group: group.groupName, sent: result.sent, reason: result.reason || null });
  }
  // 把推送結果一起回傳，排程跑完才看得出帳單到底有沒有傳出去
  return { closed, pushed };
}

export async function GET(request) {
  const url = new URL(request.url);
  const isSelf = url.searchParams.get("self") === "1";
  const authHeader = request.headers.get("authorization");

  if (!isSelf && process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const result = await runAutoClose();
    return NextResponse.json(result);
  } catch (e) {
    console.error("auto-close 失敗：", e);
    return NextResponse.json({ error: e.message || "自動結單失敗" }, { status: 500 });
  }
}

export const POST = GET;
