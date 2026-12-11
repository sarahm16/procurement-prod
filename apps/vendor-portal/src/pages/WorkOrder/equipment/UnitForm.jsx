// src/pages/WorkOrder/equipment/UnitForm.jsx — one unit's form, full screen on
// a phone. Sections and fields come from the program's form. Answers are
// saved with Save (and asked about if you close with changes); photos go up
// as soon as they're taken. The unit completes itself once everything
// required is in.
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  AppBar,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  LinearProgress,
  Paper,
  Skeleton,
  Stack,
  Toolbar,
  Typography,
  useMediaQuery,
} from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import AddAPhotoOutlinedIcon from "@mui/icons-material/AddAPhotoOutlined";
import { errorMessage } from "@sarlacc/portal";
import api from "../../../api";
import { resizePhoto } from "../resizePhoto";
import FormField from "./FormFields";

/** A form value as the inputs hold it ("" for nothing). */
const toInput = (f, v) => (f.type === "check" ? Boolean(v) : v == null ? "" : f.type === "number" ? String(v) : v);
const same = (f, a, b) => (f.type === "check" ? Boolean(a) === Boolean(b) : String(a ?? "") === String(b ?? ""));

function PhotoSlot({ field, base, canEdit, onChange, onError }) {
  const input = useRef(null);
  const [busy, setBusy] = useState(false);
  const [viewing, setViewing] = useState(null);
  const photos = field.photos ?? [];

  const upload = async (files) => {
    if (!files.length) return;
    setBusy(true);
    try {
      const ready = await Promise.all([...files].slice(0, 10).map(resizePhoto));
      const fd = new FormData();
      fd.append("slot", field.key);
      ready.forEach((f) => fd.append("files", f));
      const { data } = await api.post(`${base}/photos`, fd);
      onChange(data);
    } catch (e) {
      onError(errorMessage(e, "Couldn't upload. Check your signal and try again."));
    } finally {
      setBusy(false);
    }
  };
  const remove = async (p) => {
    try {
      const { data } = await api.delete(`${base}/photos/${p.id}`);
      onChange(data);
    } catch (e) {
      onError(errorMessage(e, "Couldn't delete the photo."));
    }
  };

  return (
    <Box sx={{ border: 1, borderColor: photos.length ? "success.main" : "divider", borderRadius: 2, p: 1.25 }}>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: photos.length ? 1 : 0 }}>
        {photos.length ? (
          <CheckCircleIcon sx={{ color: "success.main", fontSize: 20 }} />
        ) : (
          <Box sx={{ width: 18, height: 18, borderRadius: "50%", border: 2, borderColor: field.required ? "warning.main" : "divider" }} />
        )}
        <Typography sx={{ fontWeight: 600, flex: 1 }}>
          {field.label}
          {!field.required && (
            <Typography component="span" variant="caption" sx={{ color: "text.secondary", ml: 0.75 }}>
              optional
            </Typography>
          )}
        </Typography>
        {canEdit && (
          <>
            <input
              ref={input}
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={(e) => {
                upload(e.target.files);
                e.target.value = "";
              }}
            />
            <Button
              variant={photos.length ? "text" : "contained"}
              startIcon={busy ? <CircularProgress size={16} color="inherit" /> : <AddAPhotoOutlinedIcon />}
              disabled={busy}
              onClick={() => input.current?.click()}
            >
              {busy ? "Uploading…" : photos.length ? "Add" : "Take photo"}
            </Button>
          </>
        )}
      </Box>
      {photos.length > 0 && (
        <Box sx={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(84px, 1fr))", gap: 0.75 }}>
          {photos.map((p) => (
            <Box key={p.id} sx={{ position: "relative", aspectRatio: "1", borderRadius: 1.5, overflow: "hidden", bgcolor: "action.hover" }}>
              <Box
                component="img"
                src={p.url}
                alt={`${field.label}: ${p.file_name}`}
                loading="lazy"
                onClick={() => setViewing(p)}
                sx={{ width: 1, height: 1, objectFit: "cover", display: "block", cursor: "zoom-in" }}
              />
              {canEdit && p.mine && (
                <IconButton
                  size="small"
                  aria-label={`Delete ${p.file_name}`}
                  onClick={() => remove(p)}
                  sx={{ position: "absolute", top: 3, right: 3, p: 0.3, bgcolor: "rgba(0,0,0,0.6)", color: "#fff", "&:hover": { bgcolor: "rgba(0,0,0,0.8)" } }}
                >
                  <CloseIcon sx={{ fontSize: 15 }} />
                </IconButton>
              )}
            </Box>
          ))}
        </Box>
      )}
      <Dialog open={Boolean(viewing)} onClose={() => setViewing(null)} maxWidth="lg">
        {viewing && (
          <Box sx={{ position: "relative", bgcolor: "black" }}>
            <Box component="img" src={viewing.url} alt={viewing.file_name} sx={{ display: "block", maxWidth: "100%", maxHeight: "85vh", mx: "auto" }} />
            <IconButton aria-label="Close" onClick={() => setViewing(null)} sx={{ position: "absolute", top: 8, right: 8, color: "#fff", bgcolor: "rgba(0,0,0,0.5)" }}>
              <CloseIcon />
            </IconButton>
          </Box>
        )}
      </Dialog>
    </Box>
  );
}

