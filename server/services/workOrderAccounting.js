// services/workOrderAccounting.js
//
// The client invoice and vendor bills for a work order: what they'd say
// (drafts), creating them in QuickBooks, linking ones made in QuickBooks,
// unlinking, checking what's been paid, and moving the finance status along.
//
// Where they live:
//   invoice   the parent of a job, or a standalone work order. A job's lines
//             are the parent's client prices, or its children's if the parent
//             has none.
//   bill      the work order that has the vendor: standalone, or each child.
//             A paid mobilization fee is taken off as its own line, so the
//             bill comes to what's still owed.
//
// Numbers, as in the old app:
//   invoice no.   the client's work order number (external_id) when there is one
//   bill no.      the vendor's invoice number, typed by finance (required)
//   bill memo     "NFC WO NFC-123456 | Client WO 98765"
import { logActivities, logActivity, moneyText } from "../utils/logActivity.js";
import * as qb from "./quickbooks/qbDocs.js";

const WORK_ORDER = 4;
const VENDOR = 1;
const PAID_FEE = "Paid";
const OPEN_FEE = ["Draft", "Sent", "Viewed", "Completed - Pending Payment"];

// Finance statuses, in workflow order (see the finance phase migration).
export const EARLY_FINANCE = ["Fin Open", "Waiting on Portal", "Waiting on NTE"];
export const INVOICED = "Invoiced / Billed";
export const CLIENT_PAID = "Client Paid";

// Don't ask QuickBooks about the same unpaid document more than every 10 minutes.
const RECHECK_MS = 10 * 60 * 1000;

export class AccountingError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const num = (v) => (v == null || v === "" ? null : Number(v));
const iso = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);
const dayRe = /^\d{4}-\d{2}-\d{2}$/;

/* ── Loading ──────────────────────────────────────────────────────────── */

const SERVICE_SELECT = {
  id: true,
  trade_id: true,
  client_price: true,
  vendor_price: true,
  description: true,
  quantity: true,
  unit: true,
  client_rate: true,
  vendor_rate: true,
  rate_item_id: true,
  Service: { select: { name: true } },
};
const VENDOR_SELECT = { id: true, company: true, quickbooks_id: true };

async function loadWorkOrder(prisma, id) {
  const wo = await prisma.workOrders.findUnique({
    where: { id: Number(id) },
    select: {
      id: true,
      work_order_number: true,
      external_id: true,
      scope_of_work: true,
      phase: true,
      parent_work_order_id: true,
      vendor_id: true,
      Status: { select: { name: true, phase: true } },
      Vendor: { select: VENDOR_SELECT },
      Services: { select: SERVICE_SELECT, orderBy: { id: "asc" } },
      Site: {
        select: {
          id: true,
          store: true,
          quickbooks_id: true,
          mailing_address: true,
          mailing_city: true,
          mailing_state: true,
          mailing_zipcode: true,
          Client: { select: { id: true, client: true, quickbooks_id: true } },
        },
      },
      Children: {
        select: {
          id: true,
          work_order_number: true,
          vendor_id: true,
          Vendor: { select: VENDOR_SELECT },
          Services: { select: SERVICE_SELECT, orderBy: { id: "asc" } },
          QuickBooksDocs: { include: { CreatedBy: { select: { name: true } } } },
        },
        orderBy: { id: "asc" },
      },
      QuickBooksDocs: { include: { CreatedBy: { select: { name: true } } } },
      MobilizationFees: {
        where: { status: { in: [PAID_FEE, ...OPEN_FEE] } },
        select: { id: true, vendor_id: true, amount: true, status: true, quickbooks_bill_id: true, date_paid: true },
      },
    },
  });
  if (!wo) throw new AccountingError(404, "Work order not found");
  return wo;
}

/** Trade defaults for these trade ids: { [trade_id]: row }. */
async function defaultsFor(prisma, tradeIds) {
  const ids = [...new Set(tradeIds.filter(Boolean))];
  if (!ids.length) return {};
  const rows = await prisma.quickBooksTradeDefaults.findMany({ where: { trade_id: { in: ids } } });
  return Object.fromEntries(rows.map((r) => [r.trade_id, r]));
}

