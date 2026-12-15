import { sql } from "@/lib/db";
import { mapGroup } from "@/lib/mappers";
import { computeShares } from "@/lib/billText";

// 記帳系統要追蹤的人（逗號分隔），例如 LEDGER_TRACK_NAMES="強,小強"
// 沒設定就什麼都不存，揪呷團照常運作。
export function trackedNames() {
  return (process.env.LEDGER_TRACK_NAMES || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

// 依團目前的狀態更新快照：已結單就寫入（或覆蓋）追蹤對象的份額，
// 其他狀態（取消、重新開團）就把這團的快照刪掉，等下次結單再寫。
// 快照失敗不能影響結單本身，所以呼叫端都會包 try/catch。
export async function syncLedgerShares(groupOrRow) {
  const names = trackedNames();
  if (names.length === 0) return { written: 0 };
  const group = groupOrRow.memberOrders ? groupOrRow : mapGroup(groupOrRow);

  if (group.status !== "closed" || !group.closedAt) {
    await sql`delete from ledger_shares where group_id = ${group.id}`;
    return { written: 0 };
  }

  const { grand, payer, shares } = computeShares(group);
  let written = 0;
  for (const name of names) {
    const mine = shares[name];
    if (!mine) {
      // 原本有點、後來刪掉（或改成不用餐）的話，舊快照要清掉
      await sql`delete from ledger_shares where group_id = ${group.id} and person = ${name}`;
      continue;
    }
    await sql`
      insert into ledger_shares
        (group_id, person, store_name, group_name, payer_name, grand_total, share, items, closed_at, updated_at)
      values
        (${group.id}, ${name}, ${group.storeName}, ${group.groupName}, ${payer}, ${grand},
         ${mine.amount}, ${JSON.stringify(mine.items)}::jsonb, ${group.closedAt}, now())
      on conflict (group_id, person) do update set
        store_name = excluded.store_name, group_name = excluded.group_name,
        payer_name = excluded.payer_name, grand_total = excluded.grand_total,
        share = excluded.share, items = excluded.items,
        closed_at = excluded.closed_at, updated_at = now()
    `;
    written += 1;
  }
  return { written };
}

export async function safeSyncLedgerShares(group) {
  try {
    return await syncLedgerShares(group);
  } catch (e) {
    console.error("ledger_shares 快照失敗：", e);
    return { written: 0, error: e?.message || String(e) };
  }
}
