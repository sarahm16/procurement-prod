// services/vendorDocuments.js
//
// A vendor's paperwork as the portal shows it, and the emails around COIs
// vendors upload. Shared by routes/portal/documents.js (the vendor) and
// routes/vendorCoiReviewRoutes.js (our team reviewing an upload).
//
// COIs a vendor uploads go in VendorCOISubmissions until someone here checks
// them. Approving one creates the VendorCOIs row, so everything that reads
// VendorCOIs (the COI card, compliance checks, release) only ever sees
// certificates our team has verified.
import { sendMail } from "./mail.js";
import { dateText } from "../utils/logActivity.js";

export const VENDOR_ENTITY_TYPE_ID = 1;
export const COI_CONTAINER = process.env.VENDOR_DOCUMENTS_CONTAINER || "vendor-documents";
export const COI_SOON_DAYS = 30;
const DAY = 86400000;

export const AGREEMENTS = [
  { type: "W9", label: "W-9", help: "Your tax ID, so we can pay you and send a 1099." },
  { type: "MSA", label: "Master Service Agreement", help: "The terms for all work you do with NFC." },
  { type: "ACH", label: "ACH form", help: "Your bank details, so payments go straight to your account." },
];
export const NOTICE_LABELS = { warning: "Warning", compliance: "Compliance notice", termination: "Termination notice" };

/**
 * A document row (or just its status) → signed | waiting | preparing, or null
 * for ones to ignore (voided, declined…). A row with date_completed is signed
 * whatever its status says, like utils/complianceDocs.js.
 */
export function docState(rowOrStatus) {
  const row = rowOrStatus && typeof rowOrStatus === "object" ? rowOrStatus : { status: rowOrStatus };
  const s = String(row.status ?? "").toLowerCase().replace(/^document\./, "");
  if (row.date_completed != null || s === "completed") return "signed";
  if (s === "sent" || s === "viewed") return "waiting";
  if (s === "draft" || s === "uploaded") return "preparing";
  return null;
}

const time = (d) => (d ? new Date(d).getTime() : 0);
const newest = (rows, key = "date_sent") => [...rows].sort((a, b) => time(b[key] ?? b.created_at) - time(a[key] ?? a.created_at) || b.id - a.id);

/**
 * One row per agreement type: what to sign now (sign_id) and the latest
 * signed copy (download_id). A new copy waiting to be signed shows as waiting
 * even when an older one is signed.
 */
export function agreementRows(docs) {
  return AGREEMENTS.map(({ type, label, help }) => {
    const mine = docs.filter((d) => String(d.document_type).toUpperCase().replace(/[^A-Z0-9]/g, "") === type && docState(d));
    const signed = newest(mine.filter((d) => docState(d) === "signed"), "date_completed")[0] ?? null;
    const waiting = newest(mine.filter((d) => docState(d) === "waiting"))[0] ?? null;
    const preparing = newest(mine.filter((d) => docState(d) === "preparing"))[0] ?? null;
    const open = waiting && (!signed || time(waiting.date_sent ?? waiting.created_at) > time(signed.date_completed ?? signed.created_at)) ? waiting : null;
    const status = open ? "waiting" : signed ? "signed" : preparing ? "preparing" : "not_sent";
    return {
      type,
      label,
      help,
      status,
      date_sent: (open ?? signed ?? preparing)?.date_sent ?? null,
      date_completed: signed?.date_completed ?? null,
      sign_id: open?.pandadoc_id ? open.id : null,
      download_id: signed?.pandadoc_id ? signed.id : null,
    };
  });
}

/** valid | expiring | expired, and days left, for a certificate's expiration date. */
export function coiState(expiration, now = new Date()) {
  const ymd = new Date(expiration).toISOString().slice(0, 10);
  const end = new Date(`${ymd}T23:59:59Z`).getTime();
  const days = Math.ceil((end - now.getTime()) / DAY) - 1;
  return { state: days < 0 ? "expired" : days <= COI_SOON_DAYS ? "expiring" : "valid", days_left: days };
}