const docView = (d) =>
  d ? {
    id: d.id,
    kind: d.kind,
    quickbooks_id: d.quickbooks_id,
    link: qb.linkFor(d.kind, d.quickbooks_id),
    doc_number: d.doc_number,
    source: d.source,
    total: num(d.total),
    balance: num(d.balance),
    status: d.status,
    paid_at: d.paid_at,
    created_at: d.created_at,
    created_by: d.CreatedBy?.name ?? null,
  } : null;

/* ── What the lines would be ──────────────────────────────────────────── */

/** "HVAC PM 4–10 tons", "Plumbing" */
const lineName = (s) => s.description || s.Service?.name || "Service";

/**
 * Client lines: one per service with a client price. A rate-card line keeps
 * its quantity and rate ("3 unit @ $300"); anything else is 1 × its price.
 */
function clientLines(services) {
  return services
    .filter((s) => num(s.client_price) != null && num(s.client_price) !== 0)
    .map((s) => {
      const qty = s.rate_item_id && num(s.quantity) ? num(s.quantity) : 1;
      const unitPrice = s.rate_item_id && num(s.client_rate) != null ? num(s.client_rate) : num(s.client_price);
      return {
        service_id: s.id,
        trade_id: s.trade_id,
        trade: s.Service?.name ?? null,
        description: lineName(s),
        qty,
        unit: s.rate_item_id ? s.unit : null,
        unit_price: round2(unitPrice),
        amount: round2(qty * unitPrice),
      };
    });
}

/** Vendor lines: one per service with a vendor price, as bill descriptions. */
function vendorLines(services, prefix) {
  return services
    .filter((s) => num(s.vendor_price) != null && num(s.vendor_price) !== 0)
    .map((s) => {
      const qty = num(s.quantity);
      const rate = num(s.vendor_rate);
      const detail =
        s.rate_item_id && qty && rate != null ? `: ${qty} ${s.unit ?? "unit"}${qty === 1 ? "" : "s"} × ${moneyText(rate)}` : "";
      return {
        service_id: s.id,
        trade_id: s.trade_id,
        description: `${prefix}${lineName(s)}${detail}`,
        amount: round2(s.vendor_price),
      };
    });
}

/** Which work orders have a vendor to bill: a job's children, or itself. */
function billTargets(wo) {
  if (wo.Children.length) return wo.Children.filter((c) => c.vendor_id);
  return wo.vendor_id ? [wo] : [];
}

/** The invoice draft for a parent or standalone work order. */
export async function invoiceDraft(prisma, id, wo = null) {
  wo = wo ?? (await loadWorkOrder(prisma, id));
  if (wo.parent_work_order_id) {
    throw new AccountingError(400, "The client is invoiced on the parent of this job", { parent_id: wo.parent_work_order_id });
  }
  // A job's client price is on the parent; if it isn't, it's on the children.
  let lines = clientLines(wo.Services);
  if (!lines.length && wo.Children.length) lines = wo.Children.flatMap((c) => clientLines(c.Services));
  const defaults = await defaultsFor(prisma, lines.map((l) => l.trade_id));
  lines = lines.map((l) => {
    const d = defaults[l.trade_id];
    return {
      ...l,
      item: d?.item_id ? { id: d.item_id, name: d.item_name } : null,
      class: d?.class_id ? { id: d.class_id, name: d.class_name } : null,
    };
  });

  const site = wo.Site;
  const problems = [];
  if (wo.phase !== "finance") problems.push("Send this work order to finance first");
  if (!site?.quickbooks_id) problems.push(`Link ${site?.store ?? "the site"} to QuickBooks first (QuickBooks Pre-Check)`);
  if (!lines.length) problems.push("There's no client price to invoice");
  return {
    customer: { site: site?.store ?? null, client: site?.Client?.client ?? null, quickbooks_id: site?.quickbooks_id ?? null },
    doc_number: wo.external_id ?? "",
    due_date: iso(new Date()),
    lines,
    total: round2(lines.reduce((t, l) => t + l.amount, 0)),
    problems,
  };
}

