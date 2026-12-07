// components/ProgramWorkOrders/ProgramMsaTerms.jsx
//
// For the work order MSA's "review before sending" step on a program work
// order: the lines and the vendor's rates that will be in the MSA's pricing
// table, in place of the single vendor price. Tells the parent whether it can
// be sent.
//
//   {workorder.program_id ? (
//     <ProgramMsaTerms workOrderId={workorder.id} onReady={setCanSend} />
//   ) : (
//     /* your existing vendor price row */
//   )}
//   <Button disabled={workorder.program_id ? !canSend : !vendorPrice}>Send MSA</Button>
import { useEffect, useState } from "react";
import axios from "axios";
import { Alert, Box, Skeleton, Table, TableBody, TableCell, TableRow, Typography } from "@mui/material";
import { apiError, money } from "./pwoUtils";

export default function ProgramMsaTerms({ workOrderId, onReady }) {
  const [terms, setTerms] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    setTerms(null);
    axios
      .get(`/api/program-work-orders/${workOrderId}/msa-terms`)
      .then(({ data }) => {
        if (!live) return;
        setTerms(data);
        onReady?.(!data.no_vendor && data.missing.length === 0 && data.lines.length > 0 && data.has_template);
      })
      .catch((e) => {
        if (!live) return;
        setError(apiError(e, "Couldn't load the rates"));
        onReady?.(false);
      });
    return () => {
      live = false;
    };
  }, [workOrderId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (error) return <Alert severity="error">{error}</Alert>;
  if (!terms) return <Skeleton variant="rounded" height={90} />;

  const unit = terms.lines[0]?.unit ?? "unit";
  return (
    <Box>
      <Table size="small">
        <TableBody>
          <TableRow>
            <TableCell colSpan={2} sx={{ fontWeight: 700 }}>
              {terms.program}: vendor rates (per {unit})
            </TableCell>
          </TableRow>
          {terms.lines.map((l) => (
            <TableRow key={l.rate_item_id}>
              <TableCell sx={{ pl: 3 }}>{l.label}</TableCell>
              <TableCell align="right">
                {l.vendor_rate == null ? (
                  <Typography variant="body2" sx={{ color: "error.main", fontWeight: 700 }}>
                    Not set
                  </Typography>
                ) : (
                  `${money(l.vendor_rate)}/${l.unit}`
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {terms.no_vendor ? (
        <Typography variant="caption" sx={{ color: "error.main", display: "block", mt: 1, textAlign: "right" }}>
          Assign a vendor first.
        </Typography>
      ) : terms.missing.length > 0 ? (
        <Typography variant="caption" sx={{ color: "error.main", display: "block", mt: 1, textAlign: "right" }}>
          Enter {terms.vendor}'s rate for {terms.missing.join(", ")} on the Program tab before sending.
        </Typography>
      ) : !terms.has_template ? (
        <Typography variant="caption" sx={{ color: "error.main", display: "block", mt: 1, textAlign: "right" }}>
          This program has no MSA template set.
        </Typography>
      ) : (
        <Typography variant="caption" sx={{ color: "text.secondary", display: "block", mt: 1, textAlign: "right" }}>
          Quantities are left at 0: the count comes from the work.
        </Typography>
      )}
    </Box>
  );
}
