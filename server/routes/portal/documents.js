// routes/portal/documents.js — the vendor portal's Documents page.
//
//   GET    /api/portal/documents                    everything below, for the signed-in vendor
//   GET    /api/portal/documents/files/:kind/:id    open a document (?download=1 to save it)
//            kind: agreement | work-order | notice   (PDF from PandaDoc)
//                  coi | coi-submission              (the certificate file)
//   POST   /api/portal/documents/sign/:kind/:id     { url } to sign it in PandaDoc
//   POST   /api/portal/documents/coi                multipart: file, expiration_date (YYYY-MM-DD)
//            A new certificate, held for our team to review.
//   DELETE /api/portal/documents/coi/pending        take back the one waiting for review
//
// Mount (before any catch-all):
//   app.use("/api/portal/documents", portalDocumentsRouter(prisma));
import { Router } from "express";
import multer from "multer";
import requireVendor from "../../middleware/requireVendor.js";
import { uploadToBlob } from "../../services/blob/uploadToBlob.js";
import { downloadFromBlob } from "../../services/blob/downloadFromBlob.js";
import { PandaDocError, downloadDocument, signingLink } from "../../services/pandadoc/portalDocs.js";
import {
  AGREEMENTS,
  COI_CONTAINER,
  NOTICE_LABELS,
  VENDOR_ENTITY_TYPE_ID,
  agreementRows,
  blobPathOf,
  coiState,
  docState,
  notifyCoiUploaded,
} from "../../services/vendorDocuments.js";
import { dateText, logActivity } from "../../utils/logActivity.js";

const COI_MAX_MB = 15;
const COI_TYPES = /^(application\/pdf|image\/(jpeg|png|heic|heif|webp))$/;
const YMD = /^\d{4}-\d{2}-\d{2}$/;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: COI_MAX_MB * 1024 * 1024, files: 1 },
});