/** The bill draft for the work order with the vendor (standalone or a child). */
export async function billDraft(prisma, id, wo = null) {
  wo = wo ?? (await loadWorkOrder(prisma, id));
  if (wo.Children.length) throw new AccountingError(400, "Bills are on each child work order of this job");
  const vendor = wo.Vendor;
  const parent = wo.parent_work_order_id
    ? await prisma.workOrders.findUnique({ where: { id: wo.parent_work_order_id }, select: { external_id: true, work_order_number: true } })
    : null;
  const site = wo.Site;
  const prefix = [site?.Client?.client, site?.store].filter(Boolean).join(" ");

  let lines = vendorLines(wo.Services, prefix ? `${prefix} - ` : "");
  const workTotal = round2(lines.reduce((t, l) => t + l.amount, 0));
  // Paid mobilization fees come off the bill, each as its own line.
  const fees = wo.MobilizationFees.filter((f) => vendor && f.vendor_id === vendor.id);
  const paid = fees.filter((f) => f.status === PAID_FEE);
  const open = fees.filter((f) => f.status !== PAID_FEE);
  for (const f of paid) {
    lines.push({
      mobilization_fee_id: f.id,
      description: `Less mobilization fee paid${f.quickbooks_bill_id ? ` (QuickBooks bill ${f.quickbooks_bill_id})` : ""}`,
      amount: -round2(f.amount),
    });
  }
  const defaults = await defaultsFor(prisma, wo.Services.map((s) => s.trade_id));
  // The category and class come from the trade with the most money on the bill.
  const mainTrade = [...wo.Services]
    .filter((s) => num(s.vendor_price))
    .sort((a, b) => num(b.vendor_price) - num(a.vendor_price))[0]?.trade_id;
  const d = defaults[mainTrade];

  const total = round2(lines.reduce((t, l) => t + l.amount, 0));
  const problems = [];
  if (wo.phase !== "finance") problems.push("Send this work order to finance first");
  if (!vendor) problems.push("There's no vendor on this work order");
  else if (!vendor.quickbooks_id) problems.push(`Link ${vendor.company} to QuickBooks first (QuickBooks Pre-Check)`);
  if (!workTotal) problems.push("There's no vendor price to bill");
  if (workTotal && total < 0) problems.push(`The mobilization fees paid (${moneyText(workTotal - total)}) are more than the work (${moneyText(workTotal)})`);
  const warnings = open.map(
    (f) => `A ${moneyText(f.amount)} mobilization fee is ${f.status.toLowerCase()} but not paid, so it isn't taken off. Void it or pay it first if it shouldn't be paid on top.`,
  );
  const clientWo = parent ? parent.external_id : wo.external_id;
  return {
    vendor: vendor ? { id: vendor.id, company: vendor.company, quickbooks_id: vendor.quickbooks_id } : null,
    site: site?.store ?? null,
    due_date: iso(new Date()),
    memo: [`NFC WO ${wo.work_order_number}`, clientWo && `Client WO ${clientWo}`].filter(Boolean).join(" | "),
    account: d?.account_id ? { id: d.account_id, name: d.account_name } : null,
    class: d?.bill_class_id ? { id: d.bill_class_id, name: d.bill_class_name } : null,
    lines,
    work_total: workTotal,
    total,
    problems,
    warnings,
  };
}

/* ── The Accounting tab's view ───────────────────────────────────────── */

/**
 * Everything the Accounting tab shows for a work order, after checking
 * QuickBooks for payments (at most every 10 minutes per document):
 *   { invoice, bills: [{ work_order_id, work_order_number, vendor, amount, doc }],
 *     current_client_total, status_moved }
 */
