// routes/clientPortalUsers.js — mounted at /api/clients/:clientId/portal-users
//
// Who at a client can sign in to the client portal. Same idea as vendor
// portal access: sign-in is by emailed code, so giving access is just a name
// and an email, and they get a welcome email with the portal link. On top of
// that, a client login has:
//
//   role   "admin"  can manage the client's other logins in the portal (later)
//          "member" everyone else
//   sites  none = every site of the client (now and future), or a list that
//          limits them to just those sites (a store manager, say)
//
//   GET   /                 { users, contacts, sites }
//   POST  /                 { name, email, phone?, contact_id?, role?, site_ids?, send_welcome?, user_id }
//   PATCH /:userId          { name?, phone?, role?, site_ids?, is_active?, user_id }
//                           turning access off signs them out everywhere;
//                           site_ids [] = all sites again
//   POST  /:userId/welcome  { user_id }   send the welcome email again
//
// Logins are never deleted, only turned off, so the work orders and messages
// they sent keep a name.
import { Router } from "express";
import { sendMail } from "../services/mail.js";
import { logActivity } from "../utils/logActivity.js";
import { looksLikeEmail, normalizeEmail } from "../utils/portalAuth.js";

const CLIENT = 3;
export const ROLES = { admin: "Admin", member: "Member" };

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const clean = (s, max) => {
  const v = typeof s === "string" ? s.trim() : "";
  return v ? v.slice(0, max) : null;
};

class AccessError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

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
  invited_by_client_user_id: true,
  InvitedBy: { select: { name: true } },
  Sites: { select: { site_id: true } },
};

const serialize = (u, clientInviter = null) => ({
  id: u.id,
  name: u.name,
  email: u.email,
  phone: u.phone,
  role: u.role === "admin" ? "admin" : "member",
  is_active: u.is_active,
  last_login_at: u.last_login_at,
  created_at: u.created_at,
  contact_id: u.contact_id,
  // An employee, or (for someone a client admin added in the portal) that admin
  invited_by: u.InvitedBy?.name ?? (clientInviter ? `${clientInviter} (client admin)` : null),
  // [] = every site
  site_ids: (u.Sites ?? []).map((s) => s.site_id).sort((a, b) => a - b),
});

export function clientWelcomeEmail({ name, company, siteNames }) {
  const base = String(process.env.CLIENT_PORTAL_URL ?? "").replace(/\/+$/, "");
  const first = name?.split(" ")[0] || "there";
  const subject = `Your NFC client portal access for ${company}`;
  const scope = siteNames?.length
    ? `for ${siteNames.length === 1 ? esc(siteNames[0]) : `${siteNames.length} of your sites`}`
    : `for all of <strong>${esc(company)}</strong>'s sites`;
  const html = `
  <div style="font-family: Arial, sans-serif; max-width: 520px; color: #1f2937;">
    <p>Hi ${esc(first)},</p>
    <p>You now have access to the NFC client portal ${scope}. You can submit work orders, see where each one stands, look at completion photos and message our team.</p>
    <p>There's no password. Sign in with this email address and we'll email you a code.</p>
    ${
      base
        ? `<p style="margin: 24px 0;">
      <a href="${esc(base)}" style="background: #1B3A5C; color: #ffffff; text-decoration: none; padding: 12px 20px; border-radius: 4px; font-weight: bold; display: inline-block;">Open the client portal</a>
    </p>`
        : ""
    }
    <p style="font-size: 12px; color: #9ca3af; margin-top: 24px;">If you weren't expecting this, you can ignore it.</p>
  </div>`;
  return { subject, html };
}