class DocError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const todayYmd = () => new Date().toISOString().slice(0, 10);
const ymdOf = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);
const safeFile = (s) => String(s).replace(/[\\/:*?"<>|]+/g, "").trim() || "document";

export default function portalDocumentsRouter(prisma) {
  const router = Router();
  router.use(requireVendor(prisma));

  const fail = (res, e, what) => {
    if (e instanceof DocError || e instanceof PandaDocError) return res.status(e.status).json({ error: e.message });
    console.error(`Portal documents: couldn't ${what}:`, e);
    return res.status(500).json({ error: `Couldn't ${what}. Try again in a minute.` });
  };

  /* ── The page ──────────────────────────────────────────────────────── */

  const view = async (req) => {
    const vendorId = req.vendorId;
    const [docs, cois, submissions, msas, notices] = await Promise.all([
      prisma.vendorComplianceDocuments.findMany({
        where: { vendor_id: vendorId, document_type: { in: AGREEMENTS.map((a) => a.type) } },
      }),
      prisma.vendorCOIs.findMany({ where: { vendor_id: vendorId }, orderBy: [{ expiration_date: "desc" }, { id: "desc" }] }),
      prisma.vendorCOISubmissions.findMany({
        where: { vendor_id: vendorId },
        orderBy: [{ created_at: "desc" }, { id: "desc" }],
        include: { UploadedBy: { select: { name: true } } },
      }),
      prisma.workOrderMSAs.findMany({
        where: { vendor_id: vendorId },
        include: { WorkOrder: { select: { id: true, work_order_number: true, vendor_id: true, portal_released_at: true } } },
        orderBy: [{ date_sent: "desc" }, { id: "desc" }],
      }),
      prisma.vendorWarnings.findMany({ where: { vendor_id: vendorId }, orderBy: [{ date_sent: "desc" }, { id: "desc" }] }),
    ]);

    // COI: the verified one that runs latest, plus anything they've uploaded since.
    const current = cois[0] ?? null;
    const pending = submissions.find((s) => s.status === "pending") ?? null;
    const lastRejected = submissions.find((s) => s.status === "rejected") ?? null;
    const rejected =
      !pending && lastRejected && (!current || new Date(lastRejected.reviewed_at ?? lastRejected.created_at) > new Date(current.created_at))
        ? lastRejected
        : null;

    // Work order agreements: the latest that counts for each work order.
    const byWo = new Map();
    for (const m of msas) {
      const state = docState(m.status);
      if (!state || !m.WorkOrder) continue;
      const prev = byWo.get(m.work_order_id);
      if (!prev || (state === "waiting" && prev.state !== "waiting")) byWo.set(m.work_order_id, { m, state });
    }

    return {
      vendor_user: { name: req.vendorUser.name },
      coi: {
        current: current && {
          id: current.id,
          file_name: current.file_name,
          expiration_date: ymdOf(current.expiration_date),
          on_file_since: current.created_at,
          ...coiState(current.expiration_date),
        },
        pending: pending && {
          id: pending.id,
          file_name: pending.file_name,
          expiration_date: ymdOf(pending.expiration_date),
          uploaded_at: pending.created_at,
          uploaded_by: pending.UploadedBy?.name ?? null,
          mine: pending.uploaded_by_vendor_user_id === req.vendorUser.id,
        },
        rejected: rejected && {
          id: rejected.id,
          file_name: rejected.file_name,
          uploaded_at: rejected.created_at,
          reviewed_at: rejected.reviewed_at,
          reason: rejected.rejected_reason,
        },
        can_upload: true,
        max_mb: COI_MAX_MB,
      },
      agreements: agreementRows(docs),
      work_orders: [...byWo.values()].map(({ m, state }) => ({
        id: m.id,
        work_order_id: m.work_order_id,
        work_order_number: m.WorkOrder.work_order_number,
        // Only link work orders they can open in the portal.
        can_open: Boolean(m.WorkOrder.portal_released_at && m.WorkOrder.vendor_id === vendorId),
        status: state,
        date_sent: m.date_sent,
        date_completed: m.date_completed,
        can_sign: state === "waiting" && Boolean(m.pandadoc_id),
        can_download: Boolean(m.pandadoc_id) && state !== "preparing",
      })),
      notices: notices
        .filter((n) => docState(n.status) && docState(n.status) !== "preparing")
        .map((n) => ({
          id: n.id,
          type: n.notice_type,
          label: NOTICE_LABELS[n.notice_type] ?? "Notice",
          status: docState(n.status),
          date_sent: n.date_sent,
          date_completed: n.date_completed,
          can_sign: docState(n.status) === "waiting" && Boolean(n.pandadoc_id),
          can_download: Boolean(n.pandadoc_id),
        })),
    };
  };

  router.get("/", async (req, res) => {
    try {
      res.json(await view(req));
    } catch (e) {
      fail(res, e, "load your documents");
    }
  });

  /* ── PandaDoc documents ───────────────────────────────────────────── */

  /** The PandaDoc document behind a row, if it's this vendor's. */
  const pandadocFor = async (req, kind, rawId) => {
    const id = Number(rawId);
    if (!Number.isInteger(id) || id <= 0) throw new DocError(404, "Document not found.");
    const company = (await prisma.vendors.findUnique({ where: { id: req.vendorId }, select: { company: true } }))?.company ?? "NFC";
    if (kind === "agreement") {
      const d = await prisma.vendorComplianceDocuments.findFirst({ where: { id, vendor_id: req.vendorId } });
      if (!d?.pandadoc_id) throw new DocError(404, "Document not found.");
      const label = AGREEMENTS.find((a) => a.type === d.document_type)?.label ?? d.document_type;
      return { row: d, name: `${label} - ${company}`, senderId: d.sent_by ?? null, what: `the ${label}` };
    }
    if (kind === "work-order") {
      const d = await prisma.workOrderMSAs.findFirst({
        where: { id, vendor_id: req.vendorId },
        include: { WorkOrder: { select: { work_order_number: true } } },
      });
      if (!d?.pandadoc_id) throw new DocError(404, "Document not found.");
      return { row: d, name: `Agreement ${d.WorkOrder?.work_order_number ?? ""} - ${company}`, senderId: d.sent_by, what: `the agreement for ${d.WorkOrder?.work_order_number}` };
    }
    if (kind === "notice") {
      const d = await prisma.vendorWarnings.findFirst({ where: { id, vendor_id: req.vendorId } });
      if (!d?.pandadoc_id) throw new DocError(404, "Document not found.");
      const label = NOTICE_LABELS[d.notice_type] ?? "Notice";
      return { row: d, name: `${label} ${ymdOf(d.date_sent) ?? ""} - ${company}`, senderId: d.sent_by, what: `the ${label.toLowerCase()}` };
    }
    throw new DocError(404, "Document not found.");
  };

  const sendFile = (res, { stream, contentType, contentLength }, name, download) => {
    res.setHeader("Content-Type", contentType || "application/octet-stream");
    if (contentLength) res.setHeader("Content-Length", contentLength);
    res.setHeader("Content-Disposition", `${download ? "attachment" : "inline"}; filename="${safeFile(name).replace(/[^\x20-\x7e]/g, "_")}"`);
    res.setHeader("Cache-Control", "private, no-store");
    stream.on("error", (e) => {
      console.error("Portal documents: file stream failed:", e);
      res.destroy(e);
    });
    stream.pipe(res);
  };

  router.get("/files/:kind/:id", async (req, res) => {
    const download = req.query.download === "1";
    try {
      const { kind, id } = req.params;
      if (kind === "coi" || kind === "coi-submission") {
        const row =
          kind === "coi"
            ? await prisma.vendorCOIs.findFirst({ where: { id: Number(id), vendor_id: req.vendorId } })
            : await prisma.vendorCOISubmissions.findFirst({ where: { id: Number(id), vendor_id: req.vendorId } });
        if (!row) throw new DocError(404, "Document not found.");
        const file = await downloadFromBlob(COI_CONTAINER, row.blob_path ?? blobPathOf(row.blob_url));
        if (!file) throw new DocError(404, "That file is missing. Ask us to send it again.");
        return sendFile(res, file, row.file_name, download);
      }
      const doc = await pandadocFor(req, kind, id);
      if (docState(doc.row.status) === "preparing") throw new DocError(409, "This document isn't ready yet.");
      const file = await downloadDocument(doc.row.pandadoc_id, { senderId: doc.senderId });
      sendFile(res, file, `${doc.name}.pdf`, download);
    } catch (e) {
      fail(res, e, "open the document");
    }
  });

  router.post("/sign/:kind/:id", async (req, res) => {
    try {
      const doc = await pandadocFor(req, req.params.kind, req.params.id);
      if (docState(doc.row.status) !== "waiting") {
        throw new DocError(409, docState(doc.row.status) === "signed" ? "This one's already signed." : "This document isn't ready to sign.");
      }
      const { url } = await signingLink(doc.row.pandadoc_id, { senderId: doc.senderId });
      await logActivity(prisma, {
        entityTypeId: VENDOR_ENTITY_TYPE_ID,
        entityId: req.vendorId,
        vendorUserId: req.vendorUser.id,
        action: `Opened ${doc.what} to sign in the vendor portal`,
      });
      res.json({ url });
    } catch (e) {
      fail(res, e, "open the document to sign");
    }
  });

  /* ── Uploading a COI ──────────────────────────────────────────────── */

  router.post(
    "/coi",
    (req, res, next) =>
      upload.single("file")(req, res, (err) => {
        if (!err) return next();
        res.status(400).json({
          error: err.code === "LIMIT_FILE_SIZE" ? `The file has to be under ${COI_MAX_MB} MB.` : "Couldn't read the upload. Try again.",
        });
      }),
    async (req, res) => {
      try {
        const file = req.file;
        if (!file) throw new DocError(400, "Choose the certificate file (PDF or a photo).");
        if (!COI_TYPES.test(file.mimetype)) throw new DocError(400, "Upload the certificate as a PDF or a photo (JPG, PNG or HEIC).");
        const exp = String(req.body?.expiration_date ?? "").trim();
        if (!YMD.test(exp) || Number.isNaN(new Date(`${exp}T12:00:00Z`).getTime())) {
          throw new DocError(400, "Enter the date the certificate expires.");
        }
        if (exp < todayYmd()) throw new DocError(400, "That date has already passed. Upload a certificate that's still current.");
        const latest = new Date();
        latest.setUTCFullYear(latest.getUTCFullYear() + 3);
        if (exp > latest.toISOString().slice(0, 10)) throw new DocError(400, "Check the expiration date. It's more than 3 years away.");

        const vendor = await prisma.vendors.findUnique({ where: { id: req.vendorId }, select: { id: true, company: true } });
        const safe = file.originalname.replace(/[^\w.-]/g, "_").slice(-120);
        const path = `vendors/${req.vendorId}/coi/portal/${Date.now()}-${safe}`;
        const url = await uploadToBlob(COI_CONTAINER, file.buffer, path, file.mimetype);

        const submission = await prisma.$transaction(async (tx) => {
          // A newer upload replaces one still waiting.
          await tx.vendorCOISubmissions.updateMany({
            where: { vendor_id: req.vendorId, status: "pending" },
            data: { status: "withdrawn" },
          });
          const row = await tx.vendorCOISubmissions.create({
            data: {
              vendor_id: req.vendorId,
              blob_url: url,
              blob_path: path,
              file_name: file.originalname.slice(0, 255),
              content_type: file.mimetype,
              size_bytes: file.size,
              expiration_date: new Date(`${exp}T00:00:00Z`),
              status: "pending",
              uploaded_by_vendor_user_id: req.vendorUser.id,
            },
          });
          await logActivity(tx, {
            entityTypeId: VENDOR_ENTITY_TYPE_ID,
            entityId: req.vendorId,
            vendorUserId: req.vendorUser.id,
            action: `Uploaded a new COI in the vendor portal for review (expires ${dateText(exp)})`,
          });
          return row;
        });
        notifyCoiUploaded({ vendor, submission, uploadedBy: req.vendorUser.name }).catch((e) => console.error("COI upload email failed:", e));
        res.status(201).json(await view(req));
      } catch (e) {
        fail(res, e, "upload the certificate");
      }
    },
  );

  router.delete("/coi/pending", async (req, res) => {
    try {
      const pending = await prisma.vendorCOISubmissions.findFirst({ where: { vendor_id: req.vendorId, status: "pending" } });
      if (!pending) throw new DocError(404, "There's no certificate waiting for review.");
      await prisma.$transaction(async (tx) => {
        await tx.vendorCOISubmissions.update({ where: { id: pending.id }, data: { status: "withdrawn" } });
        await logActivity(tx, {
          entityTypeId: VENDOR_ENTITY_TYPE_ID,
          entityId: req.vendorId,
          vendorUserId: req.vendorUser.id,
          action: "Took back the COI waiting for review",
        });
      });
      res.json(await view(req));
    } catch (e) {
      fail(res, e, "take back the certificate");
    }
  });

  return router;
}
