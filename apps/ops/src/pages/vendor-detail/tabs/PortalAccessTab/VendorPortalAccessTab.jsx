// vendor-detail/tabs/PortalAccessTab/VendorPortalAccessTab.jsx — who at the vendor can use the vendor portal.
import { useParams } from "react-router-dom";
import { Box } from "@mui/material";

import VendorPortalAccess from "../../components/VendorPortalAccess";
import { useVendorDetails } from "../../VendorDetailProvider";

export default function VendorPortalAccessTab() {
  const { id } = useParams();
  const details = useVendorDetails();

  return (
    <Box sx={{ px: { xs: 2, sm: 3 }, py: 2.5, maxWidth: 820 }}>
      <VendorPortalAccess vendorId={Number(id)} company={details.company} />
    </Box>
  );
}
