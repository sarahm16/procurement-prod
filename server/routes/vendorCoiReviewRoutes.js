// routes/vendorCoiReviewRoutes.js — reviewing COIs vendors upload in the portal.
//
//   GET  /api/vendors/:id/coi/submissions            the one waiting for review (or null) and recent decisions
//   GET  /api/vendors/:id/coi/submissions/:subId/file  open the uploaded file
//   POST /api/vendors/:id/coi/submissions/:subId/approve
//          { expiration_date, additionally_insured_verified: true, user_id }
//          Puts it on file: creates the VendorCOIs row, verified by you.
//   POST /api/vendors/:id/coi/submissions/:subId/reject  { reason, user_id }
//          The vendor gets an email with the reason and can upload again.
//
// Register in vendors.js, next to the other register… calls:
//   import { registerCoiReviewRoutes } from "./vendorCoiReviewRoutes.js";
//   registerCoiReviewRoutes(router, prisma);
import { downloadFromBlob } from "../services/blob/downloadFromBlob.js";
import { COI_CONTAINER, VENDOR_ENTITY_TYPE_ID, blobPathOf, notifyCoiReviewed } from "../services/vendorDocuments.js";
import { dateText, logActivity } from "../utils/logActivity.js";

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const ymdOf = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);

class ReviewError extends Error {
  constructor(status, message, field) {
    super(message);
    this.status = status;
    this.field = field;
  }
}

const shape = (s) => ({
  id: s.id,
  file_name: s.file_name,
  content_type: s.content_type,
  size_bytes: s.size_bytes,
  expiration_date: ymdOf(s.expiration_date),
  status: s.status,
  uploaded_at: s.created_at,
  uploaded_by: s.UploadedBy ? { name: s.UploadedBy.name, email: s.UploadedBy.email } : null,
  reviewed_at: s.reviewed_at,
  reviewed_by: s.ReviewedBy?.name ?? null,
  rejected_reason: s.rejected_reason,
  coi_id: s.coi_id,
});

