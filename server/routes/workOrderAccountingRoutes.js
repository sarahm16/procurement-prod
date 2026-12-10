// routes/workOrderAccountingRoutes.js
//
// Added to the work orders router near the top (before GET /:id), like the
// mobilization fee and release routes:
//
//   import { registerAccountingRoutes } from "./workOrderAccountingRoutes.js";
//   registerAccountingRoutes(router, prisma);
//
//   GET    /api/workorders/accounting-lists          QuickBooks Products/Services, Classes, Categories
//   GET    /api/workorders/:id/accounting?user_id=   invoice + bills, after checking QuickBooks for payments
//   GET    /api/workorders/:id/accounting/invoice-draft
//   GET    /api/workorders/:id/accounting/bill-draft
//   POST   /api/workorders/:id/accounting/invoice    { lines, due_date, doc_number, user_id }
//   POST   /api/workorders/:id/accounting/bill       { lines, due_date, doc_number, account_id, class_id, user_id }
//   POST   /api/workorders/:id/accounting/invoice/link   { link, user_id }
//   POST   /api/workorders/:id/accounting/bill/link      { link, user_id }
//   DELETE /api/workorders/:id/accounting/invoice    { user_id }   unlink (stays in QuickBooks)
//   DELETE /api/workorders/:id/accounting/bill       { user_id }
import { QuickBooksError } from "../services/quickbooks/qbApi.js";
import { getLists } from "../services/quickbooks/qbDocs.js";
import {
  AccountingError,
  accountingView,
  billDraft,
  createBill,
  createInvoice,
  invoiceDraft,
  linkDoc,
  unlinkDoc,
} from "../services/workOrderAccounting.js";

const KINDS = ["invoice", "bill"];
const userOf = (req) => Number(req.body?.user_id ?? req.query?.user_id) || null;

function fail(res, e, what) {
  if (e instanceof AccountingError) return res.status(e.status).json({ error: e.message, ...e.extra });
  if (e instanceof QuickBooksError) {
    console.error(`QuickBooks error ${what}:`, e.message, e.detail ?? "");
    return res.status(e.status ?? 502).json({ error: `QuickBooks: ${e.message}`, quickbooks: true });
  }
  console.error(`Error ${what}:`, e);
  return res.status(500).json({ error: "Internal Server Error" });
}

export function registerAccountingRoutes(router, prisma) {
  router.get("/accounting-lists", async (req, res) => {
    try {
      res.json(await getLists({ force: req.query.refresh === "1" }));
    } catch (e) {
      fail(res, e, "loading QuickBooks lists");
    }
  });

  router.get("/:id/accounting", async (req, res) => {
    try {
      res.json(await accountingView(prisma, Number(req.params.id), { userId: userOf(req) }));
    } catch (e) {
      fail(res, e, "loading accounting");
    }
  });

  router.get("/:id/accounting/invoice-draft", async (req, res) => {
    try {
      res.json(await invoiceDraft(prisma, Number(req.params.id)));
    } catch (e) {
      fail(res, e, "drafting the invoice");
    }
  });

  router.get("/:id/accounting/bill-draft", async (req, res) => {
    try {
      res.json(await billDraft(prisma, Number(req.params.id)));
    } catch (e) {
      fail(res, e, "drafting the bill");
    }
  });

  const requireUser = (req, res) => {
    const userId = userOf(req);
    if (!userId) res.status(400).json({ error: "user_id is required" });
    return userId;
  };

  router.post("/:id/accounting/invoice", async (req, res) => {
    const userId = requireUser(req, res);
    if (!userId) return;
    try {
      res.status(201).json(await createInvoice(prisma, Number(req.params.id), req.body, userId));
    } catch (e) {
      fail(res, e, "creating the invoice");
    }
  });

  router.post("/:id/accounting/bill", async (req, res) => {
    const userId = requireUser(req, res);
    if (!userId) return;
    try {
      res.status(201).json(await createBill(prisma, Number(req.params.id), req.body, userId));
    } catch (e) {
      fail(res, e, "creating the bill");
    }
  });

  router.post("/:id/accounting/:kind/link", async (req, res) => {
    if (!KINDS.includes(req.params.kind)) return res.status(404).json({ error: "Not found" });
    const userId = requireUser(req, res);
    if (!userId) return;
    try {
      res.json(await linkDoc(prisma, Number(req.params.id), req.params.kind, req.body?.link, userId));
    } catch (e) {
      fail(res, e, "linking");
    }
  });

  router.delete("/:id/accounting/:kind", async (req, res) => {
    if (!KINDS.includes(req.params.kind)) return res.status(404).json({ error: "Not found" });
    const userId = requireUser(req, res);
    if (!userId) return;
    try {
      res.json(await unlinkDoc(prisma, Number(req.params.id), req.params.kind, userId));
    } catch (e) {
      fail(res, e, "unlinking");
    }
  });
}
