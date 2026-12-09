// routes/workOrderReleaseRoutes.js
//
// Added to the work orders router, like the mobilization fee routes:
//
//   import { registerReleaseRoutes } from "./workOrderReleaseRoutes.js";
//   registerReleaseRoutes(router, prisma);
//
//   GET  /api/workorders/:id/release      { released_at, released_by, items, missing, ready }
//   POST /api/workorders/:id/release      body { user_id }
//        → { portal_released_at, emailed: [..], failed: [..], no_logins }
//   POST /api/workorders/:id/pull-back    body { user_id, reason }
import {
  ReleaseError,
  pullBackWorkOrder,
  releaseChecklist,
  releaseWorkOrder,
} from "../services/workOrderRelease.js";

const fail = (res, e, what) => {
  if (e instanceof ReleaseError) return res.status(e.status).json({ error: e.message, ...e.extra });
  console.error(`Error ${what}:`, e);
  return res.status(500).json({ error: "Internal Server Error" });
};

export function registerReleaseRoutes(router, prisma) {
  router.get("/:id/release", async (req, res) => {
    try {
      const id = Number(req.params.id);
      const wo = await prisma.workOrders.findUnique({
        where: { id },
        select: { portal_released_at: true, PortalReleasedBy: { select: { name: true } } },
      });
      if (!wo) return res.status(404).json({ error: "Work order not found" });
      const check = await releaseChecklist(prisma, id);
      res.json({ released_at: wo.portal_released_at, released_by: wo.PortalReleasedBy?.name ?? null, ...check });
    } catch (e) {
      fail(res, e, "loading the release checklist");
    }
  });

  router.post("/:id/release", async (req, res) => {
    try {
      res.json(await releaseWorkOrder(prisma, { id: Number(req.params.id), userId: req.body?.user_id }));
    } catch (e) {
      fail(res, e, "releasing work order");
    }
  });

  router.post("/:id/pull-back", async (req, res) => {
    try {
      const { user_id, reason } = req.body ?? {};
      res.json(await pullBackWorkOrder(prisma, { id: Number(req.params.id), userId: user_id, reason }));
    } catch (e) {
      fail(res, e, "pulling back work order");
    }
  });
}
