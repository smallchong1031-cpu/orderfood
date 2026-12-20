// 執行：node --test tests/
// 這些測試守的是「錢的邏輯」：算錯金額、重複按翻轉狀態、被冒用、改名弄丟資料，都會讓測試失敗。
import test from "node:test";
import assert from "node:assert/strict";
import {
  buildMyPayments, checkPaymentAction, isSettled, isUnsettled, planPayerChange,
  planRename, renameInGroup, summarizeItems, formatTaipei, stateOf,
} from "../lib/payments.js";

const item = (name, price, qty = 1) => ({ name, price, qty, options: [], note: "" });
const order = (...items) => ({ items, total: items.reduce((s, i) => s + i.price * i.qty, 0) });

// 強先付款；小美 90、阿強 120，另有平分的外送費 30（3 人點餐 → 每人 10）與只加給阿強的 5 元
function makeGroup(over = {}) {
  return {
    id: "g1", storeName: "克里姆", groupName: "克里姆 揪團", creatorName: "強", payerName: "強",
    status: "closed", closedAt: "2026-12-18T14:24:00.000Z",
    memberOrders: {
      強: order(item("雞腿飯", 100)),
      小美: order(item("紅醬義大利麵", 80)),
      阿強: order(item("牛排套餐", 100), item("例湯", 20), item("紅茶", 10)),
    },
    paidStatus: {}, paymentClaims: {}, paymentRejects: {}, payerConfirmed: false,
    extraCharges: [
      { id: "e1", label: "外送費", amount: 30, appliesTo: "all" },
      { id: "e2", label: "加購", amount: 5, appliesTo: "阿強" },
    ],
    ...over,
  };
}

test("每人應付金額含平分與指定加價，付款人自己不算欠款", () => {
  const { owe } = buildMyPayments([makeGroup()], "小美");
  assert.equal(owe.length, 1);
  assert.equal(owe[0].amount, 90); // 80 + 30/3
  const a = buildMyPayments([makeGroup()], "阿強").owe[0];
  assert.equal(a.amount, 145); // 130 + 10 + 5
  assert.equal(buildMyPayments([makeGroup()], "強").owe.length, 0, "付款人不欠自己");
});

test("只有已結單的團才算欠款，開團中與已取消不算", () => {
  assert.equal(buildMyPayments([makeGroup({ status: "open" })], "小美").owe.length, 0);
  assert.equal(buildMyPayments([makeGroup({ status: "cancelled" })], "小美").owe.length, 0);
});

test("沒點餐或按了不用餐的人不欠錢", () => {
  const g = makeGroup();
  g.memberOrders["小美"] = { skipped: true, items: [], total: 0 };
  assert.equal(buildMyPayments([g], "小美").owe.length, 0);
  assert.equal(buildMyPayments([g], "路人").owe.length, 0);
});

test("已收款的就不再出現在欠款裡；待確認的仍留著並標記狀態", () => {
  const g = makeGroup({ paidStatus: { 小美: true }, paymentClaims: { 阿強: "t" } });
  assert.equal(buildMyPayments([g], "小美").owe.length, 0);
  const a = buildMyPayments([g], "阿強").owe[0];
  assert.equal(a.state, "claimed");
});

test("先付款人看得到所有還沒給錢的人：已回報的標待確認，沒回報的標未付，已收款的不列", () => {
  const g = makeGroup({ paymentClaims: { 阿強: "t" } });
  const { collect } = buildMyPayments([g], "強");
  assert.equal(collect.length, 1);
  const byPerson = Object.fromEntries(collect[0].rows.map((r) => [r.person, r]));
  assert.equal(byPerson["阿強"].state, "claimed");
  assert.equal(byPerson["阿強"].amount, 145);
  assert.equal(byPerson["小美"].state, "unpaid", "沒回報的人也要列出來，先付款人才知道還缺誰");
  assert.equal(byPerson["強"], undefined, "付款人自己不列");
  const paid = makeGroup({ paidStatus: { 小美: true, 阿強: true } });
  assert.equal(buildMyPayments([paid], "強").collect.length, 0, "全部收齊就沒有東西要顯示");
  assert.equal(buildMyPayments([makeGroup({ status: "open" })], "強").collect.length, 0);
});

