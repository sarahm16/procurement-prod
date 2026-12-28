// routes/clientPortal/workOrders.js — a client's work orders.
// Mounted at /api/client-portal/work-orders.
//
//   GET  /               → { work_orders: [...], truncated }  newest first
//   GET  /:id            → the work order as the client sees it
//                          (see services/clientPortal/clientWorkOrderView.js)
//   GET  /form-options
//        → { sites: [{ id, name, address }], trades: [{ id, name }], priorities }
//        Only the sites this login may see.
//   POST /   (multipart)
//        site_id, priority, scope_of_work, trade_id?, due_date? (YYYY-MM-DD),
//        external_id? (their reference / PO), site_contact?, files? (photos/PDFs)
//        → 201 { id, work_order_number }
//
// A submission becomes an ordinary New work order in ops:
//   type                         CLIENT_REQUEST_TYPE ("On Demand")
//   created_by_email             the client user's email
//   submitted_by_client_user_id  who sent it (for "your requests" later)
//   services                     one unpriced line if they picked a kind of work
//   attachments                  category "scope", so ops sees them with the scope
// Ops hears about it at OPS_NOTIFICATIONS_EMAIL and assigns the Team.
import { Router } from "express";
import multer from "multer";
import requireClient, { clientSiteWhere } from "../../middleware/requireClient.js";
import { uploadToBlob } from "../../services/blob/uploadToBlob.js";
import { logActivity } from "../../utils/logActivity.js";
import { notifyClientSubmission } from "../../services/clientRequestNotifications.js";
import {
  CLIENT_DETAIL_SELECT,
  CLIENT_LIST_SELECT,
  PHOTO_CATEGORIES,
  clientWorkOrderWhere,
  serializeClientListItem,
  serializeClientWorkOrder,
} from "../../services/clientPortal/clientWorkOrderView.js";
import { clientStatusOptions } from "../../services/clientPortal/clientStatus.js";

export const CLIENT_REQUEST_TYPE = "On Demand";
export const CLIENT_PRIORITIES = ["Low", "Normal", "High", "Emergency"];
const WORK_ORDER = 4;
const NEW_STATUS_ID = 1;
const CONTAINER = "workorder-attachments";
const MAX_FILES = 10;
const MAX_SCOPE = 4000; // leaves room for the site contact line
const LIST_LIMIT = 1000; // newest first; the page searches and filters these

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024, files: MAX_FILES },
  fileFilter: (req, file, cb) => cb(null, /^(image\/|application\/pdf$)/.test(file.mimetype)),
});

class RequestError extends Error {
  constructor(status, message, field) {
    super(message);
    this.status = status;
    this.field = field;
  }
}

const sixDigits = () => String(Math.floor(100000 + Math.random() * 900000));
const text = (v) => String(v ?? "").trim();
const addressOf = (s) =>
  [s.mailing_address, [s.mailing_city, s.mailing_state].filter(Boolean).join(", "), s.mailing_zipcode]
    .map((x) => text(x))
    .filter(Boolean)
    .join(" ");

