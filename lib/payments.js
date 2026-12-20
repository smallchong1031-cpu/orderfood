// 付款回報與確認的商業邏輯（純函式，不碰資料庫，方便單獨測試）。
//
// 每個人在每一團有三種狀態：
//   paid    已收款：paid_status[person] 為真（先付款人確認過、或先付款人自己直接勾選）
//   claimed 待確認：欠款的人按了「我已付款」，payment_claims[person] 有值，等先付款人核對
//   unpaid  未付
// 「待確認」刻意不塞進 paid_status：現有收據畫面把 paid_status 任何有值的人都當成已付款。
//
// 動作（claim / unclaim / confirm / reject）都是「明確設定狀態」，不是切換，重複按不會翻轉。
// 身分沒有驗證（網站只靠手機裡存的暱稱），所以伺服器至少要求：
//   回報／撤回 → 動作者必須就是欠款的本人；確認／退回 → 動作者必須是這團的先付款人。

import { computeShares } from "./billText.js";

export function payerOf(group) {
  return group.payerName || group.creatorName;
}

// 有點餐（沒按「不用餐」）的人
export function orderedPeople(group) {
  return Object.entries(group.memberOrders || {})
    .filter(([, o]) => o && !o.skipped)
    .map(([p]) => p);
}

export function stateOf(group, person) {
  if ((group.paidStatus || {})[person]) return "paid";
  if ((group.paymentClaims || {})[person]) return "claimed";
  return "unpaid";
}

// 已結單的團是否已經結清：每個有點餐、且不是先付款人的人都已收款。
// 先付款人不欠自己，所以不算。
export function isSettled(group) {
  if (group.status !== "closed") return false;
  const payer = payerOf(group);
  return orderedPeople(group).every((p) => p === payer || stateOf(group, p) === "paid");
}

// 品項摘要：最多兩樣，其餘「…等 N 項」。選項與備註太長，不放進來。
export function summarizeItems(order) {
  const names = ((order && order.items) || []).map((i) => `${i.name} ×${i.qty}`);
  return names.length <= 2 ? names.join("、") : `${names.slice(0, 2).join("、")} …等 ${names.length} 項`;
}

// 日期時間一律用台灣時間（伺服器在 UTC，直接格式化會差 8 小時）
export function formatTaipei(iso) {
  if (!iso) return { date: "", time: "" };
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Taipei", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
  }).formatToParts(new Date(iso));
  const get = (t) => parts.find((p) => p.type === t)?.value || "";
  const hour = get("hour") === "24" ? "00" : get("hour");
  return { date: `${get("month")}/${get("day")}`, time: `${hour}:${get("minute")}` };
}

// 團名跟系統預設的「店名 揪團」一樣就不用顯示；有人自己取了別的名字才顯示。
function customName(group) {
  return group.groupName === `${group.storeName} 揪團` ? null : group.groupName;
}

// 我的待付款（owe），以及我當先付款人的團裡還沒收到錢的人（collect，含已回報與未回報）。只看已結單的團。
export function buildMyPayments(groups, me) {
  const owe = [];
  const collect = [];
  for (const g of groups) {
    if (g.status !== "closed") continue;
    const payer = payerOf(g);
    const { shares } = computeShares(g);
    const base = {
      groupId: g.id,
      storeName: g.storeName,
      groupName: g.groupName,
      customName: customName(g),
      ...formatTaipei(g.closedAt),
      payer,
    };
    const orderOf = (p) => (g.memberOrders || {})[p];

    if (me !== payer && shares[me] && stateOf(g, me) !== "paid") {
      owe.push({
        ...base,
        payerConfirmed: !!g.payerConfirmed,
        amount: shares[me].amount,
        items: summarizeItems(orderOf(me)),
        state: stateOf(g, me),
        rejected: !!(g.paymentRejects || {})[me],
      });
    }
    if (payer === me) {
      // 先付款人看到所有還沒收到錢的人：已回報的（claimed）等他確認，還沒回報的（unpaid）只是提醒他還缺誰
      const rows = orderedPeople(g)
        .filter((p) => p !== me && stateOf(g, p) !== "paid")
        .map((p) => ({ person: p, amount: shares[p].amount, items: summarizeItems(orderOf(p)), state: stateOf(g, p) }));
      if (rows.length) collect.push({ ...base, rows });
    }
  }
  return { owe, collect };
}

