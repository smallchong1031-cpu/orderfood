// 執行：node --test tests/businessDay.test.mjs
// 守的是「點店家連結會進舊收據還是開新團」：換日界線錯了，大家會看不到當天收據，或昨天的收據擋住今天的新單。
import test from "node:test";
import assert from "node:assert/strict";
import { isSameBusinessDay } from "../lib/businessDay.js";

// 台灣時間 → ISO（UTC+8）
const tw = (s) => new Date(`${s}+08:00`);

test("同一天晚上結單、當晚再點 → 同一個營業日（進收據）", () => {
  assert.equal(isSameBusinessDay(tw("2026-12-20T19:30:00"), tw("2026-12-20T23:00:00")), true);
});

test("晚上結單、隔天凌晨 02:00 再點 → 仍是同一個營業日（夜班不會一直開出新團）", () => {
  assert.equal(isSameBusinessDay(tw("2026-12-20T19:30:00"), tw("2026-12-21T02:00:00")), true);
});

test("隔天 05:59 仍算同一個營業日，06:00 起換日（開新團）", () => {
  const closed = tw("2026-12-20T19:30:00");
  assert.equal(isSameBusinessDay(closed, tw("2026-12-21T05:59:00")), true);
  assert.equal(isSameBusinessDay(closed, tw("2026-12-21T06:00:00")), false);
  assert.equal(isSameBusinessDay(closed, tw("2026-12-21T06:01:00")), false);
});

test("凌晨 05:50 結單、06:10 再點 → 已換日（開新團）", () => {
  assert.equal(isSameBusinessDay(tw("2026-12-21T05:50:00"), tw("2026-12-21T06:10:00")), false);
});

test("早上 09:00 結單、中午再點 → 同一個營業日", () => {
  assert.equal(isSameBusinessDay(tw("2026-12-21T09:00:00"), tw("2026-12-21T12:00:00")), true);
});

test("昨天結單、今天午餐再點 → 開新團", () => {
  assert.equal(isSameBusinessDay(tw("2026-12-20T19:30:00"), tw("2026-12-21T11:00:00")), false);
});

test("沒有結單時間 → 不當作同一天（開新團）", () => {
  assert.equal(isSameBusinessDay(null, tw("2026-12-21T11:00:00")), false);
});

test("接受資料庫回傳的 ISO 字串與 Date 兩種格式", () => {
  assert.equal(isSameBusinessDay("2026-12-20T11:30:00.000Z", tw("2026-12-20T23:00:00")), true);
});