export default function clientPortalUsersRouter(prisma) {
  const router = Router({ mergeParams: true });

  const fail = (res, e, what) => {
    if (e instanceof AccessError) return res.status(e.status).json({ error: e.message });
    if (e.code === "P2002") return res.status(409).json({ error: "That email already has portal access" });
    console.error(`Error ${what}:`, e);
    return res.status(500).json({ error: "Internal Server Error" });
  };

  // Who in ops did it; checked first so nothing happens without it.
  const actorOf = (req) => {
    const id = Number(req.body?.user_id);
    if (!Number.isInteger(id) || id <= 0) throw new AccessError(400, "user_id is required");
    return id;
  };

  const clientFor = async (req) => {
    const id = Number(req.params.clientId);
    const client = Number.isInteger(id)
      ? await prisma.clients.findUnique({ where: { id }, select: { id: true, client: true } })
      : null;
    if (!client) throw new AccessError(404, "Client not found");
    return client;
  };
  const userFor = async (req, client) => {
    const id = Number(req.params.userId);
    const user = Number.isInteger(id)
      ? await prisma.clientUsers.findFirst({ where: { id, client_id: client.id }, select: USER_SELECT })
      : null;
    if (!user) throw new AccessError(404, "Login not found");
    return user;
  };
  const roleOf = (raw, fallback = "member") => {
    if (raw == null || raw === "") return fallback;
    if (!(raw in ROLES)) throw new AccessError(400, "Role must be admin or member");
    return raw;
  };
  /** Site ids, all belonging to this client; [] = every site. */
  const siteIdsOf = async (raw, client) => {
    if (raw == null) return [];
    if (!Array.isArray(raw)) throw new AccessError(400, "site_ids must be a list");
    const ids = [...new Set(raw.map(Number))];
    if (ids.some((n) => !Number.isInteger(n))) throw new AccessError(400, "site_ids must be site ids");
    if (!ids.length) return [];
    const found = await prisma.sites.findMany({ where: { client_id: client.id, id: { in: ids } }, select: { id: true } });
    if (found.length !== ids.length) throw new AccessError(400, "Some of those sites aren't this client's");
    return ids.sort((a, b) => a - b);
  };
  const siteNames = async (ids) =>
    ids.length
      ? (await prisma.sites.findMany({ where: { id: { in: ids } }, select: { store: true } })).map((s) => s.store).filter(Boolean)
      : [];
  const scopeText = (names) => (names.length ? `${names.length === 1 ? names[0] : `${names.length} sites`}` : "all sites");

  /** Send the welcome email; resolves to null, or the reason it didn't go out. */
  const sendWelcome = async (user, client) => {
    try {
      const names = await siteNames(user.site_ids ?? (user.Sites ?? []).map((s) => s.site_id));
      await sendMail({ to: user.email, ...clientWelcomeEmail({ name: user.name, company: client.client, siteNames: names }) });
      return null;
    } catch (e) {
      console.error("Client portal welcome email failed:", e);
      return "The welcome email didn't go out. Check the server log, or ask them to sign in at the portal with this email.";
    }
  };

  router.get("/", async (req, res) => {
    try {
      const client = await clientFor(req);
      const [users, contacts, sites] = await Promise.all([
        prisma.clientUsers.findMany({ where: { client_id: client.id }, select: USER_SELECT, orderBy: [{ is_active: "desc" }, { name: "asc" }] }),
        prisma.clientContacts.findMany({ where: { client_id: client.id }, select: { id: true, name: true, email: true, phone: true }, orderBy: { name: "asc" } }),
        prisma.sites.findMany({ where: { client_id: client.id }, select: { id: true, store: true, mailing_city: true, mailing_state: true } }),
      ]);
      const taken = new Set(users.map((u) => u.email));
      const byId = new Map(users.map((u) => [u.id, u.name]));
      res.json({
        users: users.map((u) => serialize(u, u.invited_by_client_user_id ? byId.get(u.invited_by_client_user_id) : null)),
        // Contacts who could be given access: they have an email nobody's using yet.
        contacts: contacts.filter((c) => c.email && looksLikeEmail(normalizeEmail(c.email)) && !taken.has(normalizeEmail(c.email))),
        sites: sites
          .map((s) => ({ id: s.id, name: s.store || `Site ${s.id}`, city: s.mailing_city, state: s.mailing_state }))
          .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" })),
      });
    } catch (e) {
      fail(res, e, "loading client portal users");
    }
  });

  router.post("/", async (req, res) => {
    try {
      actorOf(req);
      const client = await clientFor(req);
      const b = req.body ?? {};
      const name = clean(b.name, 100);
      const email = normalizeEmail(b.email);
      const phone = clean(b.phone, 20);
      if (!name) throw new AccessError(400, "Enter their name");
      if (!looksLikeEmail(email)) throw new AccessError(400, "Enter a valid email address");
      const role = roleOf(b.role);
      const siteIds = await siteIdsOf(b.site_ids, client);

      // Email is the login, so it can only belong to one client.
      const existing = await prisma.clientUsers.findUnique({
        where: { email },
        select: { id: true, client_id: true, is_active: true, Client: { select: { client: true } } },
      });
      if (existing) {
        throw new AccessError(
          409,
          existing.client_id === client.id
            ? existing.is_active
              ? `${email} already has access`
              : `${email} had access before. Turn it back on from the list.`
            : `${email} already signs in to the client portal for ${existing.Client?.client ?? "another client"}. Each email can only belong to one client.`,
        );
      }

      let contactId = null;
      if (b.contact_id) {
        const contact = await prisma.clientContacts.findFirst({ where: { id: Number(b.contact_id), client_id: client.id }, select: { id: true } });
        if (!contact) throw new AccessError(400, "That contact isn't one of this client's");
        contactId = contact.id;
      }

      const names = await siteNames(siteIds);
      const created = await prisma.$transaction(async (tx) => {
        const u = await tx.clientUsers.create({
          data: { client_id: client.id, contact_id: contactId, name, email, phone, role, invited_by: Number(b.user_id) || null },
          select: { id: true },
        });
        if (siteIds.length) {
          await tx.clientUserSites.createMany({ data: siteIds.map((site_id) => ({ client_user_id: u.id, site_id })) });
        }
        await logActivity(tx, {
          entityTypeId: CLIENT,
          entityId: client.id,
          userId: b.user_id,
          action: `Gave ${name} (${email}) client portal access${role === "admin" ? " as an admin" : ""}, for ${scopeText(names)}`,
        });
        return tx.clientUsers.findUnique({ where: { id: u.id }, select: USER_SELECT });
      });

      const send = b.send_welcome !== false;
      const welcome_error = send ? await sendWelcome(created, client) : null;
      res.status(201).json({ user: serialize(created), welcome_sent: send && !welcome_error, welcome_error });
    } catch (e) {
      fail(res, e, "adding a client portal user");
    }
  });

  router.patch("/:userId", async (req, res) => {
    try {
      actorOf(req);
      const client = await clientFor(req);
      const user = await userFor(req, client);
      const b = req.body ?? {};
      const data = {};
      const changes = [];

      if ("name" in b) {
        const name = clean(b.name, 100);
        if (!name) throw new AccessError(400, "Enter their name");
        if (name !== user.name) data.name = name;
      }
      if ("phone" in b) {
        const phone = clean(b.phone, 20);
        if (phone !== user.phone) data.phone = phone;
      }
      if ("role" in b) {
        const role = roleOf(b.role);
        if (role !== serialize(user).role) {
          data.role = role;
          changes.push(role === "admin" ? "made them an admin" : "made them a member");
        }
      }
      let newSites = null;
      if ("site_ids" in b) {
        const ids = await siteIdsOf(b.site_ids, client);
        if (ids.join(",") !== serialize(user).site_ids.join(",")) {
          newSites = ids;
          changes.push(`set their sites to ${scopeText(await siteNames(ids))}`);
        }
      }
      if ("is_active" in b && Boolean(b.is_active) !== user.is_active) data.is_active = Boolean(b.is_active);
      if (!Object.keys(data).length && !newSites) return res.json({ user: serialize(user) });

      const updated = await prisma.$transaction(async (tx) => {
        if (Object.keys(data).length) await tx.clientUsers.update({ where: { id: user.id }, data });
        if (newSites) {
          await tx.clientUserSites.deleteMany({ where: { client_user_id: user.id } });
          if (newSites.length) await tx.clientUserSites.createMany({ data: newSites.map((site_id) => ({ client_user_id: user.id, site_id })) });
        }
        // Turning access off signs them out on every device right away.
        if (data.is_active === false) {
          await tx.clientSessions.updateMany({ where: { client_user_id: user.id, revoked_at: null }, data: { revoked_at: new Date() } });
        }
        const who = data.name ?? user.name;
        const action =
          data.is_active === false
            ? `Turned off ${who}'s client portal access`
            : data.is_active === true
              ? `Turned ${who}'s client portal access back on`
              : changes.length
                ? `Updated ${who}'s client portal access: ${changes.join(", ")}`
                : `Updated ${who}'s client portal login`;
        await logActivity(tx, { entityTypeId: CLIENT, entityId: client.id, userId: b.user_id, action });
        return tx.clientUsers.findUnique({ where: { id: user.id }, select: USER_SELECT });
      });
      res.json({ user: serialize(updated) });
    } catch (e) {
      fail(res, e, "updating a client portal user");
    }
  });

  router.post("/:userId/welcome", async (req, res) => {
    try {
      actorOf(req);
      const client = await clientFor(req);
      const user = await userFor(req, client);
      if (!user.is_active) throw new AccessError(400, "Turn their access back on first");
      const welcome_error = await sendWelcome(user, client);
      if (welcome_error) return res.status(502).json({ error: welcome_error });
      await logActivity(prisma, {
        entityTypeId: CLIENT,
        entityId: client.id,
        userId: req.body?.user_id,
        action: `Resent ${user.name}'s client portal welcome email`,
      });
      res.json({ ok: true });
    } catch (e) {
      fail(res, e, "resending a client portal welcome");
    }
  });

  return router;
}
