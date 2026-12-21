// 「同一個營業日」的判斷，給一鍵開團網址用：
// 同一個營業日內再點同一家店的連結 → 看那天的結單收據；
// 換日之後 → 直接開新團。
// 換日時間是台灣時間早上 06:00（交接前的人可以先開新單）；要改只改這個數字。
export const DAY_CHANGE_HOUR = 6;

const TAIPEI_OFFSET_HOURS = 8; // 台灣沒有日光節約時間，固定 UTC+8
const DAY_MS = 24 * 60 * 60 * 1000;

// 回傳「第幾個營業日」的整數編號，同一編號 = 同一個營業日
export function businessDayIndex(time) {
  const ms = new Date(time).getTime();
  if (Number.isNaN(ms)) return NaN;
  return Math.floor((ms + (TAIPEI_OFFSET_HOURS - DAY_CHANGE_HOUR) * 60 * 60 * 1000) / DAY_MS);
}

// closedAt 與 now 是否屬於同一個營業日；沒有結單時間就當作不是（會開新團）
export function isSameBusinessDay(closedAt, now = new Date()) {
  if (!closedAt) return false;
  const a = businessDayIndex(closedAt);
  const b = businessDayIndex(now);
  return !Number.isNaN(a) && a === b;
}
