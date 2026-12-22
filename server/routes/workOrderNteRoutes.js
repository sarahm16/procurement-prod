// routes/workOrderNteRoutes.js — NTE increase requests, our side.
//
//   GET  /api/workorders/:id/nte-requests
//        → { requests, approved_totals: { vendor, client }, default_trade_id, has_vendor, locked }
//   POST /api/workorders/:id/nte-requests                  (multipart)
//        Ask the client for more ourselves, without a vendor request.
//        client_amount, client_reason, vendor_amount?, files?, user_id
//   POST /api/workorders/:id/nte-requests/:rid/approve     { vendor_amount?, trade_id?, user_id }
//        Approve a vendor's request (for what they asked, or a different amount).
//        The client price doesn't change unless the client agreed to pay more.
//   POST /api/workorders/:id/nte-requests/:rid/deny        { reason, user_id }
//   POST /api/workorders/:id/nte-requests/:rid/send-to-client  (multipart)
//        client_amount, client_reason, files?, user_id
//   POST /api/workorders/:id/nte-requests/:rid/client-response
//        { response: "approved" | "denied", reason?, trade_id?, user_id }
//        Until the client portal records it, our team records the client's answer.
//
// Register in routes/workorders.js with the other register… calls:
//   import { registerNteRoutes } from "./workOrderNteRoutes.js";
//   registerNteRoutes(router, prisma);
import multer from "multer";
import { uploadToBlob } from "../services/blob/uploadToBlob.js";
import { logActivity } from "../utils/logActivity.js";
import {
  NteError,
  OPEN_STATUSES,
  WORK_ORDER,
  addIncreaseLine,
  amountOf,
  marginOf,
  money,
  namesFor,
  num,
  opsView,
  textOf,
  tradeFor,
} from "../services/nteRequests.js";
import { notifyNteDecided } from "../services/nteNotifications.js";

const CONTAINER = "workorder-attachments";
const MAX_FILES = 10;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024, files: MAX_FILES },
  fileFilter: (req, file, cb) => cb(null, /^(image\/|application\/pdf$)/.test(file.mimetype)),
});
const withFiles = (req, res, next) =>
  upload.array("files", MAX_FILES)(req, res, (err) => {
    if (!err) return next();
    res.status(400).json({ error: err.code === "LIMIT_FILE_SIZE" ? "Each file has to be under 25 MB" : `Attach up to ${MAX_FILES} photos or PDFs` });
  });

