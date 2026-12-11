// src/pages/WorkOrder/CheckOutTab.jsx — after photos, notes, and check out.
// The checklist shows what's still needed; Check Out stays off until it's
// all done. Checking out marks the work complete and lets our team know.
import { useState } from "react";
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import ExitToAppIcon from "@mui/icons-material/ExitToApp";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import RadioButtonUncheckedIcon from "@mui/icons-material/RadioButtonUnchecked";
import { errorMessage } from "@sarlacc/portal";
import api from "../../api";
import { Section } from "./DetailsTab";
import PhotoSection from "./PhotoSection";
import { when } from "./workOrderView";

/** Every step, done or not, from the server's list of what's missing. */
function steps(wo) {
  const missing = wo.visit.missing.map((m) => m.toLowerCase());
  const has = (word) => !missing.some((m) => m.includes(word));
  const list = [{ label: "Check in", done: has("check in") }];
  // Program work orders: the photos needed are on each unit, not these.
  if (wo.visit.photos_required) {
    list.push({ label: "Before photos", done: has("before") }, { label: "After photos", done: has("after") });
  }
  const units = wo.visit.missing.find((m) => m.startsWith("Finish every unit"));
  if (wo.program) list.push({ label: units ?? "Every unit done", done: !units });
  return list;
}

export default function CheckOutTab({ wo, onChange, goTo }) {
  const v = wo.visit;
  const [notes, setNotes] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const checkOut = async () => {
    setConfirm(false);
    setBusy(true);
    setError("");
    try {
      const { data } = await api.post(`/work-orders/${wo.id}/check-out`, { notes });
      onChange(data);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (e) {
      setError(errorMessage(e, "Couldn't check out. Try again."));
    } finally {
      setBusy(false);
    }
  };

  if (v.checked_out) {
    return (
      <Stack spacing={2}>
        <Alert severity="success" icon={<CheckCircleIcon />}>
          <strong>Checked out {when(v.checked_out_at)}.</strong> Thanks! Our team will review the work.
          {v.check_out_notes && (
            <Typography variant="body2" sx={{ mt: 0.5, whiteSpace: "pre-wrap" }}>
              {v.check_out_notes}
            </Typography>
          )}
        </Alert>
        <PhotoSection wo={wo} kind="after" title="After photos" onChange={onChange} />
      </Stack>
    );
  }

  const list = steps(wo);
  return (
    <Stack spacing={2}>
      {wo.reopened && (
        <Alert severity="error">We reopened this work order. Take care of what's needed, add photos, and check out again.</Alert>
      )}
      <PhotoSection
        wo={wo}
        kind="after"
        title={wo.visit.photos_required ? "After photos" : "After photos (optional)"}
        hint={
          wo.visit.photos_required
            ? "When you're done: the finished work from a few angles."
            : "Each unit's photos are taken on the unit. Add any others of the finished work here."
        }
        onChange={onChange}
      />

      <Section title="Check out">
        {v.locked ? (
          <Typography sx={{ color: "text.secondary" }}>This work order can't be checked out of.</Typography>
        ) : (
          <>
            <Box component="ul" sx={{ listStyle: "none", p: 0, m: 0, mb: 2 }}>
              {list.map((s) => (
                <Box component="li" key={s.label} sx={{ display: "flex", alignItems: "center", gap: 1, py: 0.4 }}>
                  {s.done ? (
                    <CheckCircleIcon sx={{ color: "success.main", fontSize: 20 }} />
                  ) : (
                    <RadioButtonUncheckedIcon sx={{ color: "text.disabled", fontSize: 20 }} />
                  )}
                  <Typography sx={{ color: s.done ? "text.primary" : "text.secondary" }}>{s.label}</Typography>
                  {!s.done && (s.label === "Check in" || s.label === "Before photos") && (
                    <Button size="small" onClick={() => goTo("checkin")}>
                      Go
                    </Button>
                  )}
                  {!s.done && s.label.startsWith("Finish every unit") && (
                    <Button size="small" onClick={() => goTo("equipment")}>
                      Go
                    </Button>
                  )}
                </Box>
              ))}
            </Box>
            <TextField
              fullWidth
              multiline
              minRows={3}
              label="What was done (optional)"
              placeholder="Anything our team should know: parts replaced, follow-up needed…"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              slotProps={{ htmlInput: { maxLength: 1000 } }}
              sx={{ mb: 2 }}
            />
            {error && (
              <Alert severity="error" sx={{ mb: 1.5 }}>
                {error}
              </Alert>
            )}
            <Button
              fullWidth
              size="large"
              variant="contained"
              startIcon={busy ? <CircularProgress size={18} color="inherit" /> : <ExitToAppIcon />}
              disabled={busy || !v.can_check_out}
              onClick={() => setConfirm(true)}
            >
              {busy ? "Checking out…" : "Check Out & Mark Complete"}
            </Button>
          </>
        )}
      </Section>

      <Dialog open={confirm} onClose={() => setConfirm(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Check out and mark it complete?</DialogTitle>
        <DialogContent>
          <Typography variant="body2">
            Our team gets your photos and notes to review. You can't add photos after checking out.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirm(false)}>Not yet</Button>
          <Button variant="contained" onClick={checkOut}>
            Check out
          </Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
