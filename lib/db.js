import { neon } from "@neondatabase/serverless";

let client = null;

/**
 * 取得可執行 SQL 的 tagged-template 函式。
 * 用法：await sql`select * from menus where id = ${id}`
 * 延遲到第一次呼叫才讀取 DATABASE_URL，避免在 build 階段（還沒有設定環境變數時）就出錯。
 */
export function sql(strings, ...values) {
  if (!client) {
    if (!process.env.DATABASE_URL) {
      throw new Error("尚未設定 DATABASE_URL 環境變數，請確認 Vercel 專案的 Environment Variables。");
    }
    client = neon(process.env.DATABASE_URL);
  }
  return client(strings, ...values);
}

/**
 * 把多句 SQL 包成同一個交易：全部成功或全部不做。
 * 用法：await transaction([sql`update ...`, sql`update ...`])  —— 陣列裡的 sql`` 不要加 await。
 */
export async function transaction(queries) {
  // queries 是呼叫端用 sql`` 組出來的，那時 client 就已經建立好了
  if (!client) throw new Error("transaction 需要先用 sql`` 組好查詢");
  return client.transaction(queries);
}
