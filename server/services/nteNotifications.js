// services/nteNotifications.js — emails about NTE increase requests.
//
//   notifyNteRequested  the vendor asked for more → the work order's Team
//                       (or OPS_NOTIFICATIONS_EMAIL if nobody's on it)
//   notifyNteDecided    we approved or denied it → the vendor user who asked
//
// Call without awaiting, so a mail problem never fails the request:
//   notifyNteRequested(prisma, id).catch((e) => console.error(...))
import { sendMail } from "./mail.js";
import { WORK_ORDER, money, num } from "./nteRequests.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const base = (key) => String(process.env[key] ?? "").replace(/\/+$/, "");
const button = (href, text) =>
  `<p style="margin:24px 0;"><a href="${esc(href)}" style="background:#1B3A5C;color:#fff;text-decoration:none;padding:12px 20px;border-radius:4px;font-weight:bold;display:inline-block;">${esc(text)}</a></p>`;
const row = (k, v) => (v ? `<tr><td style="padding:4px 16px 4px 0;color:#6b7280;vertical-align:top;">${k}</td><td style="padding:4px 0;">${v}</td></tr>` : "");
const quote = (t) => `<div style="border-left:4px solid #E07B39;background:#f9fafb;padding:12px 16px;white-space:pre-wrap;">${esc(t)}</div>`;
const wrap = (body) => `<div style="font-family: Arial, sans-serif; max-width: 560px; color: #1f2937; font-size: 15px; line-height: 1.5;">${body}</div>`;

async function teamEmails(prisma, workOrderId) {
  const team = await prisma.roleAssignments.findMany({
    where: { entity_type_id: WORK_ORDER, entity_id: workOrderId },
    select: { Employee: { select: { email: true, terminated: true } } },
  });
  const emails = [...new Set(team.map((t) => t.Employee).filter((e) => e && !e.terminated && e.email).map((e) => e.email.trim().toLowerCase()))];
  if (!emails.length && process.env.OPS_NOTIFICATIONS_EMAIL) emails.push(process.env.OPS_NOTIFICATIONS_EMAIL.trim());
  return emails;
}

async function load(prisma, id) {
  const r = await prisma.workOrderNteRequests.findUnique({ where: { id } });
  if (!r) return null;
  const [wo, vu] = await Promise.all([
    prisma.workOrders.findUnique({
      where: { id: r.work_order_id },
      select: { id: true, work_order_number: true, Vendor: { select: { company: true } }, Site: { select: { store: true, Client: { select: { client: true } } } } },
    }),
    r.requested_by_vendor_user_id
      ? prisma.vendorUsers.findUnique({ where: { id: r.requested_by_vendor_user_id }, select: { name: true, email: true } })
      : null,
  ]);
  return { r, wo, vu };
}

export async function notifyNteRequested(prisma, id) {
  const x = await load(prisma, id);
  if (!x?.wo) return { sent: 0 };
  const { r, wo, vu } = x;
  const to = await teamEmails(prisma, wo.id);
  if (!to.length) return { sent: 0, skipped: "no recipients" };
  const company = wo.Vendor?.company ?? "The vendor";
  const link = base("OPS_APP_URL") ? `${base("OPS_APP_URL")}/workorders/${wo.id}` : null;
  const site = [wo.Site?.Client?.client, wo.Site?.store].filter(Boolean).join(" · ");
  const subject = `NTE increase request on ${wo.work_order_number}: ${money(num(r.vendor_amount))} more`;
  const html = wrap(`
    <p><strong>${esc(company)}</strong> is asking for <strong>${esc(money(num(r.vendor_amount)))} more</strong> on ${esc(wo.work_order_number)}.</p>
    <table style="border-collapse:collapse;font-size:14px;margin-bottom:16px;">
      ${row("Site", esc(site))}
      ${row("Asked by", esc(vu?.name))}
    </table>
    ${quote(r.reason)}
    <p style="color:#b91c1c;font-weight:bold;margin-top:20px;">Approve it, deny it, or send it to the client from the work order's NTE requests.</p>
    ${link ? button(link, "Review the request") : ""}`);
  await Promise.all(to.map((addr) => sendMail({ to: addr, subject, html })));
  return { sent: to.length };
}

export async function notifyNteDecided(prisma, id) {
  const x = await load(prisma, id);
  if (!x?.vu?.email || !x.wo) return { sent: 0 };
  const { r, wo, vu } = x;
  const approved = r.status === "approved";
  const first = String(vu.name ?? "").split(/\s+/)[0] || "there";
  const asked = num(r.vendor_amount);
  const got = num(r.approved_vendor_amount);
  const link = base("VENDOR_PORTAL_URL") ? `${base("VENDOR_PORTAL_URL")}/work-orders/${wo.id}` : null;
  await sendMail({
    to: vu.email,
    subject: `Your NTE increase on ${wo.work_order_number} was ${approved ? "approved" : "denied"}`,
    html: wrap(
      approved
        ? `<p>Hi ${esc(first)},</p>
           <p>Your request for more on <strong>${esc(wo.work_order_number)}</strong> was <strong style="color:#15803d;">approved</strong>${
             got != null && got !== asked ? `: <strong>${esc(money(got))}</strong> more (you asked for ${esc(money(asked))})` : `: <strong>${esc(money(got ?? asked))}</strong> more`
           }. It's added to what you're paid for this work order.</p>
           ${link ? button(link, "View the work order") : ""}`
        : `<p>Hi ${esc(first)},</p>
           <p>Your request for ${esc(money(asked))} more on <strong>${esc(wo.work_order_number)}</strong> was <strong style="color:#b91c1c;">denied</strong>.</p>
           ${r.deny_reason ? quote(r.deny_reason) : ""}
           <p>Questions? Reply on the work order's Messages.</p>
           ${link ? button(link, "View the work order") : ""}`,
    ),
  });
  return { sent: 1 };
}
