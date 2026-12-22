// routes/portal/workOrderNte.js — the vendor asking for more on a work order.
//
//   GET  /api/portal/work-orders/:id/nte-requests
//        → { requests: [...], can_request, locked_reason }
//   POST /api/portal/work-orders/:id/nte-requests   (multipart)
//        amount (how much MORE they need, not a new total), reason, files? (photos / PDFs)
//
// One open request at a time: they can ask again once we've answered.
// The vendor only ever sees their own amount and our answer, never what was
// asked of the client.
//
// Mount (before the portal work orders router):
//   app.use("/api/portal/work-orders/:id/nte-requests", portalWorkOrderNteRouter(prisma));
import { Router } from "express";
import multer from "multer";
import requireVendor from "../../middleware/requireVendor.js";
import { uploadToBlob } from "../../services/blob/uploadToBlob.js";
import { logActivity } from "../../utils/logActivity.js";
import { NteError, OPEN_STATUSES, WORK_ORDER, amountOf, money, textOf, vendorView } from "../../services/nteRequests.js";
import { notifyNteRequested } from "../../services/nteNotifications.js";

const CONTAINER = "workorder-attachments";
const MAX_FILES = 5;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024, files: MAX_FILES },
  fileFilter: (req, file, cb) => cb(null, /^(image\/|application\/pdf$)/.test(file.mimetype)),
});

export default function portalWorkOrderNteRouter(prisma) {
  const router = Router({ mergeParams: true });
  router.use(requireVendor(prisma));

  const fail = (res, e, what) => {
    if (e instanceof NteError) return res.status(e.status).json({ error: e.message, ...(e.field && { field: e.field }) });
    console.error(`Portal NTE: couldn't ${what}:`, e);
    return res.status(500).json({ error: `Couldn't ${what}. Try again in a minute.` });
  };

  /** This vendor's released work order, or a 404. */
  const workOrder = async (req) => {
    const id = Number(req.params.id);
    const wo = Number.isInteger(id)
      ? await prisma.workOrders.findFirst({
          where: { id, vendor_id: req.vendorId, portal_released_at: { not: null } },
          select: { id: true, work_order_number: true, phase: true, Status: { select: { name: true } } },
        })
      : null;
    if (!wo) throw new NteError(404, "Work order not found.");
    return wo;
  };
  const lockedReason = (wo) =>
    wo.phase === "finance" || wo.Status?.name === "Cancelled" ? "This work order is closed, so its pricing can't change." : null;

  const view = async (req, wo) => {
    const rows = await prisma.workOrderNteRequests.findMany({
      where: { work_order_id: wo.id, vendor_id: req.vendorId, source: "vendor" },
      include: { Attachments: { select: { audience: true } } },
      orderBy: [{ created_at: "desc" }, { id: "desc" }],
    });
    const open = rows.some((r) => OPEN_STATUSES.includes(r.status));
    const locked = lockedReason(wo);
    return {
      requests: rows.map(vendorView),
      can_request: !open && !locked,
      locked_reason: locked ?? (open ? "You have a request waiting for review. You can ask again once NFC answers." : null),
    };
  };

  router.get("/", async (req, res) => {
    try {
      const wo = await workOrder(req);
      res.json(await view(req, wo));
    } catch (e) {
      fail(res, e, "load your requests");
    }
  });

  router.post(
    "/",
    (req, res, next) =>
      upload.array("files", MAX_FILES)(req, res, (err) => {
        if (!err) return next();
        res.status(400).json({ error: err.code === "LIMIT_FILE_SIZE" ? "Each file has to be under 25 MB." : `Attach up to ${MAX_FILES} photos or PDFs.` });
      }),
    async (req, res) => {
      try {
        const wo = await workOrder(req);
        const locked = lockedReason(wo);
        if (locked) throw new NteError(409, locked);
        const amount = amountOf(req.body?.amount, "amount", "how much more you need");
        const reason = textOf(req.body?.reason, "reason", "what the extra is for");

        const id = await prisma.$transaction(async (tx) => {
          const open = await tx.workOrderNteRequests.findFirst({
            where: { work_order_id: wo.id, vendor_id: req.vendorId, source: "vendor", status: { in: OPEN_STATUSES } },
          });
          if (open) throw new NteError(409, "You have a request waiting for review. You can ask again once NFC answers.");
          const r = await tx.workOrderNteRequests.create({
            data: {
              work_order_id: wo.id,
              vendor_id: req.vendorId,
              source: "vendor",
              status: "pending",
              vendor_amount: amount,
              reason,
              requested_by_vendor_user_id: req.vendorUser.id,
            },
          });
          const rows = [];
          for (const f of req.files ?? []) {
            const safe = f.originalname.replace(/[^\w.-]/g, "_").slice(-120);
            const path = `workorders/${wo.id}/nte/${r.id}/${Date.now()}-${safe}`;
            const url = await uploadToBlob(CONTAINER, f.buffer, path, f.mimetype);
            rows.push({ nte_request_id: r.id, blob_url: url, blob_path: path, file_name: f.originalname.slice(0, 255), content_type: f.mimetype, size_bytes: f.size, audience: "vendor", uploaded_by_vendor_user_id: req.vendorUser.id });
          }
          if (rows.length) await tx.workOrderNteAttachments.createMany({ data: rows });
          await logActivity(tx, {
            entityTypeId: WORK_ORDER,
            entityId: wo.id,
            vendorUserId: req.vendorUser.id,
            action: `Asked for an NTE increase of ${money(amount)}: ${reason}${rows.length ? ` (${rows.length} attachment${rows.length === 1 ? "" : "s"})` : ""}`,
          });
          return r.id;
        });
        notifyNteRequested(prisma, id).catch((e) => console.error("NTE request email failed:", e));
        res.status(201).json(await view(req, wo));
      } catch (e) {
        fail(res, e, "send your request");
      }
    },
  );

  return router;
}
