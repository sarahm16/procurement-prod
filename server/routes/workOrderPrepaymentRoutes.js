// routes/workOrderPrepaymentRoutes.js
//
// Whether the client pays before the work: WorkOrders.prepayment_status.
//   none             invoiced after the work, as usual (the default)
//   deposit_pending  waiting on the client's deposit
//   prepaid          the client paid up front
//
//   GET   /api/workorders/:id/prepayment-status  → { status }
//   PATCH /api/workorders/:id/prepayment-status  { status, user_id } → { status }
//
// It can change in any phase: a deposit can land after the work order has
// gone to finance. The work orders list returns the column as it is.
//
// Register in routes/workorders.js, next to registerDuplicateRoutes:
//   import { registerPrepaymentRoutes } from "./workOrderPrepaymentRoutes.js";
//   registerPrepaymentRoutes(router, prisma);
import { logActivity } from "../utils/logActivity.js";

const WORK_ORDER = 4;
export const PREPAYMENT_STATUSES = {
  none: "None",
  deposit_pending: "Deposit pending",
  prepaid: "Prepaid",
};
const statusOf = (v) => (v in PREPAYMENT_STATUSES ? v : "none");

export function registerPrepaymentRoutes(router, prisma) {
  const find = (id) =>
    Number.isInteger(id) && id > 0
      ? prisma.workOrders.findUnique({ where: { id }, select: { id: true, prepayment_status: true } })
      : null;

  router.get("/:id/prepayment-status", async (req, res) => {
    try {
      const wo = await find(Number(req.params.id));
      if (!wo) return res.status(404).json({ error: "Work order not found" });
      res.json({ status: statusOf(wo.prepayment_status) });
    } catch (e) {
      console.error("Error loading prepayment status:", e);
      res.status(500).json({ error: "Internal Server Error" });
    }
  });

  router.patch("/:id/prepayment-status", async (req, res) => {
    try {
      const userId = Number(req.body?.user_id);
      if (!Number.isInteger(userId) || userId <= 0) return res.status(400).json({ error: "user_id is required" });
      const status = req.body?.status;
      if (!(status in PREPAYMENT_STATUSES)) {
        return res.status(400).json({ error: "status must be none, deposit_pending or prepaid" });
      }
      const wo = await find(Number(req.params.id));
      if (!wo) return res.status(404).json({ error: "Work order not found" });
      const before = statusOf(wo.prepayment_status);
      if (before === status) return res.json({ status });

      await prisma.$transaction(async (tx) => {
        await tx.workOrders.update({ where: { id: wo.id }, data: { prepayment_status: status } });
        await logActivity(tx, {
          entityTypeId: WORK_ORDER,
          entityId: wo.id,
          userId,
          action:
            status === "none"
              ? `Cleared the prepayment status (was ${PREPAYMENT_STATUSES[before]})`
              : `Set prepayment to ${PREPAYMENT_STATUSES[status]}`,
        });
      });
      res.json({ status });
    } catch (e) {
      console.error("Error updating prepayment status:", e);
      res.status(500).json({ error: "Internal Server Error" });
    }
  });
}
