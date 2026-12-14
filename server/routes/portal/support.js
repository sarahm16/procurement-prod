// routes/portal/support.js — "Help & support" in the vendor portal.
//
//   POST /api/portal/support   multipart: topic, message, page, files (up to 3, 3 MB in all)
//
// Emails VENDOR_SUPPORT_EMAIL (or OPS_NOTIFICATIONS_EMAIL) with who wrote in,
// their company and the page they were on. Reply-To is the vendor user, so
// your team can answer straight from their inbox. The vendor gets a short
// "we got it" copy.
//
// Questions about a work order don't come here: the portal posts those to
// the work order's Messages, which already emails its team.
//
// Mount:
//   app.use("/api/portal/support", portalSupportRouter(prisma));
import { Router } from "express";
import multer from "multer";
import requireVendor from "../../middleware/requireVendor.js";
import { sendMail } from "../../services/mail.js";

export const TOPICS = {
  payment: "Payments and invoices",
  documents: "Documents and insurance",
  account: "Signing in or the portal",
  other: "Something else",
};
const MAX_FILES = 3;
const MAX_TOTAL_MB = 3; // what Graph accepts as inline attachments
const MAX_MESSAGE = 4000;
const PER_HOUR = 10;
const FILE_TYPES = /^(image\/|application\/pdf$|text\/plain$|application\/(msword|vnd\.openxmlformats-officedocument\.|vnd\.ms-excel))/;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_TOTAL_MB * 1024 * 1024, files: MAX_FILES },
});

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const row = (k, v) => (v ? `<tr><td style="padding:4px 16px 4px 0;color:#6b7280;vertical-align:top;">${k}</td><td style="padding:4px 0;">${v}</td></tr>` : "");
const quote = (text) =>
  `<div style="border-left:4px solid #E07B39;background:#f9fafb;padding:12px 16px;white-space:pre-wrap;font-size:14px;line-height:1.5;">${esc(text)}</div>`;

export const supportInbox = () => (process.env.VENDOR_SUPPORT_EMAIL || process.env.OPS_NOTIFICATIONS_EMAIL || "").trim();

export default function portalSupportRouter(prisma, { now = () => Date.now() } = {}) {
  const router = Router();
  router.use(requireVendor(prisma));
  const recent = new Map(); // vendor user id → send times in the last hour

  router.post(
    "/",
    (req, res, next) =>
      upload.array("files", MAX_FILES)(req, res, (err) => {
        if (!err) return next();
        res.status(400).json({
          error:
            err.code === "LIMIT_FILE_SIZE"
              ? `Attachments have to be under ${MAX_TOTAL_MB} MB in all.`
              : err.code === "LIMIT_FILE_COUNT"
                ? `Attach up to ${MAX_FILES} files.`
                : "Couldn't read the attachments. Try again.",
        });
      }),
    async (req, res) => {
      const topic = String(req.body?.topic ?? "");
      const message = String(req.body?.message ?? "").trim();
      const page = String(req.body?.page ?? "").slice(0, 200);
      const files = req.files ?? [];

      if (!TOPICS[topic]) return res.status(400).json({ error: "Pick what it's about." });
      if (!message) return res.status(400).json({ error: "Write your message." });
      if (message.length > MAX_MESSAGE) return res.status(400).json({ error: `Keep it under ${MAX_MESSAGE} characters.` });
      if (files.some((f) => !FILE_TYPES.test(f.mimetype))) {
        return res.status(400).json({ error: "Attach photos, PDFs, Word or Excel files." });
      }
      if (files.reduce((n, f) => n + f.size, 0) > MAX_TOTAL_MB * 1024 * 1024) {
        return res.status(400).json({ error: `Attachments have to be under ${MAX_TOTAL_MB} MB in all.` });
      }
      const to = supportInbox();
      if (!to) {
        console.error("Vendor support: VENDOR_SUPPORT_EMAIL isn't set");
        return res.status(503).json({ error: "Messages can't be sent from here right now. Contact your NFC coordinator." });
      }

      // A little flood control: 10 an hour per person.
      const t = now();
      const times = (recent.get(req.vendorUser.id) ?? []).filter((x) => t - x < 3600_000);
      if (times.length >= PER_HOUR) {
        return res.status(429).json({ error: "You've sent a lot of messages in the last hour. Try again a bit later." });
      }

      try {
        const [user, vendor] = await Promise.all([
          prisma.vendorUsers.findUnique({ where: { id: req.vendorUser.id }, select: { name: true, email: true, phone: true } }),
          prisma.vendors.findUnique({ where: { id: req.vendorId }, select: { id: true, company: true } }),
        ]);
        const name = user?.name ?? req.vendorUser.name;
        const email = user?.email ?? req.vendorUser.email;
        const company = vendor?.company ?? "A vendor";
        const ops = String(process.env.OPS_APP_URL ?? "").replace(/\/+$/, "");
        const portal = String(process.env.VENDOR_PORTAL_URL ?? "").replace(/\/+$/, "");
        const attachments = files.map((f) => ({ name: f.originalname.slice(0, 200), contentType: f.mimetype, content: f.buffer }));

        await sendMail({
          to,
          replyTo: email,
          subject: `${TOPICS[topic]}: ${company} (vendor portal)`,
          attachments,
          html: `
          <div style="font-family: Arial, sans-serif; max-width: 600px; color: #1f2937; font-size: 15px;">
            <p style="margin:0 0 16px;"><strong>${esc(name)}</strong> at <strong>${esc(company)}</strong> sent a message from the vendor portal.</p>
            <table style="border-collapse:collapse;font-size:14px;margin-bottom:16px;">
              ${row("About", esc(TOPICS[topic]))}
              ${row("From", `${esc(name)} &lt;<a href="mailto:${esc(email)}">${esc(email)}</a>&gt;`)}
              ${row("Phone", user?.phone ? esc(user.phone) : "")}
              ${row("Vendor", ops && vendor ? `<a href="${esc(`${ops}/vendors/${vendor.id}`)}">${esc(company)}</a>` : esc(company))}
              ${row("Page", page ? esc(portal ? `${portal}${page}` : page) : "")}
              ${row("Attached", attachments.length ? esc(attachments.map((a) => a.name).join(", ")) : "")}
            </table>
            ${quote(message)}
            <p style="color:#6b7280;font-size:13px;margin-top:20px;">Reply to this email to answer ${esc(name.split(/\s+/)[0] || name)} directly.</p>
          </div>`,
        });
        times.push(t);
        recent.set(req.vendorUser.id, times);

        // Their copy. If it fails, the message still went through.
        sendMail({
          to: email,
          subject: "We got your message",
          html: `
          <div style="font-family: Arial, sans-serif; max-width: 560px; color: #1f2937; font-size: 15px; line-height: 1.5;">
            <p>Hi ${esc(name.split(/\s+/)[0] || "there")},</p>
            <p>Thanks for getting in touch. Our team has your message about <strong>${esc(TOPICS[topic].toLowerCase())}</strong> and will reply to this email address.</p>
            ${quote(message)}
          </div>`,
        }).catch((e) => console.error("Vendor support: confirmation email failed:", e));

        res.status(201).json({ sent: true, reply_to: email });
      } catch (e) {
        console.error("Vendor support: couldn't send:", e);
        res.status(502).json({ error: "Couldn't send your message. Try again in a minute." });
      }
    },
  );

  return router;
}