export function registerNteRoutes(router, prisma) {
  const fail = (res, e, what) => {
    if (e instanceof NteError) return res.status(e.status).json({ error: e.message, ...(e.field && { field: e.field }) });
    console.error(`Error ${what}:`, e);
    return res.status(500).json({ error: "Internal Server Error" });
  };
  const userIdOf = (req) => {
    const id = Number(req.body?.user_id);
    if (!Number.isInteger(id) || id <= 0) throw new NteError(400, "user_id is required");
    return id;
  };

  /** The work order, refusing changes once it's in finance. */
  const workOrder = async (id, { editing = true } = {}) => {
    const wo = await prisma.workOrders.findUnique({
      where: { id: Number(id) },
      select: { id: true, work_order_number: true, phase: true, vendor_id: true, Vendor: { select: { company: true } } },
    });
    if (!wo) throw new NteError(404, "Work order not found");
    if (editing && wo.phase === "finance") {
      throw new NteError(409, "This work order is in finance, so its pricing is locked. Send it back to ops to change it.");
    }
    return wo;
  };
  const request = async (wo, rid) => {
    const r = await prisma.workOrderNteRequests.findFirst({ where: { id: Number(rid), work_order_id: wo.id } });
    if (!r) throw new NteError(404, "Request not found");
    return r;
  };

  const saveFiles = async (tx, wo, r, files, userId) => {
    if (!files?.length) return 0;
    const rows = [];
    for (const f of files) {
      const safe = f.originalname.replace(/[^\w.-]/g, "_").slice(-120);
      const path = `workorders/${wo.id}/nte/${r.id}/${Date.now()}-${safe}`;
      const url = await uploadToBlob(CONTAINER, f.buffer, path, f.mimetype);
      rows.push({ nte_request_id: r.id, blob_url: url, blob_path: path, file_name: f.originalname.slice(0, 255), content_type: f.mimetype, size_bytes: f.size, audience: "client", uploaded_by: userId });
    }
    await tx.workOrderNteAttachments.createMany({ data: rows });
    return rows.length;
  };

  const view = async (res, woId, status = 200) => {
    const wo = await workOrder(woId, { editing: false });
    const rows = await prisma.workOrderNteRequests.findMany({
      where: { work_order_id: wo.id },
      include: { Attachments: { orderBy: { id: "asc" } } },
      orderBy: [{ created_at: "desc" }, { id: "desc" }],
    });
    const names = await namesFor(prisma, rows);
    const approved = rows.filter((r) => r.status === "approved");
    const sum = (k) => Math.round(approved.reduce((s, r) => s + (num(r[k]) ?? 0), 0) * 100) / 100;
    res.status(status).json({
      requests: rows.map((r) => opsView(r, names)),
      approved_totals: {
        vendor: sum("approved_vendor_amount"),
        client: Math.round(approved.reduce((s, r) => s + (r.client_response === "approved" ? num(r.client_amount) ?? 0 : 0), 0) * 100) / 100,
      },
      // Only a default for the Approve dialog, so it never breaks the list.
      default_trade_id: await tradeFor(prisma, wo.id, null).catch((e) => {
        console.error("NTE default trade lookup failed:", e);
        return null;
      }),
      has_vendor: Boolean(wo.vendor_id),
      locked: wo.phase === "finance",
    });
  };

  router.get("/:id/nte-requests", async (req, res) => {
    try {
      await view(res, req.params.id);
    } catch (e) {
      fail(res, e, "loading NTE requests");
    }
  });

  // Our own request to the client.
  router.post("/:id/nte-requests", withFiles, async (req, res) => {
    try {
      const userId = userIdOf(req);
      const wo = await workOrder(req.params.id);
      const clientAmount = amountOf(req.body?.client_amount, "client_amount", "how much more the client pays");
      const vendorAmount = req.body?.vendor_amount ? amountOf(req.body.vendor_amount, "vendor_amount", "the vendor amount") : null;
      const clientReason = textOf(req.body?.client_reason, "client_reason", "a reason for the client");
      await prisma.$transaction(async (tx) => {
        const r = await tx.workOrderNteRequests.create({
          data: {
            work_order_id: wo.id,
            vendor_id: null,
            source: "ops",
            status: "with_client",
            vendor_amount: vendorAmount,
            reason: clientReason,
            requested_by: userId,
            client_amount: clientAmount,
            client_reason: clientReason,
            sent_to_client_at: new Date(),
            sent_to_client_by: userId,
          },
        });
        const files = await saveFiles(tx, wo, r, req.files, userId);
        await logActivity(tx, {
          entityTypeId: WORK_ORDER,
          entityId: wo.id,
          userId,
          action: `Asked the client for an NTE increase of ${money(clientAmount)}${vendorAmount ? ` (vendor ${money(vendorAmount)} more, ${marginOf(vendorAmount, clientAmount)}% margin)` : ""}${files ? `, with ${files} attachment${files === 1 ? "" : "s"}` : ""}`,
        });
      });
      await view(res, wo.id, 201);
    } catch (e) {
      fail(res, e, "creating a client NTE request");
    }
  });

  router.post("/:id/nte-requests/:rid/approve", async (req, res) => {
    try {
      const userId = userIdOf(req);
      const wo = await workOrder(req.params.id);
      const r = await request(wo, req.params.rid);
      if (r.source !== "vendor") throw new NteError(400, "This one's for the client. Record their answer instead.");
      if (r.status === "with_client") throw new NteError(409, "It's with the client. Record their answer first.");
      if (r.status !== "pending") throw new NteError(409, "This request was already decided");
      const amount = req.body?.vendor_amount != null && req.body.vendor_amount !== "" ? amountOf(req.body.vendor_amount, "vendor_amount", "the approved amount") : num(r.vendor_amount);
      await prisma.$transaction(async (tx) => {
        const lineId = await addIncreaseLine(tx, r, { vendorAmount: amount, clientAmount: null, tradeId: await tradeFor(tx, wo.id, req.body?.trade_id) });
        await tx.workOrderNteRequests.update({
          where: { id: r.id },
          data: { status: "approved", approved_vendor_amount: amount, decided_at: new Date(), decided_by: userId, service_line_id: lineId },
        });
        await logActivity(tx, {
          entityTypeId: WORK_ORDER,
          entityId: wo.id,
          userId,
          action: `Approved the vendor's NTE increase: ${money(amount)} more${amount !== num(r.vendor_amount) ? ` (they asked for ${money(num(r.vendor_amount))})` : ""}${r.client_response === "denied" ? ", after the client said no" : ""}`,
        });
      });
      notifyNteDecided(prisma, r.id).catch((e) => console.error("NTE decision email failed:", e));
      await view(res, wo.id);
    } catch (e) {
      fail(res, e, "approving an NTE request");
    }
  });

  router.post("/:id/nte-requests/:rid/deny", async (req, res) => {
    try {
      const userId = userIdOf(req);
      const wo = await workOrder(req.params.id);
      const r = await request(wo, req.params.rid);
      if (r.status === "with_client") throw new NteError(409, "It's with the client. Record their answer first.");
      if (r.status !== "pending") throw new NteError(409, "This request was already decided");
      const reason = textOf(req.body?.reason, "reason", "a reason the vendor will see", { max: 1000 });
      await prisma.$transaction(async (tx) => {
        await tx.workOrderNteRequests.update({ where: { id: r.id }, data: { status: "denied", deny_reason: reason, decided_at: new Date(), decided_by: userId } });
        await logActivity(tx, { entityTypeId: WORK_ORDER, entityId: wo.id, userId, action: `Denied the vendor's NTE increase of ${money(num(r.vendor_amount))}: ${reason}` });
      });
      notifyNteDecided(prisma, r.id).catch((e) => console.error("NTE decision email failed:", e));
      await view(res, wo.id);
    } catch (e) {
      fail(res, e, "denying an NTE request");
    }
  });

  router.post("/:id/nte-requests/:rid/send-to-client", withFiles, async (req, res) => {
    try {
      const userId = userIdOf(req);
      const wo = await workOrder(req.params.id);
      const r = await request(wo, req.params.rid);
      if (r.status !== "pending") throw new NteError(409, r.status === "with_client" ? "It's already with the client" : "This request was already decided");
      if (r.client_response === "denied") throw new NteError(409, "The client already said no to this one. Approve it anyway or deny it.");
      const clientAmount = amountOf(req.body?.client_amount, "client_amount", "how much more the client pays");
      const clientReason = textOf(req.body?.client_reason, "client_reason", "a reason for the client");
      await prisma.$transaction(async (tx) => {
        await tx.workOrderNteRequests.update({
          where: { id: r.id },
          data: { status: "with_client", client_amount: clientAmount, client_reason: clientReason, sent_to_client_at: new Date(), sent_to_client_by: userId },
        });
        const files = await saveFiles(tx, wo, r, req.files, userId);
        await logActivity(tx, {
          entityTypeId: WORK_ORDER,
          entityId: wo.id,
          userId,
          action: `Sent the NTE increase to the client: vendor ${money(num(r.vendor_amount))} → client ${money(clientAmount)} (${marginOf(num(r.vendor_amount), clientAmount)}% margin)${files ? `, with ${files} attachment${files === 1 ? "" : "s"}` : ""}`,
        });
      });
      await view(res, wo.id);
    } catch (e) {
      fail(res, e, "sending an NTE request to the client");
    }
  });

  router.post("/:id/nte-requests/:rid/client-response", async (req, res) => {
    try {
      const userId = userIdOf(req);
      const wo = await workOrder(req.params.id);
      const r = await request(wo, req.params.rid);
      if (r.status !== "with_client") throw new NteError(409, "This request isn't waiting on the client");
      const response = req.body?.response;
      if (!["approved", "denied"].includes(response)) throw new NteError(400, "response must be approved or denied", "response");
      const reason = response === "denied" ? textOf(req.body?.reason, "reason", "the client's reason", { required: false, max: 1000 }) : null;
      const vendorRequest = r.source === "vendor";
      let decided = false;
      await prisma.$transaction(async (tx) => {
        const data = { client_response: response, client_responded_at: new Date(), client_deny_reason: reason, client_response_recorded_by: userId };
        if (response === "approved") {
          // The client pays more: the increase goes on the work order, and a
          // vendor's request is approved for what they asked.
          const vendorAmount = num(r.vendor_amount);
          const lineId = await addIncreaseLine(tx, r, { vendorAmount, clientAmount: num(r.client_amount), tradeId: await tradeFor(tx, wo.id, req.body?.trade_id) });
          Object.assign(data, { status: "approved", approved_vendor_amount: vendorAmount, decided_at: new Date(), decided_by: userId, service_line_id: lineId });
          decided = vendorRequest;
        } else if (vendorRequest) {
          // Back to us: approve it anyway (we absorb it) or deny the vendor.
          data.status = "pending";
        } else {
          Object.assign(data, { status: "denied", deny_reason: reason || "The client declined", decided_at: new Date(), decided_by: userId });
        }
        await tx.workOrderNteRequests.update({ where: { id: r.id }, data });
        await logActivity(tx, {
          entityTypeId: WORK_ORDER,
          entityId: wo.id,
          userId,
          action:
            response === "approved"
              ? `Recorded the client's approval of the NTE increase: client ${money(num(r.client_amount))} more${vendorRequest ? `, vendor ${money(num(r.vendor_amount))} more` : ""}`
              : `Recorded that the client declined the NTE increase of ${money(num(r.client_amount))}${reason ? `: ${reason}` : ""}${vendorRequest ? ". The vendor's request is back for a decision." : ""}`,
        });
      });
      if (decided) notifyNteDecided(prisma, r.id).catch((e) => console.error("NTE decision email failed:", e));
      await view(res, wo.id);
    } catch (e) {
      fail(res, e, "recording the client's answer");
    }
  });
}

export { OPEN_STATUSES };
