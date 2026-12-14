// tabs/Documentation/Tabs/Compliance/PendingCoiReview.jsx
//
// A COI the vendor uploaded in the portal, waiting for someone here to check
// it. Approve puts it on file (a new VendorCOIs row, verified by you); Reject
// emails the vendor the reason so they can upload a corrected one.
// Shows nothing when there's nothing to review.
//
//   <PendingCoiReview vendorId={vendorId} onApproved={reloadCoiCard} />
//
// Put it at the top of VendorComplianceSection, above the COI card.
import { useCallback, useEffect, useState } from "react";
import axios from "axios";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Paper,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import HourglassEmptyOutlinedIcon from "@mui/icons-material/HourglassEmptyOutlined";
import VisibilityOutlinedIcon from "@mui/icons-material/VisibilityOutlined";
import useAuthenticatedUser from "../../../../../../*/hooks/useAuthenticatedUser";

const fmtDay = (d) =>
  d ? new Date(`${String(d).slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "";
const apiError = (e, fallback) => e?.response?.data?.error ?? fallback;

export default function PendingCoiReview({ vendorId, onApproved }) {
  const { user } = useAuthenticatedUser();
  const [pending, setPending] = useState(null);
  const [mode, setMode] = useState(null); // "approve" | "reject"
  const [expires, setExpires] = useState("");
  const [insured, setInsured] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const base = `/api/vendors/${vendorId}/coi/submissions`;

  const load = useCallback(async () => {
    try {
      const { data } = await axios.get(base);
      setPending(data.pending);
    } catch {
      setPending(null);
    }
  }, [base]);
  useEffect(() => {
    if (vendorId) load();
  }, [vendorId, load]);

  const open = async () => {
    const tab = window.open("", "_blank");
    try {
      const { data } = await axios.get(`${base}/${pending.id}/file`, { responseType: "blob" });
      const url = URL.createObjectURL(data);
      if (tab) tab.location.href = url;
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch {
      tab?.close();
      setError("Couldn't open the file.");
    }
  };

  const start = (m) => {
    setMode(m);
    setExpires(pending.expiration_date ?? "");
    setInsured(false);
    setReason("");
    setError("");
  };

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      if (mode === "approve") {
        await axios.post(`${base}/${pending.id}/approve`, { expiration_date: expires, additionally_insured_verified: insured, user_id: user?.id });
        setDone(`Approved. The new COI is on file, good through ${fmtDay(expires)}.`);
        onApproved?.();
      } else {
        await axios.post(`${base}/${pending.id}/reject`, { reason: reason.trim(), user_id: user?.id });
        setDone("Rejected. We emailed the vendor the reason so they can upload a corrected one.");
      }
      setMode(null);
      setPending(null);
    } catch (e) {
      setError(apiError(e, "Couldn't save that. Try again."));
      if (e.response?.status === 409) load();
    } finally {
      setBusy(false);
    }
  };

  if (!pending) {
    return done ? (
      <Alert severity="success" onClose={() => setDone("")} sx={{ mb: 2 }}>
        {done}
      </Alert>
    ) : null;
  }

  return (
    <>
      <Paper variant="outlined" sx={{ p: 2, mb: 2, borderColor: "warning.main", bgcolor: "rgba(237,108,2,0.04)" }}>
        <Stack direction={{ xs: "column", md: "row" }} spacing={2} alignItems={{ md: "center" }}>
          <HourglassEmptyOutlinedIcon sx={{ color: "warning.main", display: { xs: "none", md: "block" } }} />
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography sx={{ fontWeight: 700 }}>New COI waiting for review</Typography>
            <Typography variant="body2" sx={{ color: "text.secondary" }}>
              {pending.uploaded_by?.name ?? "The vendor"} uploaded <strong>{pending.file_name}</strong> in the vendor portal on {fmtDay(pending.uploaded_at)}. They
              say it expires <strong>{fmtDay(pending.expiration_date)}</strong>.
            </Typography>
            {error && !mode && (
              <Typography variant="body2" sx={{ color: "error.main", mt: 0.5 }}>
                {error}
              </Typography>
            )}
          </Box>
          <Stack direction="row" spacing={1} sx={{ flexShrink: 0 }}>
            <Button size="small" startIcon={<VisibilityOutlinedIcon />} onClick={open}>
              Open
            </Button>
            <Button size="small" color="warning" onClick={() => start("reject")}>
              Reject
            </Button>
            <Button size="small" variant="contained" onClick={() => start("approve")}>
              Approve
            </Button>
          </Stack>
        </Stack>
      </Paper>

      <Dialog open={Boolean(mode)} onClose={() => !busy && setMode(null)} fullWidth maxWidth="xs">
        <DialogTitle>{mode === "approve" ? "Approve this COI?" : "Reject this COI?"}</DialogTitle>
        <DialogContent>
          {mode === "approve" ? (
            <Stack spacing={2} sx={{ pt: 1 }}>
              <TextField
                type="date"
                label="Expiration date on the certificate"
                value={expires}
                onChange={(e) => setExpires(e.target.value)}
                InputLabelProps={{ shrink: true }}
                helperText="Check it against the certificate; the vendor typed this in."
                fullWidth
              />
              <FormControlLabel
                control={<Checkbox checked={insured} onChange={(e) => setInsured(e.target.checked)} />}
                label="NFC is listed as additionally insured"
              />
              <Typography variant="body2" sx={{ color: "text.secondary" }}>
                It goes on file as the vendor's current COI, verified by you, and the vendor gets an email.
              </Typography>
            </Stack>
          ) : (
            <Stack spacing={1.5} sx={{ pt: 1 }}>
              <Typography variant="body2">The vendor gets an email with this reason and can upload a corrected one.</Typography>
              <TextField
                autoFocus
                multiline
                minRows={3}
                label="What's wrong"
                placeholder="NFC isn't listed as additionally insured…"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                inputProps={{ maxLength: 500 }}
                fullWidth
              />
            </Stack>
          )}
          {error && (
            <Alert severity="error" sx={{ mt: 2 }}>
              {error}
            </Alert>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setMode(null)} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant="contained"
            color={mode === "approve" ? "primary" : "warning"}
            disabled={busy || (mode === "approve" ? !expires || !insured : !reason.trim())}
            onClick={submit}
            startIcon={busy ? <CircularProgress size={16} color="inherit" /> : null}
          >
            {mode === "approve" ? "Approve and put on file" : "Reject and email vendor"}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
