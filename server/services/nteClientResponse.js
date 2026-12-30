// services/nteClientResponse.js — the client's answer to an NTE increase we
// sent them. One set of rules whoever records it:
//   ops        "Record client's answer" (the client answered by phone/email)
//   the client Approve / Decline in the client portal
//
//   approved  the increase goes on the work order as a WorkOrderServices line
//             (client price = what we asked them for, vendor price = the
//             vendor's ask, if it was a vendor request). A vendor request is
//             approved for what they asked.
//   denied    a vendor's request comes back to us (pending) to approve
//             anyway or deny; our own request closes as denied.
import { logActivity } from "../utils/logActivity.js";
import { NteError, WORK_ORDER, addIncreaseLine, money, num, textOf, tradeFor } from "./nteRequests.js";

/**
 * @param by  { userId } for our team, or { clientUserId, name } for a client login
 * @returns   { decided } true when a vendor's request was approved (email them)
 */
export async function recordClientResponse(prisma, { wo, r, response, reason: rawReason, tradeId, by }) {
  if (r.status !== "with_client") throw new NteError(409, "This request isn't waiting on the client's answer anymore");
  if (!["approved", "denied"].includes(response)) throw new NteError(400, "response must be approved or denied", "response");
  const reason = response === "denied" ? textOf(rawReason, "reason", "the reason", { required: false, max: 1000 }) : null;
  const vendorRequest = r.source === "vendor";
  const viaPortal = Boolean(by.clientUserId);
  let decided = false;

  await prisma.$transaction(async (tx) => {
    const data = {
      client_response: response,
      client_responded_at: new Date(),
      client_deny_reason: reason,
      client_response_recorded_by: by.userId ?? null,
      client_responded_by_client_user_id: by.clientUserId ?? null,
    };
    if (response === "approved") {
      const vendorAmount = num(r.vendor_amount);
      const lineId = await addIncreaseLine(tx, r, { vendorAmount, clientAmount: num(r.client_amount), tradeId: await tradeFor(tx, wo.id, tradeId) });
      Object.assign(data, {
        status: "approved",
        approved_vendor_amount: vendorAmount,
        decided_at: new Date(),
        decided_by: by.userId ?? null,
        service_line_id: lineId,
      });
      decided = vendorRequest;
    } else if (vendorRequest) {
      data.status = "pending"; // back to us: approve anyway (we absorb it) or deny the vendor
    } else {
      Object.assign(data, { status: "denied", deny_reason: reason || "The client declined", decided_at: new Date(), decided_by: by.userId ?? null });
    }
    await tx.workOrderNteRequests.update({ where: { id: r.id }, data });

    const who = viaPortal ? "The client" : "Recorded that the client";
    const action =
      response === "approved"
        ? viaPortal
          ? `Approved the NTE increase in the client portal: client ${money(num(r.client_amount))} more${vendorRequest ? `, vendor ${money(num(r.vendor_amount))} more` : ""}`
          : `Recorded the client's approval of the NTE increase: client ${money(num(r.client_amount))} more${vendorRequest ? `, vendor ${money(num(r.vendor_amount))} more` : ""}`
        : `${viaPortal ? "Declined the NTE increase in the client portal" : `${who} declined the NTE increase`} of ${money(num(r.client_amount))}${reason ? `: ${reason}` : ""}${vendorRequest ? ". The vendor's request is back for a decision." : ""}`;
    await logActivity(tx, {
      entityTypeId: WORK_ORDER,
      entityId: wo.id,
      ...(viaPortal ? { clientUserId: by.clientUserId } : { userId: by.userId }),
      action,
    });
  });
  return { decided };
}
