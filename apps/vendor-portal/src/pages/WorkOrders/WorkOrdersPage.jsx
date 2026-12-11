// src/pages/WorkOrders/WorkOrdersPage.jsx — the home page: every work order
// released to this vendor. A table on a computer, cards on a phone.
import { Alert, Box, Button, CircularProgress, Typography, useMediaQuery } from "@mui/material";
import { PageHeader, useAuth } from "@sarlacc/portal";
import WorkOrderCards from "./WorkOrderCards";
import WorkOrdersTable from "./WorkOrdersTable";
import { useWorkOrders } from "./workOrderHelpers";

export default function WorkOrdersPage() {
  const { user } = useAuth();
  const { rows, error, reload } = useWorkOrders();
  const desktop = useMediaQuery((t) => t.breakpoints.up("md"));

  return (
    <>
      <title>Work orders · Vendor Portal</title>
      <PageHeader title="Work orders" subtitle={`Work sent to ${user?.vendor?.company ?? "your company"}.`} />
      {error && !rows ? (
        <Alert severity="error" action={<Button onClick={reload}>Retry</Button>}>
          {error}
        </Alert>
      ) : !rows ? (
        <Box sx={{ py: 10, display: "flex", flexDirection: "column", alignItems: "center", gap: 1.5, color: "text.secondary" }}>
          <CircularProgress size={28} />
          <Typography variant="body2">Loading work orders…</Typography>
        </Box>
      ) : desktop ? (
        <WorkOrdersTable rows={rows} />
      ) : (
        <WorkOrderCards rows={rows} />
      )}
    </>
  );
}