export function registerCoiReviewRoutes(router, prisma) {
  const fail = (res, e, what) => {
    if (e instanceof ReviewError) return res.status(e.status).json({ error: e.message, ...(e.field && { field: e.field }) });
    console.error(`Error ${what}:`, e);
    return res.status(500).json({ error: "Internal Server Error" });
  };
  const include = {
    UploadedBy: { select: { id: true, name: true, email: true } },
    ReviewedBy: { select: { name: true } },
  };

  /** A submission of this vendor's that's still waiting, or a 404 / 409. */
  const waiting = async (req) => {
    const s = await prisma.vendorCOISubmissions.findFirst({
      where: { id: Number(req.params.subId), vendor_id: Number(req.params.id) },
      include: { ...include, Vendor: { select: { id: true, company: true } } },
    });
    if (!s) throw new ReviewError(404, "Upload not found");
    if (s.status !== "pending") throw new ReviewError(409, s.status === "withdrawn" ? "The vendor took this one back or uploaded a newer one" : "This one was already reviewed");
    return s;
  };
  const userIdOf = (req) => {
    const id = Number(req.body?.user_id);
    if (!Number.isInteger(id) || id <= 0) throw new ReviewError(400, "user_id is required");
    return id;
  };

  router.get("/:id/coi/submissions", async (req, res) => {
    try {
      const rows = await prisma.vendorCOISubmissions.findMany({
        where: { vendor_id: Number(req.params.id) },
        include,
        orderBy: [{ created_at: "desc" }, { id: "desc" }],
        take: 10,
      });
      const pending = rows.find((r) => r.status === "pending");
      res.json({
        pending: pending ? shape(pending) : null,
        recent: rows.filter((r) => r.status === "approved" || r.status === "rejected").slice(0, 5).map(shape),
      });
    } catch (e) {
      fail(res, e, "loading COI uploads");
    }
  });

  router.get("/:id/coi/submissions/:subId/file", async (req, res) => {
    try {
      const s = await prisma.vendorCOISubmissions.findFirst({ where: { id: Number(req.params.subId), vendor_id: Number(req.params.id) } });
      if (!s) throw new ReviewError(404, "Upload not found");
      const file = await downloadFromBlob(COI_CONTAINER, s.blob_path ?? blobPathOf(s.blob_url));
      if (!file) throw new ReviewError(404, "The file is missing from storage");
      res.setHeader("Content-Type", file.contentType || s.content_type || "application/octet-stream");
      res.setHeader("Content-Disposition", `${req.query.download === "1" ? "attachment" : "inline"}; filename="${String(s.file_name).replace(/[^\x20-\x7e]|"/g, "_")}"`);
      file.stream.pipe(res);
    } catch (e) {
      fail(res, e, "opening a COI upload");
    }
  });

  router.post("/:id/coi/submissions/:subId/approve", async (req, res) => {
    try {
      const userId = userIdOf(req);
      const s = await waiting(req);
      const exp = String(req.body?.expiration_date ?? ymdOf(s.expiration_date)).trim();
      if (!YMD.test(exp)) throw new ReviewError(400, "Enter the expiration date from the certificate", "expiration_date");
      const verified = req.body?.additionally_insured_verified;
      if (verified !== true && verified !== "true") throw new ReviewError(400, "Confirm NFC is additionally insured", "additionally_insured_verified");

      const coi = await prisma.$transaction(async (tx) => {
        const row = await tx.vendorCOIs.create({
          data: {
            vendor_id: s.vendor_id,
            blob_url: s.blob_url,
            file_name: s.file_name,
            expiration_date: new Date(`${exp}T00:00:00Z`),
            additionally_insured_verified: true,
            verified_by: userId,
          },
        });
        await tx.vendorCOISubmissions.update({
          where: { id: s.id },
          data: { status: "approved", reviewed_by: userId, reviewed_at: new Date(), coi_id: row.id, expiration_date: new Date(`${exp}T00:00:00Z`) },
        });
        const changed = exp !== ymdOf(s.expiration_date) ? ` The vendor had entered ${dateText(s.expiration_date)}.` : "";
        await logActivity(tx, {
          entityTypeId: VENDOR_ENTITY_TYPE_ID,
          entityId: s.vendor_id,
          userId,
          action: `Approved the COI ${s.UploadedBy?.name ?? "the vendor"} uploaded in the portal (expires ${dateText(exp)}).${changed}`,
        });
        return row;
      });
      notifyCoiReviewed({ vendor: s.Vendor, submission: s, uploader: s.UploadedBy, approved: true, expiration: exp }).catch((e) =>
        console.error("COI approved email failed:", e),
      );
      res.json({ coi, submission: shape({ ...s, status: "approved", coi_id: coi.id, reviewed_at: new Date() }) });
    } catch (e) {
      fail(res, e, "approving a COI");
    }
  });

  router.post("/:id/coi/submissions/:subId/reject", async (req, res) => {
    try {
      const userId = userIdOf(req);
      const reason = String(req.body?.reason ?? "").trim();
      if (!reason) throw new ReviewError(400, "Tell the vendor what's wrong so they can fix it", "reason");
      if (reason.length > 500) throw new ReviewError(400, "Keep the reason under 500 characters", "reason");
      const s = await waiting(req);
      await prisma.$transaction(async (tx) => {
        await tx.vendorCOISubmissions.update({
          where: { id: s.id },
          data: { status: "rejected", reviewed_by: userId, reviewed_at: new Date(), rejected_reason: reason },
        });
        await logActivity(tx, {
          entityTypeId: VENDOR_ENTITY_TYPE_ID,
          entityId: s.vendor_id,
          userId,
          action: `Rejected the COI ${s.UploadedBy?.name ?? "the vendor"} uploaded in the portal: ${reason}`,
        });
      });
      notifyCoiReviewed({ vendor: s.Vendor, submission: s, uploader: s.UploadedBy, approved: false, reason }).catch((e) =>
        console.error("COI rejected email failed:", e),
      );
      res.json({ submission: shape({ ...s, status: "rejected", rejected_reason: reason, reviewed_at: new Date() }) });
    } catch (e) {
      fail(res, e, "rejecting a COI");
    }
  });
}
