// src/pages/WorkOrder/NteRequestsSection.jsx — on a work order's Details tab,
// under the price: ask NFC for more money on this job and see the answers.
//
// The vendor enters only the EXTRA they need ($50 more), never a new total,
// so it works on equipment jobs before every unit is logged.
//
//   <NteRequestsSection wo={wo} />
import { useEffect, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  InputAdornment,
  Skeleton,
  Stack,
  TextField,
  Typography,
  useMediaQuery,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import AttachFileIcon from "@mui/icons-material/AttachFile";
import CloseIcon from "@mui/icons-material/Close";
import { errorMessage } from "@sarlacc/portal";
import api from "../../api";
import { Section } from "./DetailsTab";
import { money, when } from "./workOrderView";

const MAX_FILES = 5;
const STATUS = {
  waiting: { label: "Waiting for review", color: "warning" },
  approved: { label: "Approved", color: "success" },
  denied: { label: "Denied", color: "error" },
};

function RequestRow({ r }) {
  const s = STATUS[r.status] ?? STATUS.waiting;
  const changed = r.status === "approved" && r.approved_amount != null && r.approved_amount !== r.amount;
  return (
    <Box sx={{ py: 1.5, "&:not(:last-of-type)": { borderBottom: 1, borderColor: "divider" } }}>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
        <Typography sx={{ fontWeight: 700 }}>{money(r.amount)} more</Typography>
        <Chip size="small" label={s.label} color={s.color} variant={r.status === "waiting" ? "outlined" : "filled"} />
        <Typography variant="caption" sx={{ color: "text.secondary", ml: "auto" }}>
          {when(r.created_at)}
        </Typography>
      </Box>
      <Typography variant="body2" sx={{ mt: 0.5, whiteSpace: "pre-wrap" }}>
        {r.reason}
      </Typography>
      {r.attachments > 0 && (
        <Typography variant="caption" sx={{ color: "text.secondary" }}>
          {r.attachments} attachment{r.attachments === 1 ? "" : "s"}
        </Typography>
      )}
      {r.status === "approved" && (
        <Alert severity="success" sx={{ mt: 1, py: 0 }}>
          {changed
            ? `Approved for ${money(r.approved_amount)} more (you asked for ${money(r.amount)}). It's been added to your price.`
            : `Approved. ${money(r.approved_amount ?? r.amount)} has been added to your price.`}
        </Alert>
      )}
      {r.status === "denied" && (
        <Alert severity="error" sx={{ mt: 1, py: 0 }}>
          <strong>Not approved.</strong> {r.deny_reason}
        </Alert>
      )}
    </Box>
  );
}

function RequestDialog({ open, onClose, woId, onSent }) {
  const phone = useMediaQuery((t) => t.breakpoints.down("sm"));
  const fileRef = useRef(null);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [files, setFiles] = useState([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    if (!open) return;
    setAmount("");
    setReason("");
    setFiles([]);
    setError("");
    setTouched(false);
  }, [open]);

  const value = Number(String(amount).replace(/[$,\s]/g, ""));
  const amountOk = amount !== "" && Number.isFinite(value) && value > 0;
  const reasonOk = reason.trim().length > 0;

  const addFiles = (list) => {
    const next = [...files, ...Array.from(list ?? [])].slice(0, MAX_FILES);
    setFiles(next);
    if (fileRef.current) fileRef.current.value = "";
  };

  const send = async () => {
    setTouched(true);
    if (!amountOk || !reasonOk) return;
    setSaving(true);
    setError("");
    try {
      const body = new FormData();
      body.append("amount", String(value));
      body.append("reason", reason.trim());
      files.forEach((f) => body.append("files", f));
      const { data } = await api.post(`/work-orders/${woId}/nte-requests`, body);
      onSent(data);
    } catch (e) {
      setError(errorMessage(e, "Couldn't send your request. Try again."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} fullWidth maxWidth="xs" fullScreen={phone}>
      <DialogTitle sx={{ pr: 6 }}>
        Ask for more on this job
        <IconButton onClick={onClose} disabled={saving} sx={{ position: "absolute", right: 8, top: 8 }} aria-label="Close">
          <CloseIcon />
        </IconButton>
      </DialogTitle>
      <DialogContent>
        <Stack spacing={2.5} sx={{ pt: 1 }}>
          {error && <Alert severity="error">{error}</Alert>}
          <TextField
            label="How much more do you need?"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            inputMode="decimal"
            autoFocus={!phone}
            error={touched && !amountOk}
            helperText={
              touched && !amountOk
                ? "Enter the extra amount."
                : "Just the extra, not a new total. If the job pays $300 and you need $350, enter 50."
            }
            slotProps={{
              input: { startAdornment: <InputAdornment position="start">$</InputAdornment> },
              htmlInput: { inputMode: "decimal" },
            }}
          />
          <TextField
            label="What's it for?"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            multiline
            minRows={3}
            error={touched && !reasonOk}
            helperText={touched && !reasonOk ? "Tell us what the extra covers." : "Parts, extra labor, what you found on site."}
            slotProps={{ htmlInput: { maxLength: 2000 } }}
          />
          <Box>
            <input
              ref={fileRef}
              type="file"
              hidden
              multiple
              accept="image/*,application/pdf"
              onChange={(e) => addFiles(e.target.files)}
            />
            <Button
              size="small"
              startIcon={<AttachFileIcon />}
              onClick={() => fileRef.current?.click()}
              disabled={files.length >= MAX_FILES}
            >
              Add photos or a quote
            </Button>
            {files.length > 0 && (
              <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: "wrap", mt: 1 }}>
                {files.map((f, i) => (
                  <Chip key={`${f.name}-${i}`} size="small" label={f.name} onDelete={() => setFiles(files.filter((_, j) => j !== i))} />
                ))}
              </Stack>
            )}
          </Box>
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button variant="contained" onClick={send} disabled={saving} startIcon={saving ? <CircularProgress size={16} color="inherit" /> : null}>
          {saving ? "Sending…" : amountOk ? `Ask for ${money(value)} more` : "Send request"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export default function NteRequestsSection({ wo }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState(false);

  useEffect(() => {
    let live = true;
    api
      .get(`/work-orders/${wo.id}/nte-requests`)
      .then(({ data: d }) => live && setData(d))
      .catch((e) => live && setError(errorMessage(e, "Couldn't load your requests.")));
    return () => {
      live = false;
    };
  }, [wo.id]);

  if (error) return <Alert severity="error">{error}</Alert>;
  if (!data) return <Skeleton variant="rounded" height={88} />;

  const { requests, can_request, locked_reason } = data;
  const closed = !can_request && !requests.some((r) => r.status === "waiting");
  // A closed job with nothing ever asked: nothing to show.
  if (closed && requests.length === 0) return null;

  return (
    <Section
      title="Need more for this job?"
      action={
        can_request && (
          <Button size="small" variant="outlined" startIcon={<AddIcon />} onClick={() => setOpen(true)}>
            Ask for more
          </Button>
        )
      }
    >
      {sent && (
        <Alert severity="success" onClose={() => setSent(false)} sx={{ mb: 1 }}>
          Sent. We'll email you when it's reviewed.
        </Alert>
      )}
      {requests.length === 0 ? (
        <Typography variant="body2" sx={{ color: "text.secondary" }}>
          If the job needs more than the price above, tell us how much extra and why. Don't do the extra work until it's approved.
        </Typography>
      ) : (
        <>
          {!can_request && locked_reason && !sent && (
            <Typography variant="body2" sx={{ color: "text.secondary", mb: 0.5 }}>
              {locked_reason}
            </Typography>
          )}
          {requests.map((r) => (
            <RequestRow key={r.id} r={r} />
          ))}
        </>
      )}
      <RequestDialog
        open={open}
        onClose={() => setOpen(false)}
        woId={wo.id}
        onSent={(d) => {
          setData(d);
          setOpen(false);
          setSent(true);
        }}
      />
    </Section>
  );
}
