// src/pages/WorkOrder/PhotoSection.jsx — before or after photos: thumbnails,
// add (camera or library on a phone), and delete for your own photos until
// you check out.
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
  IconButton,
  Paper,
  Typography,
} from "@mui/material";
import AddAPhotoOutlinedIcon from "@mui/icons-material/AddAPhotoOutlined";
import CloseIcon from "@mui/icons-material/Close";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import { errorMessage } from "@sarlacc/portal";
import api from "../../api";
import { resizePhoto } from "./resizePhoto";

const MAX_AT_ONCE = 20;

export default function PhotoSection({ wo, kind, title, hint, onChange }) {
  const input = useRef(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [deleting, setDeleting] = useState(null);
  const [viewing, setViewing] = useState(null);
  const photos = wo.photos?.[kind] ?? [];
  const canUpload = wo.visit?.can_upload;

  const upload = async (list) => {
    const files = [...list].slice(0, MAX_AT_ONCE);
    if (!files.length) return;
    setError("");
    try {
      setBusy(`Preparing ${files.length === 1 ? "photo" : `${files.length} photos`}…`);
      const ready = await Promise.all(files.map(resizePhoto));
      setBusy(`Uploading ${files.length === 1 ? "photo" : `${files.length} photos`}…`);
      const fd = new FormData();
      fd.append("kind", kind);
      ready.forEach((f) => fd.append("files", f));
      const { data } = await api.post(`/work-orders/${wo.id}/photos`, fd);
      onChange(data);
      if (list.length > MAX_AT_ONCE) setError(`Only the first ${MAX_AT_ONCE} went up. Add the rest separately.`);
    } catch (e) {
      setError(errorMessage(e, "Couldn't upload. Check your signal and try again."));
    } finally {
      setBusy("");
    }
  };

  const remove = async () => {
    const p = deleting;
    setDeleting(null);
    setError("");
    try {
      const { data } = await api.delete(`/work-orders/${wo.id}/photos/${p.id}`);
      onChange(data);
    } catch (e) {
      setError(errorMessage(e, "Couldn't delete the photo."));
    }
  };

  return (
    <Paper variant="outlined" sx={{ p: { xs: 2, md: 2.5 } }}>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 0.5 }}>
        {photos.length > 0 ? (
          <CheckCircleIcon sx={{ color: "success.main", fontSize: 22 }} />
        ) : !wo.visit?.photos_required ? null : (
          <Box sx={{ width: 20, height: 20, borderRadius: "50%", border: 2, borderColor: "divider" }} />
        )}
        <Typography sx={{ fontWeight: 700, flex: 1 }}>{title}</Typography>
        <Typography variant="body2" sx={{ color: "text.secondary" }}>
          {photos.length} {photos.length === 1 ? "photo" : "photos"}
        </Typography>
      </Box>
      {hint && (
        <Typography variant="body2" sx={{ color: "text.secondary", mb: 1.5 }}>
          {hint}
        </Typography>
      )}
      {error && (
        <Alert severity="error" sx={{ mb: 1.5 }} onClose={() => setError("")}>
          {error}
        </Alert>
      )}
      {photos.length > 0 && (
        <Box sx={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(96px, 1fr))", gap: 1, mb: 1.5 }}>
          {photos.map((p) => (
            <Box key={p.id} sx={{ position: "relative", aspectRatio: "1", borderRadius: 1.5, overflow: "hidden", bgcolor: "action.hover" }}>
              <Box
                component="img"
                src={p.url}
                alt={p.file_name}
                loading="lazy"
                onClick={() => setViewing(p)}
                sx={{ width: 1, height: 1, objectFit: "cover", display: "block", cursor: "zoom-in" }}
              />
              {p.mine && canUpload && (
                <IconButton
                  size="small"
                  aria-label={`Delete ${p.file_name}`}
                  onClick={() => setDeleting(p)}
                  sx={{ position: "absolute", top: 4, right: 4, p: 0.4, bgcolor: "rgba(0,0,0,0.6)", color: "#fff", "&:hover": { bgcolor: "rgba(0,0,0,0.8)" } }}
                >
                  <CloseIcon sx={{ fontSize: 16 }} />
                </IconButton>
              )}
            </Box>
          ))}
        </Box>
      )}
      {canUpload ? (
        <>
          <input
            ref={input}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={(e) => {
              const files = e.target.files;
              upload(files);
              e.target.value = "";
            }}
          />
          <Button
            fullWidth
            size="large"
            variant={photos.length ? "outlined" : "contained"}
            startIcon={busy ? <CircularProgress size={18} color="inherit" /> : <AddAPhotoOutlinedIcon />}
            disabled={Boolean(busy)}
            onClick={() => input.current?.click()}
          >
            {busy || (photos.length ? `Add more ${kind} photos` : `Add ${kind} photos`)}
          </Button>
        </>
      ) : (
        photos.length === 0 && (
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            {wo.visit?.checked_in_at ? "No photos." : "Check in first, then add photos here."}
          </Typography>
        )
      )}

      <Dialog open={Boolean(deleting)} onClose={() => setDeleting(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Delete this photo?</DialogTitle>
        <DialogContent>
          <Typography variant="body2">{deleting?.file_name}</Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleting(null)}>Cancel</Button>
          <Button color="error" variant="contained" onClick={remove}>
            Delete
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={Boolean(viewing)} onClose={() => setViewing(null)} maxWidth="lg">
        {viewing && (
          <Box sx={{ position: "relative", bgcolor: "black" }}>
            <Box component="img" src={viewing.url} alt={viewing.file_name} sx={{ display: "block", maxWidth: "100%", maxHeight: "85vh", mx: "auto" }} />
            <IconButton aria-label="Close" onClick={() => setViewing(null)} sx={{ position: "absolute", top: 8, right: 8, color: "#fff", bgcolor: "rgba(0,0,0,0.5)" }}>
              <CloseIcon />
            </IconButton>
            <Typography variant="caption" sx={{ display: "block", color: "grey.300", px: 1.5, py: 1 }}>
              {viewing.uploaded_by} · {new Date(viewing.created_at).toLocaleString()}
            </Typography>
          </Box>
        )}
      </Dialog>
    </Paper>
  );
}