export async function accountingView(prisma, id, { userId = null, check = true } = {}) {
  let wo = await loadWorkOrder(prisma, id);
  const top = wo.parent_work_order_id ? await loadWorkOrder(prisma, wo.parent_work_order_id) : wo;

  let statusMoved = null;
  if (check) {
    const changed = await refreshPayments(prisma, top, userId);
    if (changed) wo = await loadWorkOrder(prisma, id);
    statusMoved = await advanceStatus(prisma, top.id, { userId });
  }
  const job = wo.parent_work_order_id ? await loadWorkOrder(prisma, wo.parent_work_order_id) : wo;
  const invoice = job.QuickBooksDocs.find((d) => d.kind === "invoice");
  // A child sees its own bill; a parent or standalone sees all of them.
  const targets = wo.parent_work_order_id ? [wo] : billTargets(job);
  const bills = targets.map((t) => {
    const doc = t.QuickBooksDocs.find((d) => d.kind === "bill");
    return {
      work_order_id: t.id,
      work_order_number: t.work_order_number,
      vendor: t.Vendor ? { id: t.Vendor.id, company: t.Vendor.company, quickbooks_id: t.Vendor.quickbooks_id } : null,
      amount: round2(t.Services.reduce((s, x) => s + (num(x.vendor_price) ?? 0), 0)) || null,
      doc: docView(doc),
    };
  });
  let current = clientLines(job.Services);
  if (!current.length) current = job.Children.flatMap((c) => clientLines(c.Services));
  return {
    work_order_id: wo.id,
    invoice_on: job.id,
    invoice: docView(invoice),
    current_client_total: round2(current.reduce((t, l) => t + l.amount, 0)),
    bills,
    status_moved: statusMoved,
  };
}

/**
 * Ask QuickBooks about this job's unpaid invoice and bills. Returns true if
 * any changed. The person who opened the tab is who the "was paid" entries
 * are logged under (the activity log needs someone).
 */
async function refreshPayments(prisma, job, userId) {
  const now = Date.now();
  const all = [...job.QuickBooksDocs, ...job.Children.flatMap((c) => c.QuickBooksDocs)];
  const due = all.filter(
    (d) => d.status !== "Paid" && (!d.checked_at || now - new Date(d.checked_at).getTime() > RECHECK_MS),
  );
  if (!due.length) return false;
  let changed = false;
  for (const kind of ["invoice", "bill"]) {
    const mine = due.filter((d) => d.kind === kind);
    if (!mine.length) continue;
    let found;
    try {
      found = await qb.getDocs(kind, mine.map((d) => d.quickbooks_id));
    } catch (e) {
      console.error("QuickBooks payment check failed:", e.message);
      return changed; // try again next time; the page still loads
    }
    for (const d of mine) {
      const q = found[d.quickbooks_id];
      const data = { checked_at: new Date() };
      if (q) {
        data.balance = q.balance;
        data.total = q.total;
        data.status = q.status;
        if (q.status === "Paid" && d.status !== "Paid") data.paid_at = new Date();
        if (q.status !== d.status || num(d.balance) !== q.balance) changed = true;
      }
      await prisma.workOrderQuickBooksDocs.update({ where: { id: d.id }, data });
      if (q && q.status === "Paid" && d.status !== "Paid" && userId) {
        await logActivity(prisma, {
          entityTypeId: WORK_ORDER,
          entityId: d.work_order_id,
          userId,
          action: `QuickBooks shows ${d.kind} ${d.doc_number ? `#${d.doc_number} ` : ""}paid`,
        });
      }
    }
  }
  return changed;
}

/**
 * Move the job's finance status forward (never back):
 *   invoice and every bill in QuickBooks   → Invoiced / Billed
 *   the invoice paid                       → Client Paid
 * Closed stays with finance. Returns the new status name, or null.
 */
export async function advanceStatus(prisma, jobId, { userId = null } = {}) {
  const job = await prisma.workOrders.findUnique({
    where: { id: jobId },
    select: {
      id: true,
      phase: true,
      vendor_id: true,
      Status: { select: { name: true } },
      Children: { select: { id: true, vendor_id: true } },
      QuickBooksDocs: { select: { kind: true, status: true } },
    },
  });
  if (!job || job.phase !== "finance" || !userId) return null;
  const invoice = job.QuickBooksDocs.find((d) => d.kind === "invoice");
  if (!invoice) return null;
  const vendorWos = job.Children.length ? job.Children.filter((c) => c.vendor_id).map((c) => c.id) : job.vendor_id ? [job.id] : [];
  const billed = vendorWos.length
    ? await prisma.workOrderQuickBooksDocs.count({ where: { kind: "bill", work_order_id: { in: vendorWos } } })
    : 0;
  const allBilled = billed === vendorWos.length;
  const current = job.Status?.name;

  let target = null;
  if (invoice.status === "Paid" && allBilled && [...EARLY_FINANCE, INVOICED].includes(current)) target = CLIENT_PAID;
  else if (allBilled && EARLY_FINANCE.includes(current)) target = INVOICED;
  if (!target) return null;

  const status = await prisma.workOrderStatuses.findFirst({ where: { name: target, phase: "finance" }, select: { id: true } });
  if (!status) return null;
  await prisma.$transaction(async (tx) => {
    await tx.workOrders.update({ where: { id: job.id }, data: { status_id: status.id } });
    await logActivity(tx, {
      entityTypeId: WORK_ORDER,
      entityId: job.id,
      userId,
      action:
        target === INVOICED
          ? `Updated status to ${INVOICED}: the invoice and ${vendorWos.length === 1 ? "bill are" : "bills are"} in QuickBooks`
          : `Updated status to ${CLIENT_PAID}: QuickBooks shows the invoice paid`,
    });
  });
  return target;
}