// 檢查一個付款動作能不能做。回傳 { ok:true, noop? } 或 { ok:false, status, error }。
// noop＝已經是想要的狀態，什麼都不用寫（這就是「重複按不會翻轉」）。
export function checkPaymentAction(group, action, actor, person) {
  const fail = (status, error) => ({ ok: false, status, error });
  if (!["claim", "unclaim", "confirm", "reject"].includes(action)) return fail(400, "不認得的動作");
  if (!actor || !person) return fail(400, "缺少姓名");
  if (group.status !== "closed") return fail(409, "這團還沒結單，結單後才能回報付款");
  const payer = payerOf(group);
  if (person === payer) return fail(400, "先付款人不用付給自己");
  if (!orderedPeople(group).includes(person)) return fail(404, `${person} 這團沒有點餐`);

  const state = stateOf(group, person);
  if (action === "claim" || action === "unclaim") {
    if (actor !== person) return fail(403, "只有本人可以回報或撤回自己的付款");
    if (action === "claim") return state === "unpaid" ? { ok: true } : { ok: true, noop: true };
    return state === "claimed" ? { ok: true } : { ok: true, noop: true };
  }
  if (actor !== payer) return fail(403, `只有先付款人（${payer}）可以確認或退回`);
  if (action === "confirm") return state === "paid" ? { ok: true, noop: true } : { ok: true };
  // reject：只有「待確認」才能退回，已收款的不能被翻回去
  return state === "claimed" ? { ok: true } : { ok: true, noop: true };
}

// 改付款人時，各欄位要怎麼調整（只算「要刪／要加」，由 SQL 原子地套用，避免覆蓋別人同時的操作）。
//  - 原付款人本來不欠自己，現在變成欠新付款人：把他的已收款標記拿掉
//  - 新付款人不欠自己：標成已收款（現有收據的「已收齊」把所有點餐的人都算進去，這樣才算得對）
//  - 兩人的回報／退回紀錄都清掉（對象變了，舊的不算數）
// 只有已結單的團才需要調整；開團中的團只改付款人。
export function planPayerChange(group, newPayer) {
  const oldPayer = payerOf(group);
  const plan = { payerName: newPayer, removePaid: [], addPaid: {}, clearPeople: [] };
  if (group.status !== "closed" || newPayer === oldPayer) return plan;
  const people = orderedPeople(group);
  if (people.includes(oldPayer)) {
    plan.removePaid.push(oldPayer);
    plan.clearPeople.push(oldPayer);
  }
  if (people.includes(newPayer)) {
    plan.addPaid[newPayer] = true;
    plan.clearPeople.push(newPayer);
  }
  return plan;
}

/* ============================== 改暱稱連動 ============================== */

function mentions(group, name) {
  const has = (o) => !!o && Object.prototype.hasOwnProperty.call(o, name);
  return (
    has(group.memberOrders) || has(group.paidStatus) || has(group.paymentClaims) || has(group.paymentRejects) ||
    group.payerName === name || group.creatorName === name ||
    (group.extraCharges || []).some((c) => c.appliesTo === name)
  );
}

// 還沒結清的團：開團中，或已結單但還有人沒付。已取消、已結清的不動。
export function isUnsettled(group) {
  return group.status === "open" || (group.status === "closed" && !isSettled(group));
}

function renameKey(obj, from, to) {
  if (!obj || !Object.prototype.hasOwnProperty.call(obj, from)) return obj || {};
  const out = {};
  for (const [k, v] of Object.entries(obj)) out[k === from ? to : k] = v;
  return out;
}

// 這個團要改成什麼樣子；跟這個人無關就回傳 null
export function renameInGroup(group, from, to) {
  if (!mentions(group, from)) return null;
  return {
    memberOrders: renameKey(group.memberOrders, from, to),
    paidStatus: renameKey(group.paidStatus, from, to),
    paymentClaims: renameKey(group.paymentClaims, from, to),
    paymentRejects: renameKey(group.paymentRejects, from, to),
    payerName: group.payerName === from ? to : group.payerName,
    creatorName: group.creatorName === from ? to : group.creatorName,
    extraCharges: (group.extraCharges || []).map((c) => (c.appliesTo === from ? { ...c, appliesTo: to } : c)),
  };
}

// 改暱稱前的檢查與計畫。
// groups：所有團；profiles：已有收款設定的暱稱清單；tracked：記帳追蹤名單。
export function planRename({ from, to, groups, profiles = [], tracked = [] }) {
  const fail = (error) => ({ ok: false, status: 409, error });
  from = (from || "").trim();
  to = (to || "").trim();
  if (!from || !to) return { ok: false, status: 400, error: "缺少新舊稱呼" };
  if (from === to) return { ok: true, noop: true, updates: [], renameProfile: false };
  if (tracked.includes(from) || tracked.includes(to)) {
    return fail("這個稱呼綁定了記帳，不能直接改名，請先聯絡管理者");
  }
  const unsettled = groups.filter(isUnsettled);
  if (unsettled.some((g) => mentions(g, to))) return fail(`「${to}」已經有人在用，換一個稱呼吧`);
  if (profiles.includes(to)) return fail(`「${to}」已經有人設定了收款方式，換一個稱呼吧`);
  const updates = [];
  for (const g of unsettled) {
    const next = renameInGroup(g, from, to);
    if (next) updates.push({ id: g.id, next });
  }
  return { ok: true, updates, renameProfile: profiles.includes(from) };
}
