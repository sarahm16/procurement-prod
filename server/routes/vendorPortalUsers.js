// routes/vendorPortalUsers.js — mounted at /api/vendors/:vendorId/portal-users
//
// Who at a vendor can sign in to the vendor portal. Sign-in is by email: they
// enter their address on the portal and get a one-time code, so there's no
// password to set up. Giving someone access emails them a welcome with the
// portal link.
//
//   GET   /                 { users: [...], contacts: [contacts with an email and no login] }
//   POST  /                 { name, email, phone?, contact_id?, send_welcome?, user_id }
//   PATCH /:userId          { name?, phone?, is_active?, user_id }
//                           turning access off signs them out everywhere
//   POST  /:userId/welcome  { user_id }   send the welcome email again
//
// Logins are never deleted, only turned off, so the updates and messages
// they posted keep a name.
import { Router } from "express";
import { sendMail } from "../services/mail.js";
import { logActivity } from "../utils/logActivity.js";
import { looksLikeEmail, normalizeEmail } from "../utils/portalAuth.js";

const VENDOR = 1;

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const clean = (s, max) => {
  const v = typeof s === "string" ? s.trim() : "";
  return v ? v.slice(0, max) : null;
};

const USER_SELECT = {
  id: true,
  name: true,
  email: true,
  phone: true,
  role: true,
  is_active: true,
  last_login_at: true,
  created_at: true,
  contact_id: true,
  InvitedBy: { select: { name: true } },
};

const serialize = (u) => ({
  id: u.id,
  name: u.name,
  email: u.email,
  phone: u.phone,
  role: u.role,
  is_active: u.is_active,
  last_login_at: u.last_login_at,
  created_at: u.created_at,
  contact_id: u.contact_id,
  invited_by: u.InvitedBy?.name ?? null,
});

export function welcomeEmail({ name, company }) {
  const base = String(process.env.VENDOR_PORTAL_URL ?? "").replace(/\/+$/, "");
  const first = name?.split(" ")[0] || "there";
  const subject = `Your vendor portal access for ${company}`;
  const html = `
  <div style="font-family: Arial, sans-serif; max-width: 520px; color: #1f2937;">
    <p>Hi ${esc(first)},</p>
    <p>You now have access to our vendor portal for <strong>${esc(company)}</strong>. Work orders we release to you show up there, and you can check in and out, upload photos and message us from it.</p>
    <p>There's no password. Sign in with this email address and we'll email you a code.</p>
    ${
      base
        ? `<p style="margin: 24px 0;">
      <a href="${esc(base)}" style="background: #1B3A5C; color: #ffffff; text-decoration: none; padding: 12px 20px; border-radius: 4px; font-weight: bold; display: inline-block;">Open the vendor portal</a>
    </p>`
        : ""
    }
    <p style="font-size: 12px; color: #9ca3af; margin-top: 24px;">If you weren't expecting this, you can ignore it.</p>
  </div>`;
  return { subject, html };
}

/** Send the welcome email; resolves to null, or the reason it didn't go out. */
async function sendWelcome(user, company) {
  try {
    await sendMail({ to: user.email, ...welcomeEmail({ name: user.name, company }) });
    return null;
  } catch (e) {
    console.error("Portal welcome email failed:", e);
    return "The welcome email didn't go out. Check the server log, or ask them to sign in at the portal with this email.";
  }
}

