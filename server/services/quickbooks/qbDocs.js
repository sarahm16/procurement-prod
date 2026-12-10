// services/quickbooks/qbDocs.js
//
// QuickBooks invoices and bills, and the lists finance picks from (Products/
// Services, Classes, expense accounts). Uses the token and request helpers in
// qbApi.js, so there's still no CORS proxy and no token in the browser.
//
// .env (optional, both default to what the old app sent):
//   QB_BILL_TERM_ID   SalesTermRef on bills   (default "3")
//   QB_AP_ACCOUNT_ID  APAccountRef on bills   (default "19", Accounts Payable)
import { QuickBooksError, qbQuery, qbRequest } from "./qbApi.js";

const MINOR_VERSION = 75;
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/* ── Lists ────────────────────────────────────────────────────────────── */

// The lists change rarely; keep them for 10 minutes so opening a dialog is quick.
const LIST_TTL_MS = 10 * 60 * 1000;
let listCache = null; // { at, data }

const pick = (r) => ({ id: String(r.Id), name: r.FullyQualifiedName ?? r.Name });

/**
 * { items, classes, accounts }:
 *   items     active Products/Services (for invoice lines)
 *   classes   active Classes
 *   accounts  active expense / cost-of-goods accounts (a bill's Category)
 */
export async function getLists({ force = false } = {}) {
  if (!force && listCache && Date.now() - listCache.at < LIST_TTL_MS) return listCache.data;
  const [items, classes, accounts] = await Promise.all([
    qbQuery("SELECT * FROM Item WHERE Active = true MAXRESULTS 1000"),
    qbQuery("SELECT * FROM Class WHERE Active = true MAXRESULTS 1000"),
    qbQuery("SELECT * FROM Account WHERE Active = true MAXRESULTS 1000"),
  ]);
  const data = {
    items: (items.Item ?? [])
      .filter((i) => i.Type !== "Category")
      .map(pick)
      .sort((a, b) => a.name.localeCompare(b.name)),
    classes: (classes.Class ?? []).map(pick).sort((a, b) => a.name.localeCompare(b.name)),
    accounts: (accounts.Account ?? [])
      .filter((a) => ["Expense", "Cost of Goods Sold", "Other Expense"].includes(a.AccountType))
      .map((a) => ({ ...pick(a), number: a.AcctNum ?? null }))
      .sort((a, b) => (a.number ?? a.name).localeCompare(b.number ?? b.name, undefined, { numeric: true })),
  };
  listCache = { at: Date.now(), data };
  return data;
}

/* ── Reading ──────────────────────────────────────────────────────────── */

export const statusFor = (total, balance) =>
  round2(balance) <= 0 ? "Paid" : round2(balance) < round2(total) ? "Partly paid" : "Unpaid";

const docOf = (d) =>
  d && {
    id: String(d.Id),
    doc_number: d.DocNumber ?? null,
    total: round2(d.TotalAmt),
    balance: round2(d.Balance),
    status: statusFor(d.TotalAmt, d.Balance),
    customer_id: d.CustomerRef?.value ?? null,
    vendor_id: d.VendorRef?.value ?? null,
    txn_date: d.TxnDate ?? null,
  };

/** An invoice or bill by QuickBooks Id, or null if there isn't one. */
export async function getDoc(kind, id) {
  const entity = kind === "invoice" ? "Invoice" : "Bill";
  if (!/^\d+$/.test(String(id))) return null;
  const res = await qbQuery(`SELECT * FROM ${entity} WHERE Id = '${id}'`);
  return docOf(res[entity]?.[0]);
}

/** Several at once (for the paid check): { [id]: doc }. */
export async function getDocs(kind, ids) {
  const entity = kind === "invoice" ? "Invoice" : "Bill";
  const clean = [...new Set(ids.map(String).filter((i) => /^\d+$/.test(i)))];
  if (!clean.length) return {};
  const res = await qbQuery(`SELECT * FROM ${entity} WHERE Id IN (${clean.map((i) => `'${i}'`).join(", ")})`);
  return Object.fromEntries((res[entity] ?? []).map((d) => [String(d.Id), docOf(d)]));
}

/**
 * The QuickBooks Id from a pasted link, or a bare Id. Handles the links the
 * QuickBooks app gives (…/app/invoice?txnId=123) and older ones (…?Id=123).
 */
export function idFromLink(text) {
  const t = String(text ?? "").trim();
  if (/^\d+$/.test(t)) return t;
  const m = t.match(/[?&#](?:txnId|txnid|TxnId|Id|id)=(\d+)/);
  return m ? m[1] : null;
}

export const linkFor = (kind, id) => `https://qbo.intuit.com/app/${kind === "invoice" ? "invoice" : "bill"}?txnId=${id}`;

/* ── Creating ─────────────────────────────────────────────────────────── */

const post = (path, payload) => qbRequest("POST", `${path}?minorversion=${MINOR_VERSION}`, payload);

/**
 * Create an invoice. lines: [{ description, qty, unit_price, item_id, class_id }]
 * QuickBooks wants Amount = Qty × UnitPrice exactly, so the amount is worked
 * out here from the two.
 */
export async function createInvoice({ customerId, lines, dueDate, docNumber, shipAddr }) {
  const payload = {
    CustomerRef: { value: String(customerId) },
    CurrencyRef: { value: "USD" },
    ...(dueDate && { DueDate: dueDate }),
    ...(docNumber && { DocNumber: String(docNumber).slice(0, 21) }),
    ...(shipAddr && { ShipAddr: shipAddr }),
    Line: lines.map((l, i) => ({
      LineNum: i + 1,
      Description: l.description ?? "",
      Amount: round2(Number(l.qty) * Number(l.unit_price)),
      DetailType: "SalesItemLineDetail",
      SalesItemLineDetail: {
        ItemRef: { value: String(l.item_id) },
        ...(l.class_id && { ClassRef: { value: String(l.class_id) } }),
        Qty: Number(l.qty),
        UnitPrice: Number(l.unit_price),
      },
    })),
  };
  const body = await post("/invoice", payload);
  if (!body?.Invoice?.Id) throw new QuickBooksError(502, "QuickBooks didn't return the new invoice");
  return docOf(body.Invoice);
}

/** Create a bill. lines: [{ description, amount }] all on one category and class. */
export async function createBill({ vendorId, customerId, accountId, classId, lines, dueDate, docNumber, memo }) {
  const payload = {
    VendorRef: { value: String(vendorId) },
    SalesTermRef: { value: process.env.QB_BILL_TERM_ID || "3" },
    APAccountRef: { value: process.env.QB_AP_ACCOUNT_ID || "19" },
    CurrencyRef: { value: "USD" },
    ...(dueDate && { DueDate: dueDate }),
    DocNumber: String(docNumber).slice(0, 21),
    ...(memo && { PrivateNote: String(memo).slice(0, 4000) }),
    Line: lines.map((l, i) => ({
      LineNum: i + 1,
      Description: l.description ?? "",
      Amount: round2(l.amount),
      DetailType: "AccountBasedExpenseLineDetail",
      AccountBasedExpenseLineDetail: {
        AccountRef: { value: String(accountId) },
        ...(classId && { ClassRef: { value: String(classId) } }),
        // The site, so the cost shows against the job in QuickBooks.
        ...(customerId && { CustomerRef: { value: String(customerId) } }),
      },
    })),
  };
  const body = await post("/bill", payload);
  if (!body?.Bill?.Id) throw new QuickBooksError(502, "QuickBooks didn't return the new bill");
  return docOf(body.Bill);
}
