// components/ProgramWorkOrders/UnitPhotosDialog.jsx
//
// One unit's photos, slot by slot as the program's form lists them ("Name
// plate", "Wide shot"…, or "Before" / "After"). Ops can upload for the vendor
// and delete; photos the vendor took in the portal show here too.
//
//   <UnitPhotosDialog workOrderId={…} unit={unit} open onClose={…} onChanged={reload} />
import { useCallback, useEffect, useRef, useState } from "react";
import axios from "axios";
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
  Skeleton,
  Stack,
  Tooltip,
  Typography,
} from "@mui/material";
import AddAPhotoOutlinedIcon from "@mui/icons-material/AddAPhotoOutlined";
import CloseIcon from "@mui/icons-material/Close";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import useAuthenticatedUser from "../../*/hooks/useAuthenticatedUser";
import { apiError, fmtDay } from "./pwoUtils";

const MAX_MB = 25;

function Slot({ slot, locked, busy, onUpload, onDelete }) {
  const input = useRef(null);
  const done = slot.photos.length > 0;
  return (
    <Box sx={{ border: 1, borderColor: "divider", borderRadius: 1.5, p: 1.5 }}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: slot.photos.length ? 1 : 0 }}>
        {done ? (
          <CheckCircleIcon sx={{ fontSize: 18, color: "success.main" }} />
        ) : (
          <Box sx={{ width: 18, height: 18, borderRadius: "50%", border: 2, borderColor: slot.required ? "warning.main" : "divider" }} />
        )}
        <Typography sx={{ fontWeight: 600, flex: 1 }}>
          {slot.label}
          {!slot.required && (
            <Typography component="span" variant="caption" sx={{ color: "text.secondary", ml: 0.75 }}>
              optional
            </Typography>
          )}
        </Typography>
        {!locked && (
          <>
            <input
              ref={input}
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={(e) => {
                const files = [...e.target.files];
                e.target.value = "";
                if (files.length) onUpload(slot, files);
              }}
            />
            <Button
              size="small"
              variant={done ? "text" : "outlined"}
              startIcon={busy ? <CircularProgress size={14} /> : <AddAPhotoOutlinedIcon sx={{ fontSize: 16 }} />}
              disabled={busy}
              onClick={() => input.current?.click()}
            >
              {busy ? "Uploading…" : done ? "Add more" : "Upload"}
            </Button>
          </>
        )}
      </Stack>
      {slot.photos.length > 0 && (
        <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
          {slot.photos.map((p) => (
            <Box key={p.id} sx={{ position: "relative" }}>
              <Tooltip
                title={`${p.file_name} · ${p.by_vendor ? `${p.uploaded_by} (vendor)` : p.uploaded_by ?? "Our team"} · ${fmtDay(p.created_at)}`}
              >
                <Box
                  component="a"
                  href={p.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  sx={{ display: "block", width: 96, height: 96, borderRadius: 1, overflow: "hidden", bgcolor: "action.hover" }}
                >
                  <Box component="img" src={p.url} alt={`${slot.label}: ${p.file_name}`} loading="lazy" sx={{ width: 1, height: 1, objectFit: "cover", display: "block" }} />
                </Box>
              </Tooltip>
              {!locked && (
                <IconButton
                  size="small"
                  aria-label={`Delete ${p.file_name}`}
                  onClick={() => onDelete(slot, p)}
                  sx={{
                    position: "absolute",
                    top: 2,
                    right: 2,
                    p: 0.25,
                    bgcolor: "rgba(0,0,0,0.55)",
                    color: "#fff",
                    "&:hover": { bgcolor: "rgba(0,0,0,0.75)" },
                  }}
                >
                  <CloseIcon sx={{ fontSize: 14 }} />
                </IconButton>
              )}
            </Box>
          ))}
        </Stack>
      )}
    </Box>
  );
}

