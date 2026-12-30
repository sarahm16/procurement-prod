// routes/clientPortal/sites.js — a client's sites. Mounted at /api/client-portal/sites
//
//   GET /     → { sites: [...] }  every site this login can see, with work order counts
//   GET /:id  → one site: address, contacts, the services we provide there,
//               and its work orders (same shape as the work orders list)
//
// A login limited to some sites (ClientUserSites) only ever sees those.
import { Router } from "express";
import requireClient, { clientSiteWhere } from "../../middleware/requireClient.js";
import { CLIENT_LIST_SELECT, clientWorkOrderWhere, serializeClientListItem } from "../../services/clientPortal/clientWorkOrderView.js";
import { clientStatusOf } from "../../services/clientPortal/clientStatus.js";

const text = (v) => (typeof v === "string" ? v.trim() || null : v ?? null);
const SITE_SELECT = {
  id: true,
  store: true,
  mailing_address: true,
  mailing_address2: true,
  mailing_city: true,
  mailing_state: true,
  mailing_zipcode: true,
};
const PRIMARY_CONTACT_ROLE = 1;
const DONE_LABELS = new Set(["Completed", "Cancelled"]);

const siteView = (s) => ({
  id: s.id,
  name: text(s.store) || `Site ${s.id}`,
  address: text(s.mailing_address),
  address2: text(s.mailing_address2),
  city: text(s.mailing_city),
  state: text(s.mailing_state),
  zipcode: text(s.mailing_zipcode),
});

/** Open = not done yet from the client's point of view (finance counts as done). */
const isOpen = (wo) => !DONE_LABELS.has(wo.status?.label);

/** "today" as a UTC date, for date-only columns. */
const today = () => {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  return d;
};

/**
 * The services we provide at a site right now (or soon): one per service line
 * on an active contract the site is on. Same rules as ops' vw_ServiceLineStatus:
 * a contract or site row that hasn't started is "upcoming", an end_date in the
 * past means it's over. Ended ones are left out.
 */
export function siteServices(contractSites, now = today()) {
  const out = new Map();
  for (const cs of contractSites) {
    const c = cs.Contract;
    if (!c) continue;
    const ended = (c.end_date && new Date(c.end_date) < now) || (cs.end_date && new Date(cs.end_date) < now);
    if (ended) continue;
    const starts = [c.start_date, cs.start_date].filter(Boolean).map((d) => new Date(d));
    const start = starts.length ? new Date(Math.max(...starts.map((d) => d.getTime()))) : null;
    const status = start && start > now ? "upcoming" : "active";
    const name = c.ServiceLine?.name ?? "Service";
    const prev = out.get(name);
    // One row per service line; an active one wins over an upcoming one.
    if (!prev || (prev.status === "upcoming" && status === "active")) out.set(name, { name, status, since: start });
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export default function clientPortalSitesRouter(prisma) {
  const router = Router();
  router.use(requireClient(prisma));

  const fail = (res, e, what) => {
    if (e.status) return res.status(e.status).json({ error: e.message });
    console.error(`Client portal: couldn't ${what}:`, e);
    return res.status(500).json({ error: `Couldn't ${what}. Try again in a minute.` });
  };

  router.get("/", async (req, res) => {
    try {
      const sites = await prisma.sites.findMany({ where: clientSiteWhere(req), select: SITE_SELECT });
      const [contacts, wos] = await Promise.all([
        prisma.siteContacts.findMany({
          where: { site_id: { in: sites.map((s) => s.id) } },
          select: { site_id: true, name: true, email: true, phone: true, contact_role_id: true, id: true },
          orderBy: { id: "asc" },
        }),
        prisma.workOrders.findMany({
          where: clientWorkOrderWhere(req),
          select: { site_id: true, phase: true, created_at: true, Status: { select: { name: true } }, NteRequests: CLIENT_LIST_SELECT.NteRequests },
        }),
      ]);
      const stats = new Map();
      for (const w of wos) {
        const s = stats.get(w.site_id) ?? { open: 0, total: 0, last: null, approvals: 0 };
        s.total += 1;
        if (isOpen({ status: clientStatusOf(w) })) s.open += 1;
        s.approvals += (w.NteRequests ?? []).length;
        if (!s.last || new Date(w.created_at) > new Date(s.last)) s.last = w.created_at;
        stats.set(w.site_id, s);
      }
      const contactFor = (siteId) => {
        const list = contacts.filter((c) => c.site_id === siteId);
        const c = list.find((x) => x.contact_role_id === PRIMARY_CONTACT_ROLE) ?? list[0];
        return c ? { name: text(c.name), email: text(c.email), phone: text(c.phone) } : null;
      };
      res.json({
        sites: sites
          .map((s) => {
            const st = stats.get(s.id) ?? { open: 0, total: 0, last: null, approvals: 0 };
            return {
              ...siteView(s),
              contact: contactFor(s.id),
              open_work_orders: st.open,
              total_work_orders: st.total,
              approvals_waiting: st.approvals,
              last_work_order_at: st.last,
            };
          })
          .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" })),
      });
    } catch (e) {
      fail(res, e, "load your sites");
    }
  });

  router.get("/:id", async (req, res) => {
    try {
      const id = Number(req.params.id);
      // (Checked by hand, not { ...clientSiteWhere(req), id }, which would
      // replace the login's own site limits.)
      const allowed = Number.isInteger(id) && (!req.siteIds || req.siteIds.includes(id));
      const site = allowed ? await prisma.sites.findFirst({ where: { client_id: req.clientId, id }, select: SITE_SELECT }) : null;
      if (!site) return res.status(404).json({ error: "Site not found." });

      const [contacts, contractSites, wos] = await Promise.all([
        prisma.siteContacts.findMany({
          where: { site_id: site.id },
          select: { id: true, name: true, email: true, phone: true, contact_role_id: true, ContactRole: { select: { name: true } } },
          orderBy: { id: "asc" },
        }),
        prisma.contractSites.findMany({
          where: { site_id: site.id },
          select: {
            start_date: true,
            end_date: true,
            Contract: { select: { start_date: true, end_date: true, ServiceLine: { select: { name: true } } } },
          },
        }),
        prisma.workOrders.findMany({
          where: { ...clientWorkOrderWhere(req), site_id: site.id },
          select: CLIENT_LIST_SELECT,
          orderBy: [{ created_at: "desc" }, { id: "desc" }],
          take: 500,
        }),
      ]);
      const workOrders = wos.map(serializeClientListItem);
      res.json({
        ...siteView(site),
        contacts: contacts
          .map((c) => ({
            id: c.id,
            name: text(c.name),
            role: c.ContactRole?.name ?? null,
            email: text(c.email),
            phone: text(c.phone),
            primary: c.contact_role_id === PRIMARY_CONTACT_ROLE,
          }))
          .sort((a, b) => Number(b.primary) - Number(a.primary)),
        services: siteServices(contractSites),
        open_work_orders: workOrders.filter(isOpen).length,
        work_orders: workOrders,
      });
    } catch (e) {
      fail(res, e, "load this site");
    }
  });

  return router;
}
