// client-detail/tabs/ClientPortalAccessTab.jsx — who at the client can use the client portal.
import { useParams } from "react-router-dom";
import { Box } from "@mui/material";

import ClientPortalAccess from "../components/ClientPortalAccess";
import { useClientDetails } from "../ClientDetailProvider";

export default function ClientPortalAccessTab() {
  const { id } = useParams();
  const details = useClientDetails();

  return (
    <Box sx={{ px: { xs: 2, sm: 3 }, py: 2.5, maxWidth: 900 }}>
      <ClientPortalAccess clientId={Number(id)} company={details.client} />
    </Box>
  );
}