export default function UnitForm({ workOrderId, recordId, onClose, onSaved }) {
  const phone = useMediaQuery((t) => t.breakpoints.down("md"));
  const [data, setData] = useState(null);
  const [draft, setDraft] = useState({});
  const [errors, setErrors] = useState({});
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [asking, setAsking] = useState(false);
  const base = `/work-orders/${workOrderId}/units/${recordId}`;

  const fields = useMemo(() => (data?.sections ?? []).flatMap((s) => s.fields).filter((f) => f.type !== "photo"), [data]);
  const fillDraft = (d) => setDraft(Object.fromEntries(d.sections.flatMap((s) => s.fields).filter((f) => f.type !== "photo").map((f) => [f.key, toInput(f, f.value)])));

  useEffect(() => {
    let live = true;
    api
      .get(base)
      .then(({ data: d }) => {
        if (!live) return;
        setData(d);
        fillDraft(d);
      })
      .catch((e) => live && setError(errorMessage(e, "Couldn't load this unit.")));
    return () => {
      live = false;
    };
  }, [base]);

  const changed = fields.filter((f) => !same(f, draft[f.key], toInput(f, f.value)));

  // Photos: the server sends the whole form back; keep typed answers that aren't saved yet.
  const takeServer = (d) => {
    setData(d);
    onSaved?.(d.unit);
  };

  const save = async () => {
    setSaving(true);
    setError("");
    setErrors({});
    try {
      const { data: d } = await api.patch(base, { answers: Object.fromEntries(changed.map((f) => [f.key, draft[f.key]])) });
      setData(d);
      fillDraft(d);
      onSaved?.(d.unit);
      return true;
    } catch (e) {
      setErrors(e?.response?.data?.errors ?? {});
      setError(errorMessage(e, "Couldn't save. Check your signal and try again."));
      return false;
    } finally {
      setSaving(false);
    }
  };

  const close = () => (changed.length && data?.can_edit ? setAsking(true) : onClose());
  const unit = data?.unit;
  const title = unit ? [unit.make, unit.model].filter(Boolean).join(" ") || "Unit" : "Unit";
  const pct = unit?.required ? Math.round((unit.done / unit.required) * 100) : 0;

  return (
    <Dialog open fullScreen={phone} fullWidth maxWidth="md" onClose={close} scroll="paper">
      <AppBar position="relative" color="default" elevation={0} sx={{ borderBottom: 1, borderColor: "divider" }}>
        <Toolbar sx={{ gap: 1 }}>
          <IconButton edge="start" aria-label="Close" onClick={close}>
            <CloseIcon />
          </IconButton>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography sx={{ fontWeight: 700, lineHeight: 1.2 }} noWrap>
              {title}
            </Typography>
            <Typography variant="caption" sx={{ color: "text.secondary", fontFamily: "monospace" }}>
              {unit?.barcode}
              {unit?.location ? ` · ${unit.location}` : ""}
            </Typography>
          </Box>
          {unit && (
            <Chip
              size="small"
              color={unit.status === "complete" ? "success" : "default"}
              variant={unit.status === "complete" ? "filled" : "outlined"}
              label={unit.status === "complete" ? "Complete" : `${unit.done} of ${unit.required}`}
            />
          )}
        </Toolbar>
        {unit && <LinearProgress variant="determinate" value={pct} color={pct === 100 ? "success" : "primary"} sx={{ height: 3 }} />}
      </AppBar>

      <DialogContent sx={{ bgcolor: "background.default", p: { xs: 1.5, sm: 2.5 } }}>
        {error && !data && <Alert severity="error">{error}</Alert>}
        {!data && !error && (
          <Stack spacing={1.5}>
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} variant="rounded" height={120} />
            ))}
          </Stack>
        )}
        {data && (
          <Stack spacing={2}>
            {!data.can_edit && data.locked_reason && <Alert severity="info">{data.locked_reason}</Alert>}
            {data.sections.map((s) => (
              <Paper key={s.title} variant="outlined" sx={{ p: { xs: 1.75, sm: 2.25 } }}>
                <Typography sx={{ fontWeight: 800, mb: 1.5 }}>{s.title}</Typography>
                <Stack spacing={s.fields.every((f) => f.type === "check") ? 1 : 2}>
                  {s.fields.map((f) =>
                    f.type === "photo" ? (
                      <PhotoSlot key={f.key} field={f} base={base} canEdit={data.can_edit} onChange={takeServer} onError={setError} />
                    ) : (
                      <FormField
                        key={f.key}
                        field={f}
                        value={draft[f.key]}
                        disabled={!data.can_edit}
                        error={errors[f.key]}
                        onChange={(v) => setDraft((d) => ({ ...d, [f.key]: v }))}
                      />
                    ),
                  )}
                </Stack>
              </Paper>
            ))}
          </Stack>
        )}
      </DialogContent>

      {data?.can_edit && (
        <Box sx={{ p: 1.5, borderTop: 1, borderColor: "divider", bgcolor: "background.paper", pb: "calc(12px + env(safe-area-inset-bottom))" }}>
          {error && data && (
            <Alert severity="error" sx={{ mb: 1 }} onClose={() => setError("")}>
              {error}
            </Alert>
          )}
          <Box sx={{ display: "flex", alignItems: "center", gap: 1.5 }}>
            <Typography variant="body2" sx={{ flex: 1, color: data.missing.length ? "text.secondary" : "success.main", minWidth: 0 }}>
              {changed.length
                ? `${changed.length} unsaved ${changed.length === 1 ? "change" : "changes"}`
                : data.missing.length
                  ? `Still needed: ${data.missing.slice(0, 3).join(", ")}${data.missing.length > 3 ? ` and ${data.missing.length - 3} more` : ""}`
                  : "Everything's in. This unit is complete."}
            </Typography>
            <Button size="large" variant="contained" disabled={saving || !changed.length} onClick={save} sx={{ minWidth: 120 }}>
              {saving ? <CircularProgress size={20} color="inherit" /> : "Save"}
            </Button>
          </Box>
        </Box>
      )}

      <Dialog open={asking} onClose={() => setAsking(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Save your changes?</DialogTitle>
        <DialogContent>
          <Typography variant="body2">You changed {changed.length === 1 ? "1 answer" : `${changed.length} answers`} on this unit.</Typography>
        </DialogContent>
        <DialogActions>
          <Button color="inherit" onClick={onClose}>
            Discard
          </Button>
          <Box sx={{ flex: 1 }} />
          <Button onClick={() => setAsking(false)}>Keep editing</Button>
          <Button
            variant="contained"
            onClick={async () => {
              setAsking(false);
              if (await save()) onClose();
            }}
          >
            Save
          </Button>
        </DialogActions>
      </Dialog>
    </Dialog>
  );
}