/* ── Creating ─────────────────────────────────────────────────────────── */

const cleanText = (s, max) => String(s ?? "").trim().slice(0, max);

/** Save what finance picked as next time's defaults for each trade. */
async function saveDefaults(tx, picks, userId) {
  for (const [tradeId, data] of picks) {
    if (!tradeId) continue;
    const existing = await tx.quickBooksTradeDefaults.findUnique({ where: { trade_id: tradeId } });
    if (existing) await tx.quickBooksTradeDefaults.update({ where: { id: existing.id }, data: { ...data, updated_by: userId } });
    else await tx.quickBooksTradeDefaults.create({ data: { trade_id: tradeId, ...data, updated_by: userId } });
  }
}

const itemOf = (lists, id, kind) => {
  const list = kind === "item" ? lists.items : kind === "class" ? lists.classes : lists.accounts;
  return list.find((x) => x.id === String(id)) ?? null;
};

/**
 * Create the invoice in QuickBooks.
 * body: { lines: [{ description, qty, unit_price, item_id, class_id, trade_id? }],
 *         due_date, doc_number }
 */
export async function createInvoice(prisma, id, body, userId) {
  const wo = await loadWorkOrder(prisma, id);
  const draft = await invoiceDraft(prisma, id, wo);
  if (wo.QuickBooksDocs.some((d) => d.kind === "invoice")) throw new AccountingError(409, "This work order already has an invoice");
  if (draft.problems.length) throw new AccountingError(400, draft.problems[0]);

  const lines = Array.isArray(body?.lines) ? body.lines : [];
  if (!lines.length) throw new AccountingError(400, "Add at least one line");
  const lists = await qb.getLists();
  const clean = lines.map((l, i) => {
    const qty = Number(l.qty);
    const price = Number(l.unit_price);
    if (!(qty > 0)) throw new AccountingError(400, `Line ${i + 1}: the quantity has to be more than 0`);
    if (!Number.isFinite(price)) throw new AccountingError(400, `Line ${i + 1}: enter a unit price`);
    const item = itemOf(lists, l.item_id, "item");
    if (!item) throw new AccountingError(400, `Line ${i + 1}: pick a Product/Service`);
    const cls = l.class_id ? itemOf(lists, l.class_id, "class") : null;
    if (!cls) throw new AccountingError(400, `Line ${i + 1}: pick a Class`);
    return { description: cleanText(l.description, 4000), qty, unit_price: round2(price), item, cls, trade_id: Number(l.trade_id) || null };
  });
  const total = round2(clean.reduce((t, l) => t + round2(l.qty * l.unit_price), 0));
  if (total <= 0) throw new AccountingError(400, "The invoice has to come to more than $0");
  const due = dayRe.test(body?.due_date ?? "") ? body.due_date : draft.due_date;
  const docNumber = cleanText(body?.doc_number, 21) || null;

  const s = wo.Site;
  const created = await qb.createInvoice({
    customerId: s.quickbooks_id,
    dueDate: due,
    docNumber,
    shipAddr: {
      Line1: s.mailing_address ?? "",
      City: s.mailing_city ?? "",
      CountrySubDivisionCode: s.mailing_state ?? "",
      PostalCode: s.mailing_zipcode ?? "",
    },
    lines: clean.map((l) => ({ ...l, item_id: l.item.id, class_id: l.cls.id })),
  });

  await prisma.$transaction(async (tx) => {
    await tx.workOrderQuickBooksDocs.create({
      data: {
        work_order_id: wo.id,
        kind: "invoice",
        quickbooks_id: created.id,
        doc_number: created.doc_number,
        source: "created",
        total: created.total,
        balance: created.balance,
        status: created.status,
        checked_at: new Date(),
        created_by: userId,
      },
    });
    await saveDefaults(
      tx,
      clean.filter((l) => l.trade_id).map((l) => [l.trade_id, { item_id: l.item.id, item_name: l.item.name, class_id: l.cls.id, class_name: l.cls.name }]),
      userId,
    );
    await logActivity(tx, {
      entityTypeId: WORK_ORDER,
      entityId: wo.id,
      userId,
      action: `Created QuickBooks invoice${created.doc_number ? ` #${created.doc_number}` : ""} for ${moneyText(created.total)}`,
    });
  });
  await advanceStatus(prisma, wo.id, { userId });
  return accountingView(prisma, wo.id, { check: false });
}

