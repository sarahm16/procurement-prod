// src/pages/WorkOrder/CheckInTab.jsx — 1. check in when you arrive, 2. take
// before photos.
import { useState } from "react";
import { Alert, Box, Button, CircularProgress, Collapse, Stack, TextField, Typography } from "@mui/material";
import HowToRegOutlinedIcon from "@mui/icons-material/HowToRegOutlined";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import { errorMessage } from "@sarlacc/portal";
import api from "../../api";
import { Section } from "./DetailsTab";
import PhotoSection from "./PhotoSection";
import { when } from "./workOrderView";

export default function CheckInTab({ wo, onChange }) {
  const v = wo.visit;
  const [notes, setNotes] = useState("");
  const [showNotes, setShowNotes] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const checkIn = async () => {
    setBusy(true);
    setError("");
    try {
      const { data } = await api.post(`/work-orders/${wo.id}/check-in`, { notes });
      onChange(data);
    } catch (e) {
      setError(errorMessage(e, "Couldn't check in. Try again."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack spacing={2}>
      <Section title="1. Check in">
        {v.checked_in_at ? (
          <Box sx={{ display: "flex", gap: 1, alignItems: "flex-start" }}>
            <CheckCircleIcon sx={{ color: "success.main", mt: "2px" }} />
            <Box>
              <Typography>You checked in {when(v.checked_in_at)}.</Typography>
              {v.check_in_notes && (
                <Typography variant="body2" sx={{ color: "text.secondary", whiteSpace: "pre-wrap" }}>
                  {v.check_in_notes}
                </Typography>
              )}
            </Box>
          </Box>
        ) : v.locked ? (
          <Typography sx={{ color: "text.secondary" }}>This work order can't be checked in to.</Typography>
        ) : (
          <>
            <Typography variant="body2" sx={{ color: "text.secondary", mb: 1.5 }}>
              Check in when you get to the site. Our team sees it right away.
            </Typography>
            {error && (
              <Alert severity="error" sx={{ mb: 1.5 }}>
                {error}
              </Alert>
            )}
            <Collapse in={showNotes}>
              <TextField
                fullWidth
                multiline
                minRows={2}
                label="Note for our team (optional)"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                slotProps={{ htmlInput: { maxLength: 1000 } }}
                sx={{ mb: 1.5 }}
              />
            </Collapse>
            <Button
              fullWidth
              size="large"
              variant="contained"
              color="success"
              startIcon={busy ? <CircularProgress size={18} color="inherit" /> : <HowToRegOutlinedIcon />}
              disabled={busy}
              onClick={checkIn}
            >
              {busy ? "Checking in…" : "Check In"}
            </Button>
            {!showNotes && (
              <Button size="small" sx={{ mt: 1 }} onClick={() => setShowNotes(true)}>
                Add a note
              </Button>
            )}
          </>
        )}
      </Section>
      <PhotoSection
        wo={wo}
        kind="before"
        title={wo.visit.photos_required ? "2. Before photos" : "2. Before photos (optional)"}
        hint={
          wo.visit.photos_required
            ? "Before you start: the area and the equipment as you found them."
            : "Each unit's photos are taken on the unit. Add any others of the site as you found it here."
        }
        onChange={onChange}
      />
    </Stack>
  );
}