test("被退回的欠款會帶 rejected，欠款的人才看得到「說還沒收到」", () => {
  const g = makeGroup({ paymentRejects: { 小美: "t" } });
  assert.equal(buildMyPayments([g], "小美").owe[0].rejected, true);
});

test("回報：只有本人能回報；重複回報不會翻轉；已收款不能再回報", () => {
  const g = makeGroup();
  assert.equal(checkPaymentAction(g, "claim", "小美", "小美").ok, true);
  assert.equal(checkPaymentAction(g, "claim", "阿強", "小美").status, 403, "別人不能替我回報");
  const claimed = makeGroup({ paymentClaims: { 小美: "t" } });
  assert.equal(checkPaymentAction(claimed, "claim", "小美", "小美").noop, true);
  const paid = makeGroup({ paidStatus: { 小美: true } });
  assert.equal(checkPaymentAction(paid, "claim", "小美", "小美").noop, true, "已收款不能被降回待確認");
});

test("撤回：只能撤回待確認的，未回報時什麼都不做", () => {
  assert.equal(checkPaymentAction(makeGroup({ paymentClaims: { 小美: "t" } }), "unclaim", "小美", "小美").noop, undefined);
  assert.equal(checkPaymentAction(makeGroup(), "unclaim", "小美", "小美").noop, true);
});

test("確認與退回：只有先付款人可以；冒用被擋", () => {
  const g = makeGroup({ paymentClaims: { 阿強: "t" } });
  assert.equal(checkPaymentAction(g, "confirm", "阿強", "阿強").status, 403, "欠款的人不能自己確認自己");
  assert.equal(checkPaymentAction(g, "confirm", "小美", "阿強").status, 403);
  assert.equal(checkPaymentAction(g, "confirm", "強", "阿強").ok, true);
  assert.equal(checkPaymentAction(g, "reject", "強", "阿強").ok, true);
});

test("確認重複按不翻轉；退回不能把已收款翻回去", () => {
  const paid = makeGroup({ paidStatus: { 阿強: true } });
  assert.equal(checkPaymentAction(paid, "confirm", "強", "阿強").noop, true);
  assert.equal(checkPaymentAction(paid, "reject", "強", "阿強").noop, true);
  assert.equal(checkPaymentAction(makeGroup(), "reject", "強", "阿強").noop, true, "沒回報就不用退回");
});

test("動作只能用在已結單的團、有點餐的人、非付款人", () => {
  assert.equal(checkPaymentAction(makeGroup({ status: "open" }), "claim", "小美", "小美").status, 409);
  assert.equal(checkPaymentAction(makeGroup(), "claim", "路人", "路人").status, 404);
  assert.equal(checkPaymentAction(makeGroup(), "claim", "強", "強").status, 400);
  assert.equal(checkPaymentAction(makeGroup(), "dance", "強", "小美").status, 400);
});

test("結清判斷不把先付款人自己算進去；有人沒付就不算結清", () => {
  assert.equal(isSettled(makeGroup()), false);
  assert.equal(isSettled(makeGroup({ paidStatus: { 小美: true, 阿強: true } })), true, "付款人沒勾自己也算結清");
  assert.equal(isSettled(makeGroup({ paidStatus: { 小美: true }, paymentClaims: { 阿強: "t" } })), false, "待確認不算收到錢");
  assert.equal(isSettled(makeGroup({ status: "open" })), false);
});

test("改付款人：原付款人變成欠款，新付款人不欠自己，舊回報作廢", () => {
  const g = makeGroup({ paidStatus: { 強: true }, paymentClaims: { 小美: "t" } });
  const plan = planPayerChange(g, "小美");
  assert.deepEqual(plan.removePaid, ["強"]);
  assert.deepEqual(plan.addPaid, { 小美: true });
  assert.deepEqual([...plan.clearPeople].sort(), ["強", "小美"].sort());
  // 套用後：原付款人要付自己那份給小美
  const after = { ...g, payerName: "小美", paidStatus: { 小美: true }, paymentClaims: {} };
  const owe = buildMyPayments([after], "強").owe;
  assert.equal(owe.length, 1);
  assert.equal(owe[0].amount, 110); // 100 + 10
  assert.equal(buildMyPayments([after], "小美").owe.length, 0);
});