/**
 * Create the vendor's bill in QuickBooks.
 * body: { doc_number, due_date, account_id, class_id, lines: [{ description, amount }] }
 */
export async function createBill(prisma, id, body, userId) {
  const wo = await loadWorkOrder(prisma, id);
  const draft = await billDraft(prisma, id, wo);
  if (wo.QuickBooksDocs.some((d) => d.kind === "bill")) throw new AccountingError(409, "This work order already has a bill");
  if (draft.problems.length) throw new AccountingError(400, draft.problems[0]);

  const docNumber = cleanText(body?.doc_number, 21);
  if (!docNumber) throw new AccountingError(400, "Enter the bill number (the vendor's invoice number)");
  const lines = Array.isArray(body?.lines) ? body.lines : [];
  if (!lines.length) throw new AccountingError(400, "Add at least one line");
  const clean = lines.map((l, i) => {
    const amount = round2(l.amount);
    if (!amount) throw new AccountingError(400, `Line ${i + 1}: enter an amount`);
    return { description: cleanText(l.description, 4000), amount };
  });
  const total = round2(clean.reduce((t, l) => t + l.amount, 0));
  if (total <= 0) throw new AccountingError(400, "The bill has to come to more than $0");
  const lists = await qb.getLists();
  const account = itemOf(lists, body?.account_id, "account");
  if (!account) throw new AccountingError(400, "Pick a Category");
  const cls = itemOf(lists, body?.class_id, "class");
  if (!cls) throw new AccountingError(400, "Pick a Class");
  const due = dayRe.test(body?.due_date ?? "") ? body.due_date : draft.due_date;

  const created = await qb.createBill({
    vendorId: wo.Vendor.quickbooks_id,
    customerId: wo.Site?.quickbooks_id ?? null,
    accountId: account.id,
    classId: cls.id,
    dueDate: due,
    docNumber,
    memo: draft.memo,
    lines: clean,
  });

  const trades = [...new Set(wo.Services.filter((s) => num(s.vendor_price)).map((s) => s.trade_id))];
  await prisma.$transaction(async (tx) => {
    await tx.workOrderQuickBooksDocs.create({
      data: {
        work_order_id: wo.id,
        kind: "bill",
        vendor_id: wo.Vendor.id,
        quickbooks_id: created.id,
        doc_number: created.doc_number ?? docNumber,
        source: "created",
        total: created.total,
        balance: created.balance,
        status: created.status,
        checked_at: new Date(),
        created_by: userId,
      },
    });
    await saveDefaults(
      tx,
      trades.map((t) => [t, { account_id: account.id, account_name: account.name, bill_class_id: cls.id, bill_class_name: cls.name }]),
      userId,
    );
    await logActivities(tx, [
      {
        entityTypeId: WORK_ORDER,
        entityId: wo.id,
        userId,
        action: `Created QuickBooks bill #${docNumber} for ${wo.Vendor.company}: ${moneyText(created.total)}`,
      },
      { entityTypeId: VENDOR, entityId: wo.Vendor.id, userId, action: `Bill #${docNumber} created for work order ${wo.work_order_number}: ${moneyText(created.total)}` },
    ]);
  });
  await advanceStatus(prisma, wo.parent_work_order_id ?? wo.id, { userId });
  return accountingView(prisma, wo.id, { check: false });
}