/** YYYY-MM-DD, today or later, as a UTC date; or null. */
function dueDateOf(raw) {
  const s = text(raw);
  if (!s) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new RequestError(400, "Pick a date for when you need it done", "due_date");
  const d = new Date(`${s}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) throw new RequestError(400, "Pick a date for when you need it done", "due_date");
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  // A day of slack for time zones west of UTC.
  if (d.getTime() < today.getTime() - 86400000) throw new RequestError(400, "That date has already passed", "due_date");
  return d;
}

export default function clientPortalWorkOrdersRouter(prisma) {
  const router = Router();
  router.use(requireClient(prisma));

  const fail = (res, e, what) => {
    if (e instanceof RequestError) return res.status(e.status).json({ error: e.message, ...(e.field && { field: e.field }) });
    console.error(`Client portal: couldn't ${what}:`, e);
    return res.status(500).json({ error: `Couldn't ${what}. Try again in a minute.` });
  };

  router.get("/form-options", async (req, res) => {
    try {
      const [sites, trades] = await Promise.all([
        prisma.sites.findMany({
          where: clientSiteWhere(req),
          select: { id: true, store: true, mailing_address: true, mailing_city: true, mailing_state: true, mailing_zipcode: true },
        }),
        prisma.trades.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } }),
      ]);
      res.json({
        // Natural order, so "Store 9" comes before "Store 41".
        sites: sites
          .map((s) => ({ id: s.id, name: text(s.store) || `Site ${s.id}`, address: addressOf(s) }))
          .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" })),
        trades,
        priorities: CLIENT_PRIORITIES,
      });
    } catch (e) {
      fail(res, e, "load the form");
    }
  });

  router.get("/", async (req, res) => {
    try {
      const rows = await prisma.workOrders.findMany({
        where: clientWorkOrderWhere(req),
        select: CLIENT_LIST_SELECT,
        orderBy: [{ created_at: "desc" }, { id: "desc" }],
        take: LIST_LIMIT + 1,
      });
      res.json({
        work_orders: rows.slice(0, LIST_LIMIT).map(serializeClientListItem),
        truncated: rows.length > LIST_LIMIT,
        statuses: clientStatusOptions(),
      });
    } catch (e) {
      fail(res, e, "load your work orders");
    }
  });

  router.get("/:id", async (req, res) => {
    try {
      const id = Number(req.params.id);
      const wo = Number.isInteger(id) && id > 0
        ? await prisma.workOrders.findFirst({ where: { ...clientWorkOrderWhere(req), id }, select: CLIENT_DETAIL_SELECT })
        : null;
      if (!wo) throw new RequestError(404, "Work order not found.");
      // Vendor photos can be on its children; client files on itself.
      const ids = [wo.id, ...(wo.Children ?? []).map((c) => c.id)];
      const files = await prisma.workOrderAttachments.findMany({
        where: {
          work_order_id: { in: ids },
          OR: [{ category: { in: Object.keys(PHOTO_CATEGORIES) } }, { uploaded_by_client_user_id: { not: null } }],
        },
        select: { id: true, work_order_id: true, category: true, blob_url: true, file_name: true, content_type: true, created_at: true, uploaded_by_client_user_id: true },
        orderBy: { created_at: "asc" },
      });
      res.json(serializeClientWorkOrder(wo, files));
    } catch (e) {
      fail(res, e, "load this work order");
    }
  });

  router.post(
    "/",
    (req, res, next) =>
      upload.array("files", MAX_FILES)(req, res, (err) => {
        if (!err) return next();
        res.status(400).json({
          error: err.code === "LIMIT_FILE_SIZE" ? "Each file has to be under 25 MB." : `Attach up to ${MAX_FILES} photos or PDFs.`,
        });
      }),
    async (req, res) => {
      try {
        const b = req.body ?? {};
        const user = req.clientUser;

        // The site has to be one this login can see.
        const siteId = Number(b.site_id);
        // (Not { ...clientSiteWhere(req), id }: that would replace its own
        // id filter and skip a login's site limits.)
        const allowed = Number.isInteger(siteId) && (!req.siteIds || req.siteIds.includes(siteId));
        const site = allowed
          ? await prisma.sites.findFirst({
              where: { client_id: req.clientId, id: siteId },
              select: { id: true, store: true },
            })
          : null;
        if (!site) throw new RequestError(400, "Pick one of your sites", "site_id");

        const priority = text(b.priority) || "Normal";
        if (!CLIENT_PRIORITIES.includes(priority)) throw new RequestError(400, "Pick a priority", "priority");

        const description = text(b.scope_of_work);
        if (!description) throw new RequestError(400, "Tell us what needs to be done", "scope_of_work");
        if (description.length > MAX_SCOPE) throw new RequestError(400, `Keep the description under ${MAX_SCOPE} characters`, "scope_of_work");

        let tradeId = null;
        if (text(b.trade_id)) {
          tradeId = Number(b.trade_id);
          const trade = Number.isInteger(tradeId) ? await prisma.trades.findUnique({ where: { id: tradeId }, select: { id: true } }) : null;
          if (!trade) throw new RequestError(400, "Pick a kind of work, or Not sure", "trade_id");
        }

        const due = dueDateOf(b.due_date);
        const reference = text(b.external_id).slice(0, 100) || null;
        const contact = text(b.site_contact).slice(0, 200);
        const scope = contact ? `${description}\n\nOn-site contact: ${contact}` : description;

        // Files go up first, so a slow upload can't hold a database transaction
        // open. A failed save after this leaves orphan blobs, nothing more.
        const stamp = Date.now();
        const files = [];
        for (const f of req.files ?? []) {
          const safe = f.originalname.replace(/[^\w.-]/g, "_").slice(-120);
          const path = `client-requests/${req.clientId}/${stamp}-${files.length}-${safe}`;
          const url = await uploadToBlob(CONTAINER, f.buffer, path, f.mimetype);
          files.push({ blob_url: url, file_name: f.originalname.slice(0, 255), content_type: f.mimetype });
        }

        let created = null;
        for (let attempt = 0; attempt < 5 && !created; attempt++) {
          try {
            created = await prisma.$transaction(async (tx) => {
              const wo = await tx.workOrders.create({
                data: {
                  site_id: site.id,
                  status_id: NEW_STATUS_ID,
                  work_order_number: `NFC-${sixDigits()}`,
                  type: CLIENT_REQUEST_TYPE,
                  priority,
                  scope_of_work: scope,
                  due_date: due,
                  external_id: reference,
                  created_by_email: user.email,
                  submitted_by_client_user_id: user.id,
                },
              });
              if (tradeId) {
                await tx.workOrderServices.create({
                  data: { work_order_id: wo.id, trade_id: tradeId, client_price: null, vendor_price: null },
                });
              }
              if (files.length) {
                await tx.workOrderAttachments.createMany({
                  data: files.map((f) => ({
                    ...f,
                    work_order_id: wo.id,
                    category: "scope",
                    uploaded_by_vendor: false,
                    uploaded_by_client_user_id: user.id,
                  })),
                });
              }
              await logActivity(tx, {
                entityTypeId: WORK_ORDER,
                entityId: wo.id,
                clientUserId: user.id,
                action: `Submitted ${wo.work_order_number} in the client portal (${priority} priority)${files.length ? ` with ${files.length} attachment${files.length === 1 ? "" : "s"}` : ""}`,
              });
              return wo;
            });
          } catch (err) {
            const collision = err.code === "P2002" && String(err.meta?.target ?? "").includes("work_order_number");
            if (!collision || attempt === 4) throw err;
          }
        }

        notifyClientSubmission(prisma, created.id).catch((e) => console.error("Client request email failed:", e));
        res.status(201).json({ id: created.id, work_order_number: created.work_order_number });
      } catch (e) {
        fail(res, e, "submit your request");
      }
    },
  );

  return router;
}
