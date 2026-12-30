// routes/clientPortal/workOrderNte.js — the client's side of NTE increases.
// Mounted at /api/client-portal/work-orders/:id/nte-requests
//
//   GET  /                → { requests: [...] }   every increase we've sent them
//   POST /:rid/approve    → { requests }           agree to pay that much more
//   POST /:rid/decline    { reason? } → { requests }
//
// The client only ever sees what we asked THEM for (client_amount and
// client_reason, and the files we attached for them), never the vendor's ask
// or our margin. Answering does exactly what "Record client's answer" does in
// ops (services/nteClientResponse.js), then emails our team; an approved
// vendor request also emails the vendor.
import { Router } from "express";
import requireClient from "../../middleware/requireClient.js";
import { NteError, num } from "../../services/nteRequests.js";
import { recordClientResponse } from "../../services/nteClientResponse.js";
import { notifyNteClientAnswered, notifyNteDecided } from "../../services/nteNotifications.js";
import { clientWorkOrderWhere } from "../../services/clientPortal/clientWorkOrderView.js";

/** An increase as the client sees it. */
export function clientNteView(r, answeredBy = null) {
  const status = r.status === "with_client" ? "waiting" : r.client_response === "approved" ? "approved" : r.client_response === "denied" ? "declined" : "waiting";
  return {
    id: r.id,
    amount: num(r.client_amount),
    reason: r.client_reason ?? null,
    status, // waiting | approved | declined
    sent_at: r.sent_to_client_at,
    responded_at: r.client_responded_at ?? null,
    // Who answered: a name when someone answered in the portal, otherwise null
    // (they told our team, who recorded it).
    answered_by: answeredBy,
    decline_reason: status === "declined" ? r.client_deny_reason ?? null : null,
    attachments: (r.Attachments ?? [])
      .filter((a) => a.audience === "client")
      .map((a) => ({ id: a.id, url: a.blob_url, file_name: a.file_name, content_type: a.content_type })),
  };
}

export default function clientPortalWorkOrderNteRouter(prisma) {
  const router = Router({ mergeParams: true });
  router.use(requireClient(prisma));

  const fail = (res, e, what) => {
    if (e instanceof NteError) return res.status(e.status).json({ error: e.message, ...(e.field && { field: e.field }) });
    console.error(`Client portal NTE: couldn't ${what}:`, e);
    return res.status(500).json({ error: `Couldn't ${what}. Try again in a minute.` });
  };

  const findWorkOrder = async (req) => {
    const id = Number(req.params.id);
    const wo = Number.isInteger(id) && id > 0
      ? await prisma.workOrders.findFirst({ where: { ...clientWorkOrderWhere(req), id }, select: { id: true, phase: true, work_order_number: true } })
      : null;
    if (!wo) throw new NteError(404, "Work order not found.");
    return wo;
  };

  const list = async (wo) => {
    const rows = await prisma.workOrderNteRequests.findMany({
      where: { work_order_id: wo.id, sent_to_client_at: { not: null } },
      include: { Attachments: { orderBy: { id: "asc" } } },
      orderBy: [{ sent_to_client_at: "desc" }, { id: "desc" }],
    });
    const ids = [...new Set(rows.map((r) => r.client_responded_by_client_user_id).filter(Boolean))];
    const users = ids.length ? await prisma.clientUsers.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
    return rows.map((r) => clientNteView(r, users.find((u) => u.id === r.client_responded_by_client_user_id)?.name ?? null));
  };

  router.get("/", async (req, res) => {
    try {
      res.json({ requests: await list(await findWorkOrder(req)) });
    } catch (e) {
      fail(res, e, "load the increase requests");
    }
  });

  const answer = (response) => async (req, res) => {
    try {
      const wo = await findWorkOrder(req);
      if (wo.phase === "finance") throw new NteError(409, "This job is closed out with our accounting team. Send us a note instead.");
      const rid = Number(req.params.rid);
      const r = Number.isInteger(rid)
        ? await prisma.workOrderNteRequests.findFirst({ where: { id: rid, work_order_id: wo.id, sent_to_client_at: { not: null } } })
        : null;
      if (!r) throw new NteError(404, "Request not found.");
      if (r.status !== "with_client") throw new NteError(409, "This request has already been answered.");
      const { decided } = await recordClientResponse(prisma, {
        wo,
        r,
        response,
        reason: req.body?.reason,
        by: { clientUserId: req.clientUser.id, name: req.clientUser.name },
      });
      notifyNteClientAnswered(prisma, r.id).catch((e) => console.error("NTE answer email failed:", e));
      if (decided) notifyNteDecided(prisma, r.id).catch((e) => console.error("NTE decision email failed:", e));
      res.json({ requests: await list(wo) });
    } catch (e) {
      fail(res, e, response === "approved" ? "approve it" : "decline it");
    }
  };
  router.post("/:rid/approve", answer("approved"));
  router.post("/:rid/decline", answer("denied"));

  return router;
}
