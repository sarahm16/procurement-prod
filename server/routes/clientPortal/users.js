// routes/clientPortal/users.js — client admins managing their own company's
// portal logins. Mounted at /api/client-portal/users
//
//   GET   /                 → { users, sites, can_grant_all, me }
//   POST  /                 { name, email, phone?, role?, site_ids?, send_welcome? }
//   PATCH /:userId          { name?, phone?, role?, site_ids?, is_active? }
//   POST  /:userId/welcome  send the portal link again
//
// Only admins get in (members get 403). The same rules as ops' Portal Access
// card, plus a few so a client can't lock itself out or reach past its admin:
//   - an admin can't change their own role or sites, or turn themselves off
//   - the last active admin can't be made a member or turned off
//   - an admin limited to some sites can only give out those sites (never
//     "all sites"), and can only change people whose sites are all theirs
//   - an email that already signs in for another company is refused without
//     saying which company
// Every change goes on the client's activity log as done by the admin.
import { Router } from "express";
import requireClient from "../../middleware/requireClient.js";
import { sendMail } from "../../services/mail.js";
import { logActivity } from "../../utils/logActivity.js";
import { looksLikeEmail, normalizeEmail } from "../../utils/portalAuth.js";
import { ROLES, clientWelcomeEmail } from "../clientPortalUsers.js";

const CLIENT = 3;
const clean = (s, max) => {
  const v = typeof s === "string" ? s.trim() : "";
  return v ? v.slice(0, max) : null;
};

