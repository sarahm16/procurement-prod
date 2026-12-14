// src/pages/Documents/CoiUploadDialog.jsx — send us a new certificate of
// insurance. It waits for our team to check it before it's on file.
import { useRef, useState } from "react";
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
  useMediaQuery,
} from "@mui/material";
import UploadFileOutlinedIcon from "@mui/icons-material/UploadFileOutlined";
import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutline";
import { errorMessage } from "@sarlacc/portal";
import api from "../../api";

const ACCEPT = "application/pdf,image/jpeg,image/png,image/heic,image/heif,image/webp";
const today = () => new Date().toISOString().slice(0, 10);

export default function CoiUploadDialog({ open, onClose, onUploaded, maxMb = 15, replacing }) {
  const phone = useMediaQuery((t) => t.breakpoints.down("sm"));
  const input = useRef(null);
  const [file, setFile] = useState(null);
  const [expires, setExpires] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const reset = () => {
    setFile(null);
    setExpires("");
    setError("");
  };
  const close = () => {
    if (busy) return;
    reset();
    onClose();
  };

  const pick = (f) => {
    setError("");
    if (!f) return;
    if (f.size > maxMb * 1024 * 1024) {
      setError(`That file is over ${maxMb} MB. Try a smaller PDF or a photo.`);
      return;
    }
    setFile(f);
  };

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("expiration_date", expires);
      const { data } = await api.post("/documents/coi", fd);
      reset();
      onUploaded(data);
    } catch (e) {
      setError(errorMessage(e, "Couldn't upload the certificate. Check your connection and try again."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onClose={close} fullWidth maxWidth="sm" fullScreen={phone}>
      <DialogTitle sx={{ fontWeight: 700 }}>Upload a new insurance certificate</DialogTitle>
      <DialogContent>
        <Stack spacing={2.5} sx={{ pt: 0.5 }}>
          <Box sx={{ bgcolor: "action.hover", borderRadius: 2, p: 2 }}>
            <Typography sx={{ fontWeight: 600, mb: 0.75 }}>Before you upload, check that the certificate:</Typography>
            {["Lists NFC as additionally insured", "Shows the policy's expiration date", "Is current (not expired)"].map((t) => (
              <Stack key={t} direction="row" spacing={1} alignItems="center" sx={{ mt: 0.5 }}>
                <CheckCircleOutlineIcon sx={{ fontSize: 18, color: "success.main" }} />
                <Typography variant="body2">{t}</Typography>
              </Stack>
            ))}
          </Box>

          <Box>
            <input
              ref={input}
              type="file"
              accept={ACCEPT}
              hidden
              onChange={(e) => {
                pick(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            <Button
              fullWidth
              size="large"
              variant="outlined"
              startIcon={<UploadFileOutlinedIcon />}
              onClick={() => input.current?.click()}
              disabled={busy}
              sx={{ justifyContent: "flex-start", py: 1.5, textTransform: "none" }}
            >
              <Box component="span" sx={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {file ? file.name : "Choose the certificate (PDF or photo)"}
              </Box>
            </Button>
            <Typography variant="caption" sx={{ color: "text.secondary", display: "block", mt: 0.5 }}>
              {file ? `${file.size < 1024 * 1024 ? `${Math.max(1, Math.round(file.size / 1024))} KB` : `${(file.size / 1024 / 1024).toFixed(1)} MB`} · tap to choose a different file` : `PDF, JPG, PNG or HEIC, up to ${maxMb} MB.`}
            </Typography>
          </Box>

          <TextField
            fullWidth
            type="date"
            label="Expires on"
            value={expires}
            onChange={(e) => setExpires(e.target.value)}
            disabled={busy}
            helperText="The policy expiration date on the certificate."
            slotProps={{ inputLabel: { shrink: true }, htmlInput: { min: today() } }}
          />

          {replacing && <Alert severity="info">This replaces the certificate you uploaded that's still waiting for review.</Alert>}
          {error && <Alert severity="error">{error}</Alert>}
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            Our team checks it and emails you when it's accepted. Your current certificate stays on file until then.
          </Typography>
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={close} disabled={busy}>
          Cancel
        </Button>
        <Button
          variant="contained"
          onClick={submit}
          disabled={busy || !file || !expires}
          startIcon={busy ? <CircularProgress size={16} color="inherit" /> : null}
        >
          {busy ? "Uploading…" : "Send for review"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