/* ── Linking and unlinking ────────────────────────────────────────────── */

/**
 * Link an invoice or bill made in QuickBooks: paste its link (or its Id).
 * It's looked up in QuickBooks first, so a wrong link is caught here, and an
 * invoice for another customer or a bill for another vendor is refused.
 */
export async function linkDoc(prisma, id, kind, text, userId) {
  if (!["invoice", "bill"].includes(kind)) throw new AccountingError(400, "Unknown document");
  const wo = await loadWorkOrder(prisma, id);
  if (kind === "invoice" && wo.parent_work_order_id) throw new AccountingError(400, "The client is invoiced on the parent of this job");
  if (kind === "bill" && wo.Children.length) throw new AccountingError(400, "Bills are on each child work order of this job");
  if (kind === "bill" && !wo.Vendor) throw new AccountingError(400, "There's no vendor on this work order");
  if (wo.QuickBooksDocs.some((d) => d.kind === kind)) throw new AccountingError(409, `This work order already has a${kind === "invoice" ? "n invoice" : " bill"}`);

  const qbId = qb.idFromLink(text);
  if (!qbId) throw new AccountingError(400, "Paste the QuickBooks link (it has txnId= in it) or the number after txnId=");
  const doc = await qb.getDoc(kind, qbId);
  if (!doc) throw new AccountingError(404, `QuickBooks has no ${kind} with that link`);
  if (kind === "invoice" && wo.Site?.quickbooks_id && doc.customer_id && doc.customer_id !== String(wo.Site.quickbooks_id)) {
    throw new AccountingError(400, `That invoice is for another QuickBooks customer, not ${wo.Site.store}`);
  }
  if (kind === "bill" && wo.Vendor.quickbooks_id && doc.vendor_id && doc.vendor_id !== String(wo.Vendor.quickbooks_id)) {
    throw new AccountingError(400, `That bill is for another QuickBooks vendor, not ${wo.Vendor.company}`);
  }
  const elsewhere = await prisma.workOrderQuickBooksDocs.findFirst({
    where: { kind, quickbooks_id: qbId },
    select: { WorkOrder: { select: { work_order_number: true } } },
  });
  if (elsewhere) throw new AccountingError(409, `That ${kind} is already linked to ${elsewhere.WorkOrder?.work_order_number ?? "another work order"}`);

  await prisma.$transaction(async (tx) => {
    await tx.workOrderQuickBooksDocs.create({
      data: {
        work_order_id: wo.id,
        kind,
        vendor_id: kind === "bill" ? wo.Vendor.id : null,
        quickbooks_id: qbId,
        doc_number: doc.doc_number,
        source: "linked",
        total: doc.total,
        balance: doc.balance,
        status: doc.status,
        paid_at: doc.status === "Paid" ? new Date() : null,
        checked_at: new Date(),
        created_by: userId,
      },
    });
    await logActivity(tx, {
      entityTypeId: WORK_ORDER,
      entityId: wo.id,
      userId,
      action: `Linked QuickBooks ${kind}${doc.doc_number ? ` #${doc.doc_number}` : ""} (${moneyText(doc.total)})`,
    });
  });
  await advanceStatus(prisma, wo.parent_work_order_id ?? wo.id, { userId });
  return accountingView(prisma, wo.id, { check: false });
}

/** Unlink: forget it here. It stays in QuickBooks. */
export async function unlinkDoc(prisma, id, kind, userId) {
  const doc = await prisma.workOrderQuickBooksDocs.findFirst({ where: { work_order_id: Number(id), kind } });
  if (!doc) throw new AccountingError(404, `There's no ${kind} to unlink`);
  await prisma.$transaction(async (tx) => {
    await tx.workOrderQuickBooksDocs.delete({ where: { id: doc.id } });
    await logActivity(tx, {
      entityTypeId: WORK_ORDER,
      entityId: doc.work_order_id,
      userId,
      action: `Unlinked QuickBooks ${kind}${doc.doc_number ? ` #${doc.doc_number}` : ""} (it's still in QuickBooks)`,
    });
  });
  return accountingView(prisma, Number(id), { check: false });
}