class UsersError extends Error {
  constructor(status, message, field) {
    super(message);
    this.status = status;
    this.field = field;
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
  invited_by_client_user_id: true,
  InvitedBy: { select: { name: true } },
  Sites: { select: { site_id: true } },
};
const sitesOf = (u) => (u.Sites ?? []).map((s) => s.site_id).sort((a, b) => a - b);
const roleOf = (u) => (u.role === "admin" ? "admin" : "member");

export default function clientPortalUsersSelfServiceRouter(prisma) {
  const router = Router();
  router.use(requireClient(prisma));
  router.use((req, res, next) => {
    if (req.clientUser?.role !== "admin") return res.status(403).json({ error: "Only your company's portal admins can manage users." });
    next();
  });

  const fail = (res, e, what) => {
    if (e instanceof UsersError) return res.status(e.status).json({ error: e.message, ...(e.field && { field: e.field }) });
    if (e.code === "P2002") return res.status(409).json({ error: "That email can't be added. Contact your NFC account manager." });
    console.error(`Client portal: couldn't ${what}:`, e);
    return res.status(500).json({ error: `Couldn't ${what}. Try again in a minute.` });
  };

  /** What this admin may hand out: null = any site (and "all sites"). */
  const mySites = (req) => req.siteIds ?? null;
  /** Whether this admin may change that person. */
  const canManage = (req, u) => {
    if (u.id === req.clientUser.id) return false;
    const mine = mySites(req);
    if (!mine) return true;
    const theirs = sitesOf(u);
    return theirs.length > 0 && theirs.every((id) => mine.includes(id));
  };

  const clientSites = (req) =>
    prisma.sites.findMany({
      where: { client_id: req.clientId, ...(req.siteIds && { id: { in: req.siteIds } }) },
      select: { id: true, store: true, mailing_city: true, mailing_state: true },
    });

  /** Validate site_ids against what this admin may give; [] = all sites. */
  const siteIdsOf = async (req, raw) => {
    const mine = mySites(req);
    const ids = raw == null ? [] : Array.isArray(raw) ? [...new Set(raw.map(Number))] : null;
    if (!ids || ids.some((n) => !Number.isInteger(n))) throw new UsersError(400, "site_ids must be a list of sites", "site_ids");
    if (!ids.length) {
      if (mine) throw new UsersError(400, "Pick which of your sites they can see.", "site_ids");
      return [];
    }
    const found = await prisma.sites.findMany({ where: { client_id: req.clientId, id: { in: ids } }, select: { id: true } });
    if (found.length !== ids.length || (mine && ids.some((id) => !mine.includes(id)))) {
      throw new UsersError(400, "Some of those sites aren't ones you can give access to.", "site_ids");
    }
    return ids.sort((a, b) => a - b);
  };

  const siteNames = async (ids) =>
    ids.length ? (await prisma.sites.findMany({ where: { id: { in: ids } }, select: { store: true } })).map((s) => s.store).filter(Boolean) : [];
  const scopeText = (names) => (names.length ? (names.length === 1 ? names[0] : `${names.length} sites`) : "all sites");

  const company = async (req) => (await prisma.clients.findUnique({ where: { id: req.clientId }, select: { client: true } }))?.client ?? "your company";

  const sendWelcome = async (req, u) => {
    try {
      const names = await siteNames(sitesOf(u));
      const { subject, html } = clientWelcomeEmail({ name: u.name, company: await company(req), siteNames: names });
      await sendMail({ to: u.email, subject, html, replyTo: req.clientUser.email });
      return null;
    } catch (e) {
      console.error("Client portal welcome email failed:", e);
      return "The welcome email didn't go out. They can still sign in at the portal with their email.";
    }
  };

  const view = async (req) => {
    const users = await prisma.clientUsers.findMany({
      where: { client_id: req.clientId },
      select: USER_SELECT,
      orderBy: [{ is_active: "desc" }, { name: "asc" }],
    });
    const inviterIds = [...new Set(users.map((u) => u.invited_by_client_user_id).filter(Boolean))];
    const inviters = new Map(users.filter((u) => inviterIds.includes(u.id)).map((u) => [u.id, u.name]));
    const sites = await clientSites(req);
    return {
      me: req.clientUser.id,
      can_grant_all: !mySites(req),
      sites: sites
        .map((s) => ({ id: s.id, name: s.store || `Site ${s.id}`, city: s.mailing_city, state: s.mailing_state }))
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" })),
      users: users.map((u) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        phone: u.phone,
        role: roleOf(u),
        is_active: u.is_active,
        last_login_at: u.last_login_at,
        created_at: u.created_at,
        site_ids: sitesOf(u),
        // Who added them: someone at the client, or NFC
        added_by: u.invited_by_client_user_id ? inviters.get(u.invited_by_client_user_id) ?? null : u.InvitedBy ? "NFC" : null,
        is_me: u.id === req.clientUser.id,
        can_manage: canManage(req, u),
      })),
    };
  };

  const userFor = async (req) => {
    const id = Number(req.params.userId);
    const u = Number.isInteger(id) ? await prisma.clientUsers.findFirst({ where: { id, client_id: req.clientId }, select: USER_SELECT }) : null;
    if (!u) throw new UsersError(404, "User not found.");
    return u;
  };
  const otherActiveAdmins = (req, exceptId) =>
    prisma.clientUsers.count({ where: { client_id: req.clientId, role: "admin", is_active: true, id: { not: exceptId } } });

  router.get("/", async (req, res) => {
    try {
      res.json(await view(req));
    } catch (e) {
      fail(res, e, "load your users");
    }
  });

  router.post("/", async (req, res) => {
    try {
      const b = req.body ?? {};
      const name = clean(b.name, 100);
      const email = normalizeEmail(b.email);
      const phone = clean(b.phone, 20);
      if (!name) throw new UsersError(400, "Enter their name", "name");
      if (!looksLikeEmail(email)) throw new UsersError(400, "Enter a valid email address", "email");
      const role = b.role == null || b.role === "" ? "member" : b.role;
      if (!(role in ROLES)) throw new UsersError(400, "Role must be admin or member", "role");
      const siteIds = await siteIdsOf(req, b.site_ids);

      const existing = await prisma.clientUsers.findUnique({ where: { email }, select: { client_id: true, is_active: true } });
      if (existing) {
        throw new UsersError(
          409,
          existing.client_id === req.clientId
            ? existing.is_active
              ? `${email} already has access.`
              : `${email} had access before. Turn it back on from the list.`
            : "That email can't be added. Contact your NFC account manager.",
          "email",
        );
      }

      const names = await siteNames(siteIds);
      const created = await prisma.$transaction(async (tx) => {
        const u = await tx.clientUsers.create({
          data: { client_id: req.clientId, name, email, phone, role, invited_by_client_user_id: req.clientUser.id },
          select: { id: true },
        });
        if (siteIds.length) await tx.clientUserSites.createMany({ data: siteIds.map((site_id) => ({ client_user_id: u.id, site_id })) });
        await logActivity(tx, {
          entityTypeId: CLIENT,
          entityId: req.clientId,
          clientUserId: req.clientUser.id,
          action: `Gave ${name} (${email}) client portal access${role === "admin" ? " as an admin" : ""}, for ${scopeText(names)} (in the client portal)`,
        });
        return tx.clientUsers.findUnique({ where: { id: u.id }, select: USER_SELECT });
      });
      const send = b.send_welcome !== false;
      const welcome_error = send ? await sendWelcome(req, created) : null;
      res.status(201).json({ ...(await view(req)), added: { name, email }, welcome_sent: send && !welcome_error, welcome_error });
    } catch (e) {
      fail(res, e, "add them");
    }
  });

  router.patch("/:userId", async (req, res) => {
    try {
      const u = await userFor(req);
      const b = req.body ?? {};
      const self = u.id === req.clientUser.id;
      const data = {};
      const changes = [];

      if ("name" in b) {
        const name = clean(b.name, 100);
        if (!name) throw new UsersError(400, "Enter their name", "name");
        if (name !== u.name) data.name = name;
      }
      if ("phone" in b) {
        const phone = clean(b.phone, 20);
        if (phone !== u.phone) data.phone = phone;
      }
      const touchesAccess = "role" in b || "site_ids" in b || "is_active" in b;
      if (touchesAccess && self) throw new UsersError(400, "You can't change your own access. Ask another admin, or your NFC account manager.");
      if ((touchesAccess || Object.keys(data).length) && !self && !canManage(req, u)) {
        throw new UsersError(403, "They can see sites you can't, so only NFC or an admin with all sites can change them.");
      }

      if ("role" in b && b.role !== roleOf(u)) {
        if (!(b.role in ROLES)) throw new UsersError(400, "Role must be admin or member", "role");
        if (b.role === "member" && u.is_active && roleOf(u) === "admin" && (await otherActiveAdmins(req, u.id)) === 0) {
          throw new UsersError(409, "They're your only admin. Make someone else an admin first.");
        }
        data.role = b.role;
        changes.push(b.role === "admin" ? "made them an admin" : "made them a member");
      }
      let newSites = null;
      if ("site_ids" in b) {
        const ids = await siteIdsOf(req, b.site_ids);
        if (ids.join(",") !== sitesOf(u).join(",")) {
          newSites = ids;
          changes.push(`set their sites to ${scopeText(await siteNames(ids))}`);
        }
      }
      if ("is_active" in b && Boolean(b.is_active) !== u.is_active) {
        if (!b.is_active && roleOf(u) === "admin" && (await otherActiveAdmins(req, u.id)) === 0) {
          throw new UsersError(409, "They're your only admin. Make someone else an admin first.");
        }
        data.is_active = Boolean(b.is_active);
      }
      if (!Object.keys(data).length && !newSites) return res.json(await view(req));

      await prisma.$transaction(async (tx) => {
        if (Object.keys(data).length) await tx.clientUsers.update({ where: { id: u.id }, data });
        if (newSites) {
          await tx.clientUserSites.deleteMany({ where: { client_user_id: u.id } });
          if (newSites.length) await tx.clientUserSites.createMany({ data: newSites.map((site_id) => ({ client_user_id: u.id, site_id })) });
        }
        if (data.is_active === false) {
          await tx.clientSessions.updateMany({ where: { client_user_id: u.id, revoked_at: null }, data: { revoked_at: new Date() } });
        }
        const who = data.name ?? u.name;
        const action =
          data.is_active === false
            ? `Turned off ${who}'s client portal access (in the client portal)`
            : data.is_active === true
              ? `Turned ${who}'s client portal access back on (in the client portal)`
              : changes.length
                ? `Updated ${who}'s client portal access: ${changes.join(", ")} (in the client portal)`
                : `Updated ${who}'s client portal login (in the client portal)`;
        await logActivity(tx, { entityTypeId: CLIENT, entityId: req.clientId, clientUserId: req.clientUser.id, action });
      });
      res.json(await view(req));
    } catch (e) {
      fail(res, e, "save that");
    }
  });

  router.post("/:userId/welcome", async (req, res) => {
    try {
      const u = await userFor(req);
      if (!u.is_active) throw new UsersError(400, "Turn their access back on first.");
      if (u.id !== req.clientUser.id && !canManage(req, u)) throw new UsersError(403, "Only NFC or an admin with all sites can email them.");
      const welcome_error = await sendWelcome(req, u);
      if (welcome_error) return res.status(502).json({ error: welcome_error });
      await logActivity(prisma, {
        entityTypeId: CLIENT,
        entityId: req.clientId,
        clientUserId: req.clientUser.id,
        action: `Resent ${u.name}'s client portal welcome email (in the client portal)`,
      });
      res.json({ ok: true });
    } catch (e) {
      fail(res, e, "send the email");
    }
  });

  return router;
}