export default function vendorPortalUsersRouter(prisma) {
  const router = Router({ mergeParams: true });

  const vendorFor = async (req, res) => {
    const vendor = await prisma.vendors.findUnique({
      where: { id: Number(req.params.vendorId) },
      select: { id: true, company: true },
    });
    if (!vendor) res.status(404).json({ error: "Vendor not found" });
    return vendor;
  };

  const userFor = async (req, res, vendor) => {
    const user = await prisma.vendorUsers.findFirst({
      where: { id: Number(req.params.userId), vendor_id: vendor.id },
      select: USER_SELECT,
    });
    if (!user) res.status(404).json({ error: "Login not found" });
    return user;
  };

  router.get("/", async (req, res) => {
    try {
      const vendor = await vendorFor(req, res);
      if (!vendor) return;
      const [users, contacts] = await Promise.all([
        prisma.vendorUsers.findMany({
          where: { vendor_id: vendor.id },
          select: USER_SELECT,
          orderBy: [{ is_active: "desc" }, { name: "asc" }],
        }),
        prisma.vendorContacts.findMany({
          where: { vendor_id: vendor.id },
          select: { id: true, name: true, email: true, phone: true },
          orderBy: { name: "asc" },
        }),
      ]);
      const taken = new Set(users.map((u) => u.email));
      res.json({
        users: users.map(serialize),
        // Contacts who could be given access: they have an email nobody's using yet.
        contacts: contacts.filter((c) => c.email && looksLikeEmail(normalizeEmail(c.email)) && !taken.has(normalizeEmail(c.email))),
      });
    } catch (e) {
      console.error("Error loading portal users:", e);
      res.status(500).json({ error: "Internal Server Error" });
    }
  });

  router.post("/", async (req, res) => {
    try {
      const vendor = await vendorFor(req, res);
      if (!vendor) return;
      const { user_id, send_welcome = true } = req.body ?? {};
      const name = clean(req.body?.name, 100);
      const email = normalizeEmail(req.body?.email);
      const phone = clean(req.body?.phone, 20);
      if (!name) return res.status(400).json({ error: "Enter their name" });
      if (!looksLikeEmail(email)) return res.status(400).json({ error: "Enter a valid email address" });

      // Email is the login, so it can only belong to one vendor.
      const existing = await prisma.vendorUsers.findUnique({
        where: { email },
        select: { id: true, vendor_id: true, is_active: true, Vendor: { select: { company: true } } },
      });
      if (existing) {
        return res.status(409).json({
          error:
            existing.vendor_id === vendor.id
              ? existing.is_active
                ? `${email} already has access`
                : `${email} had access before. Turn it back on from the list.`
              : `${email} already signs in to the portal for ${existing.Vendor?.company ?? "another vendor"}. Each email can only belong to one vendor.`,
        });
      }

      let contactId = null;
      if (req.body?.contact_id) {
        const contact = await prisma.vendorContacts.findFirst({
          where: { id: Number(req.body.contact_id), vendor_id: vendor.id },
          select: { id: true },
        });
        if (!contact) return res.status(400).json({ error: "That contact isn't one of this vendor's" });
        contactId = contact.id;
      }

      const created = await prisma.$transaction(async (tx) => {
        const u = await tx.vendorUsers.create({
          data: {
            vendor_id: vendor.id,
            contact_id: contactId,
            name,
            email,
            phone,
            role: "member",
            invited_by: Number(user_id) || null,
          },
          select: USER_SELECT,
        });
        await logActivity(tx, {
          entityTypeId: VENDOR,
          entityId: vendor.id,
          userId: user_id,
          action: `Gave ${name} (${email}) vendor portal access`,
        });
        return u;
      });

      const welcome_error = send_welcome ? await sendWelcome(created, vendor.company) : null;
      res.status(201).json({ user: serialize(created), welcome_sent: Boolean(send_welcome) && !welcome_error, welcome_error });
    } catch (e) {
      if (e.code === "P2002") return res.status(409).json({ error: "That email already has portal access" });
      console.error("Error adding portal user:", e);
      res.status(500).json({ error: "Internal Server Error" });
    }
  });

  router.patch("/:userId", async (req, res) => {
    try {
      const vendor = await vendorFor(req, res);
      if (!vendor) return;
      const user = await userFor(req, res, vendor);
      if (!user) return;
      const { user_id } = req.body ?? {};

      const data = {};
      if ("name" in (req.body ?? {})) {
        const name = clean(req.body.name, 100);
        if (!name) return res.status(400).json({ error: "Enter their name" });
        if (name !== user.name) data.name = name;
      }
      if ("phone" in (req.body ?? {})) {
        const phone = clean(req.body.phone, 20);
        if (phone !== user.phone) data.phone = phone;
      }
      if ("is_active" in (req.body ?? {}) && Boolean(req.body.is_active) !== user.is_active) {
        data.is_active = Boolean(req.body.is_active);
      }
      if (!Object.keys(data).length) return res.json({ user: serialize(user) });

      const updated = await prisma.$transaction(async (tx) => {
        const u = await tx.vendorUsers.update({ where: { id: user.id }, data, select: USER_SELECT });
        // Turning access off signs them out on every device right away.
        if (data.is_active === false) {
          await tx.vendorSessions.updateMany({
            where: { vendor_user_id: user.id, revoked_at: null },
            data: { revoked_at: new Date() },
          });
        }
        const action =
          data.is_active === false
            ? `Turned off ${u.name}'s vendor portal access`
            : data.is_active === true
              ? `Turned ${u.name}'s vendor portal access back on`
              : `Updated ${u.name}'s portal login`;
        await logActivity(tx, { entityTypeId: VENDOR, entityId: vendor.id, userId: user_id, action });
        return u;
      });
      res.json({ user: serialize(updated) });
    } catch (e) {
      console.error("Error updating portal user:", e);
      res.status(500).json({ error: "Internal Server Error" });
    }
  });

  router.post("/:userId/welcome", async (req, res) => {
    try {
      const vendor = await vendorFor(req, res);
      if (!vendor) return;
      const user = await userFor(req, res, vendor);
      if (!user) return;
      if (!user.is_active) return res.status(400).json({ error: "Turn their access back on first" });
      const welcome_error = await sendWelcome(user, vendor.company);
      if (welcome_error) return res.status(502).json({ error: welcome_error });
      await logActivity(prisma, {
        entityTypeId: VENDOR,
        entityId: vendor.id,
        userId: req.body?.user_id,
        action: `Resent ${user.name}'s vendor portal welcome email`,
      });
      res.json({ ok: true });
    } catch (e) {
      console.error("Error resending portal welcome:", e);
      res.status(500).json({ error: "Internal Server Error" });
    }
  });

  return router;
}
