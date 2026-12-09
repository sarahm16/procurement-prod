// workorder-details/tabs/DetailsTab/useVendorOnboarding.js
//
// The vendor onboarding checklist for the work order on this page. Shared by
// the Vendor Onboarding card (which shows it) and the Assigned Vendor card
// (which only lets the work order be released once it's all done). The
// server checks the same five things again when it's released.
import { useMemo } from "react";
import {
  useLinkedWorkOrders,
  useWorkOrderDetails,
  useWorkOrderServices,
} from "../../WorkOrderDetailProvider";
import {
  useProgramWorkOrder,
  vendorRateProgress,
} from "../../../../components/ProgramWorkOrders/ProgramRates";

export default function useVendorOnboarding() {
  const details = useWorkOrderDetails();
  const services = useWorkOrderServices();
  const { workOrderId } = useLinkedWorkOrders();

  const vendor = details?.vendor ?? null;
  const compliance = vendor?.compliance ?? {};
  const msa = details?.msa ?? null;

  // A program work order is priced by the vendor's rate for each program
  // line on this work order; it stays in step with saves elsewhere on the page.
  const isProgram = Boolean(details?.program_id);
  const { data: program } = useProgramWorkOrder(
    isProgram ? workOrderId : null,
    details?.vendor_id,
  );
  const rates = vendorRateProgress(program);

  const items = useMemo(() => {
    const priced = isProgram
      ? rates.complete
      : !!services?.length && services.every((s) => s.vendor_price != null);
    return [
      { key: "assigned", label: "Vendor Assigned", complete: !!vendor },
      {
        key: "priced",
        label: isProgram ? "Vendor Rates Set" : "Vendor Price Set",
        complete: priced,
        detail:
          isProgram && program && !priced && rates.total > 0
            ? `${rates.set} of ${rates.total} lines`
            : null,
      },
      // Only an MSA signed by the vendor now on the work order counts.
      {
        key: "msa",
        label: "Work Order MSA Signed",
        complete:
          msa?.status === "completed" &&
          (msa.vendor_id == null || msa.vendor_id === vendor?.id),
      },
      { key: "coi", label: "COI Verified", complete: !!compliance.COI },
      { key: "w9", label: "W9 Verified", complete: !!compliance.W9 },
    ];
  }, [vendor, services, msa, compliance.COI, compliance.W9, isProgram, program, rates.complete, rates.set, rates.total]);

  const completed = items.filter((i) => i.complete).length;
  return {
    items,
    completed,
    total: items.length,
    ready: completed === items.length,
    missing: items.filter((i) => !i.complete).map((i) => i.label),
    // Still loading the program's rates: don't call it "not ready" yet.
    loading: isProgram && !program,
  };
}