test("改付款人：付款人沒點餐就沒有欠款要處理；開團中的團只改付款人", () => {
  const g = makeGroup();
  g.memberOrders["強"] = { skipped: true, items: [], total: 0 };
  assert.deepEqual(planPayerChange(g, "小美").removePaid, []);
  const open = planPayerChange(makeGroup({ status: "open" }), "小美");
  assert.deepEqual([open.removePaid, open.addPaid, open.clearPeople], [[], {}, []]);
  assert.equal(planPayerChange(makeGroup(), "強").removePaid.length, 0, "換成同一人不動任何東西");
});

test("改暱稱：訂單、付款狀態、回報、付款人、發起人、額外費用全部連動", () => {
  const g = makeGroup({ creatorName: "小美", payerName: "小美", paidStatus: { 強: true }, paymentClaims: { 阿強: "t" }, paymentRejects: { 強: "t" } });
  g.extraCharges[1].appliesTo = "小美";
  const next = renameInGroup(g, "小美", "美美");
  assert.ok(next.memberOrders["美美"] && !next.memberOrders["小美"]);
  assert.equal(next.payerName, "美美");
  assert.equal(next.creatorName, "美美");
  assert.equal(next.extraCharges[1].appliesTo, "美美");
  assert.equal(next.memberOrders["美美"].total, 80, "訂單內容不變");
  assert.equal(renameInGroup(g, "路人", "新人"), null, "跟他無關的團不動");
});

test("改暱稱：只動沒結清的團，已結清與已取消的不動", () => {
  const unsettled = makeGroup({ id: "a" });
  const settled = makeGroup({ id: "b", paidStatus: { 小美: true, 阿強: true } });
  const cancelled = makeGroup({ id: "c", status: "cancelled" });
  const plan = planRename({ from: "小美", to: "美美", groups: [unsettled, settled, cancelled] });
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.updates.map((u) => u.id), ["a"]);
  assert.equal(isUnsettled(settled), false);
});

test("改暱稱：新名字已被別人用、或已有收款設定，必須拒絕（否則兩人資料會被合併）", () => {
  const g = makeGroup();
  assert.equal(planRename({ from: "小美", to: "阿強", groups: [g] }).ok, false);
  assert.equal(planRename({ from: "小美", to: "新人", groups: [g], profiles: ["新人"] }).ok, false);
  const ok = planRename({ from: "小美", to: "新人", groups: [g], profiles: ["小美"] });
  assert.equal(ok.ok, true);
  assert.equal(ok.renameProfile, true, "收款設定要跟著改名");
});

test("改暱稱：記帳追蹤名單內的稱呼不能改（改了記帳快照會被清掉）", () => {
  const g = makeGroup();
  const r = planRename({ from: "強", to: "強哥", groups: [g], tracked: ["強"] });
  assert.equal(r.ok, false);
  assert.match(r.error, /記帳/);
  assert.equal(planRename({ from: "小美", to: "強", groups: [g], tracked: ["強"] }).ok, false, "也不能改成被追蹤的名字");
  assert.equal(planRename({ from: "強", to: "強", groups: [g], tracked: ["強"] }).noop, true);
});

test("品項摘要最多兩樣，超過用「等 N 項」", () => {
  const mk = (n) => ({ items: Array.from({ length: n }, (_, i) => ({ name: `品${i + 1}`, qty: i + 1 })) });
  assert.equal(summarizeItems(mk(0)), "");
  assert.equal(summarizeItems(mk(2)), "品1 ×1、品2 ×2");
  assert.equal(summarizeItems(mk(5)), "品1 ×1、品2 ×2 …等 5 項");
  assert.equal(summarizeItems(undefined), "");
});

test("結單時間用台灣時間顯示（伺服器是 UTC）", () => {
  assert.deepEqual(formatTaipei("2026-12-18T14:24:00.000Z"), { date: "12/18", time: "22:24" });
  assert.deepEqual(formatTaipei("2026-12-18T16:05:00.000Z"), { date: "12/19", time: "00:05" });
});

test("stateOf：已收款優先於待確認", () => {
  assert.equal(stateOf({ paidStatus: { a: true }, paymentClaims: { a: "t" } }, "a"), "paid");
});