/** The path inside the container, from a blob URL ("…/vendor-documents/vendors/8/coi/x.pdf" → "vendors/8/coi/x.pdf"). */
export function blobPathOf(url, container = COI_CONTAINER) {
  if (!url) return null;
  let path;
  try {
    path = new URL(url, "http://local").pathname;
  } catch {
    return null;
  }
  path = decodeURIComponent(path.replace(/^\/+/, ""));
  return path.startsWith(`${container}/`) ? path.slice(container.length + 1) : path;
}

/* ── Emails ───────────────────────────────────────────────────────────── */

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const button = (href, text) =>
  `<p style="margin:24px 0;"><a href="${esc(href)}" style="background:#1B3A5C;color:#fff;text-decoration:none;padding:12px 20px;border-radius:4px;font-weight:bold;display:inline-block;">${esc(text)}</a></p>`;
const wrap = (body) => `<div style="font-family: Arial, sans-serif; max-width: 560px; color: #1f2937; font-size: 15px; line-height: 1.5;">${body}</div>`;

/** Who hears about a new upload: COMPLIANCE_EMAIL, else OPS_NOTIFICATIONS_EMAIL. */
export const complianceInbox = () => (process.env.COMPLIANCE_EMAIL || process.env.OPS_NOTIFICATIONS_EMAIL || "").trim();

/** To our shared inbox: a vendor uploaded a COI that needs checking. */
export async function notifyCoiUploaded({ vendor, submission, uploadedBy }) {
  const to = complianceInbox();
  if (!to) return { sent: 0, skipped: "no COMPLIANCE_EMAIL or OPS_NOTIFICATIONS_EMAIL" };
  const base = String(process.env.OPS_APP_URL ?? "").replace(/\/+$/, "");
  const link = base ? `${base}/vendors/${vendor.id}` : null;
  await sendMail({
    to,
    subject: `New COI from ${vendor.company} to review`,
    html: wrap(`
      <p><strong>${esc(uploadedBy)}</strong> at <strong>${esc(vendor.company)}</strong> uploaded a new certificate of insurance in the vendor portal.</p>
      <p>They say it expires <strong>${esc(dateText(submission.expiration_date))}</strong>.</p>
      <p style="color:#b91c1c;font-weight:bold;">Check the expiration date and that NFC is additionally insured, then approve or reject it on the vendor's Documentation tab.</p>
      ${link ? button(link, "Review the COI") : ""}`),
  });
  return { sent: 1 };
}

/** To the vendor user who uploaded it: approved or not, and why. */
export async function notifyCoiReviewed({ vendor, submission, uploader, approved, expiration, reason }) {
  if (!uploader?.email) return { sent: 0 };
  const base = String(process.env.VENDOR_PORTAL_URL ?? "").replace(/\/+$/, "");
  const link = base ? `${base}/documents` : null;
  const first = String(uploader.name ?? "").split(/\s+/)[0] || "there";
  await sendMail({
    to: uploader.email,
    subject: approved ? "Your insurance certificate was accepted" : "We couldn't accept your insurance certificate",
    html: wrap(
      approved
        ? `<p>Hi ${esc(first)},</p>
           <p>Thanks. The certificate of insurance you uploaded for <strong>${esc(vendor.company)}</strong> is accepted and on file, good through <strong>${esc(dateText(expiration))}</strong>.</p>
           ${link ? button(link, "See your documents") : ""}`
        : `<p>Hi ${esc(first)},</p>
           <p>We couldn't accept the certificate of insurance you uploaded for <strong>${esc(vendor.company)}</strong> on ${esc(dateText(submission.created_at))}.</p>
           <div style="border-left:4px solid #E07B39;background:#f9fafb;padding:12px 16px;white-space:pre-wrap;">${esc(reason)}</div>
           <p>Please upload a corrected certificate in the vendor portal.</p>
           ${link ? button(link, "Upload a new certificate") : ""}`,
    ),
  });
  return { sent: 1 };
}