export default function UnitPhotosDialog({ workOrderId, unit, open, onClose, onChanged }) {
  const { user } = useAuthenticatedUser();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [busySlot, setBusySlot] = useState(null);
  const [deleting, setDeleting] = useState(null); // { slot, photo }
  const base = `/api/program-work-orders/${workOrderId}/units/${unit?.id}/photos`;

  const load = useCallback(async () => {
    try {
      const { data: d } = await axios.get(base);
      setData(d);
      setError("");
    } catch (e) {
      setError(apiError(e, "Couldn't load the photos"));
    }
  }, [base]);

  useEffect(() => {
    if (open && unit) {
      setData(null);
      load();
    }
  }, [open, unit, load]);

  const upload = async (slot, files) => {
    const big = files.find((f) => f.size > MAX_MB * 1024 * 1024);
    if (big) return setError(`${big.name} is over ${MAX_MB} MB`);
    setBusySlot(slot.key);
    setError("");
    try {
      const fd = new FormData();
      fd.append("slot", slot.key);
      fd.append("user_id", String(user?.id ?? ""));
      files.slice(0, 10).forEach((f) => fd.append("files", f));
      const { data: d } = await axios.post(base, fd);
      setData(d);
      onChanged?.();
      if (files.length > 10) setError("Only the first 10 went up. Upload the rest separately.");
    } catch (e) {
      setError(apiError(e, "Couldn't upload"));
    } finally {
      setBusySlot(null);
    }
  };

  const remove = async () => {
    const { photo } = deleting;
    setDeleting(null);
    try {
      const { data: d } = await axios.delete(`${base}/${photo.id}`, { data: { user_id: user?.id } });
      setData(d);
      onChanged?.();
    } catch (e) {
      setError(apiError(e, "Couldn't delete the photo"));
    }
  };

  const required = data?.slots.filter((s) => s.required) ?? [];
  const haveRequired = required.filter((s) => s.photos.length).length;

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle sx={{ pb: 1 }}>
        Photos · <Box component="span" sx={{ fontFamily: "monospace" }}>{unit?.barcode}</Box>
        {data && (
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            {[[data.unit.make, data.unit.model].filter(Boolean).join(" "), data.unit.location, data.form].filter(Boolean).join(" · ")}
          </Typography>
        )}
      </DialogTitle>
      <DialogContent dividers>
        {error && (
          <Alert severity="error" sx={{ mb: 1.5 }} onClose={() => setError("")}>
            {error}
          </Alert>
        )}
        {!data ? (
          <Stack spacing={1}>
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} variant="rounded" height={56} />
            ))}
          </Stack>
        ) : (
          <>
            <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.5 }}>
              <Chip
                size="small"
                color={data.missing.length ? "warning" : "success"}
                label={`${haveRequired} of ${required.length} required photos`}
              />
              {data.missing.length > 0 && (
                <Typography variant="body2" sx={{ color: "text.secondary" }}>
                  Still needed: {data.missing.join(", ")}
                </Typography>
              )}
            </Stack>
            {data.locked && (
              <Alert severity="info" sx={{ mb: 1.5 }}>
                This work order is in finance, so its photos can't be changed.
              </Alert>
            )}
            {data.slots.length === 0 && (
              <Typography variant="body2" sx={{ color: "text.secondary" }}>
                This program's form doesn't ask for photos.
              </Typography>
            )}
            <Stack spacing={1.25}>
              {data.slots.map((s) => (
                <Slot
                  key={s.key}
                  slot={s}
                  locked={data.locked || data.unit.status === "removed"}
                  busy={busySlot === s.key}
                  onUpload={upload}
                  onDelete={(slot, photo) => setDeleting({ slot, photo })}
                />
              ))}
              {data.other.length > 0 && (
                <Slot
                  slot={{ key: "_other", label: "Other photos", required: false, photos: data.other }}
                  locked
                  busy={false}
                  onUpload={() => {}}
                  onDelete={() => {}}
                />
              )}
            </Stack>
          </>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Done</Button>
      </DialogActions>

      <Dialog open={Boolean(deleting)} onClose={() => setDeleting(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Delete this {deleting?.slot.label} photo?</DialogTitle>
        <DialogContent>
          <Typography variant="body2">
            {deleting?.photo.file_name}
            {deleting?.photo.by_vendor ? `, uploaded by ${deleting.photo.uploaded_by} at the vendor.` : "."}
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleting(null)}>Cancel</Button>
          <Button color="error" variant="contained" onClick={remove}>
            Delete
          </Button>
        </DialogActions>
      </Dialog>
    </Dialog>
  );
}
