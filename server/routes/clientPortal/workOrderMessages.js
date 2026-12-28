// routes/clientPortal/workOrderMessages.js
// Mounted at /api/client-portal/work-orders/:id/messages
//
//   GET  /   → [message]   the client's conversation with NFC on the work order
//   POST /   { content } → message
//
// This is the work order's "client" channel: the same messages ops sees under
// Messages → Client. The vendor's conversation is never included. Anyone at
// the client who can see the work order can read and post; our team is
// emailed when they do (services/messageNotifications.js), and every client
// login for the site is emailed when we reply.
import { Router } from "express";
import requireClient from "../../middleware/requireClient.js";
import {
  MESSAGE_INCLUDE,
  checkContent,
  createMessage,
  messageWhere,
  serializeMessage,
} from "../../services/workOrderMessages.js";
import { notifyAboutMessage } from "../../services/messageNotifications.js";
import { clientWorkOrderWhere } from "../../services/clientPortal/clientWorkOrderView.js";

export default function clientPortalWorkOrderMessagesRouter(prisma) {
  const router = Router({ mergeParams: true });
  router.use(requireClient(prisma));

  /** The work order, if this login may see it. */
  const findWorkOrder = (req) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return null;
    return prisma.workOrders.findFirst({ where: { ...clientWorkOrderWhere(req), id }, select: { id: true } });
  };
  const viewer = (req) => ({ kind: "client", userId: req.clientUser.id });

  router.get("/", async (req, res) => {
    try {
      const wo = await findWorkOrder(req);
      if (!wo) return res.status(404).json({ error: "Work order not found." });
      const rows = await prisma.workOrderCommunications.findMany({
        where: messageWhere(wo.id, "client"),
        include: MESSAGE_INCLUDE,
        orderBy: { created_at: "asc" },
      });
      return res.json(rows.map((m) => serializeMessage(m, viewer(req))));
    } catch (e) {
      console.error("Client portal messages failed:", e);
      return res.status(500).json({ error: "Couldn't load messages." });
    }
  });

  router.post("/", async (req, res) => {
    const { content, error } = checkContent(req.body?.content);
    if (error) return res.status(400).json({ error });
    try {
      const wo = await findWorkOrder(req);
      if (!wo) return res.status(404).json({ error: "Work order not found." });
      const m = await createMessage(prisma, {
        workOrderId: wo.id,
        channel: "client",
        content,
        author: { clientUserId: req.clientUser.id },
      });
      notifyAboutMessage(prisma, m).catch((e) => console.error("Message email failed:", e));
      return res.status(201).json(serializeMessage(m, viewer(req)));
    } catch (e) {
      console.error("Client portal send message failed:", e);
      return res.status(500).json({ error: "Couldn't send your message." });
    }
  });

  return router;
}
