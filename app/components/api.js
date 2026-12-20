import { getMyName } from "./identity";

async function request(path, options = {}) {
  const res = await fetch(`/api${path}`, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  const text = await res.text();
  let body = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch (e) {
      body = null;
    }
  }
  if (!res.ok) {
    throw new Error((body && body.error) || `請求失敗 (${res.status})`);
  }
  return body;
}

function paymentAction(action, groupId, person) {
  return request("/payments/action", {
    method: "POST",
    body: JSON.stringify({ action, groupId, person, actor: getMyName() }),
  });
}

export const api = {
  listMenus: () => request("/menus"),
  getMenu: (id) => request(`/menus/${id}`),
  createMenu: (data) => request("/menus", { method: "POST", body: JSON.stringify(data) }),
  updateMenu: (id, data) => request(`/menus/${id}`, { method: "PUT", body: JSON.stringify(data) }),
  deleteMenu: (id) => request(`/menus/${id}`, { method: "DELETE" }),
  recognizeMenu: (data) => request("/menus/recognize", { method: "POST", body: JSON.stringify(data) }),
  startGroup: (menuId, data) => request(`/menus/${menuId}/start-group`, { method: "POST", body: JSON.stringify(data) }),

  listGroups: () => request("/groups"),
  getGroup: (id) => request(`/groups/${id}`),
  createGroup: (data) => request("/groups", { method: "POST", body: JSON.stringify(data) }),
  deleteGroup: (id) => request(`/groups/${id}`, { method: "DELETE" }),
  submitOrder: (id, data) => request(`/groups/${id}/order`, { method: "POST", body: JSON.stringify(data) }),
  closeGroup: (id, data) => request(`/groups/${id}/close`, { method: "POST", body: JSON.stringify(data) }),
  updatePayerName: (id, data) => request(`/groups/${id}/payer`, { method: "PUT", body: JSON.stringify(data) }),
  togglePaid: (id, data) => request(`/groups/${id}/paid`, { method: "POST", body: JSON.stringify(data) }),
  markAllPaid: (id) => request(`/groups/${id}/paid-all`, { method: "POST" }),
  reopenGroup: (id) => request(`/groups/${id}/reopen`, { method: "POST" }),
  setDeadline: (id, closeAt) =>
    request(`/groups/${id}/deadline`, { method: "PUT", body: JSON.stringify({ closeAt }) }),
  getBillText: (id) => request(`/groups/${id}/notify`),
  notifyLine: (id) => request(`/groups/${id}/notify`, { method: "POST" }),
  cancelGroup: (id, data) => request(`/groups/${id}/cancel`, { method: "POST", body: JSON.stringify(data || {}) }),
  updateExtraCharges: (id, extraCharges) =>
    request(`/groups/${id}/extra-charges`, { method: "PUT", body: JSON.stringify({ extraCharges }) }),

  // 付款回報與確認。身分沒有登入，所以每次都帶上「按按鈕的人」，伺服器會核對是不是本人／先付款人。
  getMyPayments: (name) => request(`/payments/mine?name=${encodeURIComponent(name)}`),
  claimPayment: (groupId, person) => paymentAction("claim", groupId, person),
  unclaimPayment: (groupId, person) => paymentAction("unclaim", groupId, person),
  confirmPayment: (groupId, person) => paymentAction("confirm", groupId, person),
  rejectPayment: (groupId, person) => paymentAction("reject", groupId, person),
  renameIdentity: (from, to) => request("/identity/rename", { method: "POST", body: JSON.stringify({ from, to }) }),

  getPaymentProfile: (name) => request(`/payment-profile/${encodeURIComponent(name)}`),
  savePaymentProfile: (name, data) =>
    request(`/payment-profile/${encodeURIComponent(name)}`, { method: "PUT", body: JSON.stringify(data) }),
  deletePaymentProfile: (name) => request(`/payment-profile/${encodeURIComponent(name)}`, { method: "DELETE" }),
};
