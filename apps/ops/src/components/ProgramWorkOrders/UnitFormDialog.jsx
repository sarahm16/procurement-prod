// components/ProgramWorkOrders/UnitFormDialog.jsx
//
// One unit's form on a program work order: every answer and photo the vendor
// put in through the portal, what's still needed, and who changed it last.
// Ops can fill in answers for the vendor (Edit answers); photos are managed in
// UnitPhotosDialog (the Photos button calls onPhotos).
//
//   <UnitFormDialog workOrderId={…} unitId={recordId} onClose={…} onChanged={reload} onPhotos={(unit) => …} refreshKey={n} />
//
// The unit completes itself once everything required is in, the same as in
// the portal.
import { useCallback, useEffect, useMemo, useState } from "react";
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
  LinearProgress,
  Skeleton,
  Stack,
  Tooltip,
  Typography,
} from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import PhotoCameraOutlinedIcon from "@mui/icons-material/PhotoCameraOutlined";
import useAuthenticatedUser from "../../*/hooks/useAuthenticatedUser";
import FormField from "./UnitFormFields";
import { UNIT_STATUS, apiError } from "./pwoUtils";

/** A form value as the inputs hold it ("" for nothing). */
const toInput = (f, v) => (f.type === "check" ? Boolean(v) : v == null ? "" : f.type === "number" ? String(v) : v);
const same = (f, a, b) => (f.type === "check" ? Boolean(a) === Boolean(b) : String(a ?? "") === String(b ?? ""));
const isEmpty = (f, v) => (f.type === "check" ? !v : v == null || v === "");

export const whenText = (iso) =>
  iso
    ? new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })
    : "";

/** "Dana Ruiz (vendor) · Dec 10, 2026, 3:12 PM" */
export const lastChangeText = (by, at) =>
  by?.name ? `${by.name}${by.by_vendor ? " (vendor)" : ""}${at ? ` · ${whenText(at)}` : ""}` : "";

function Value({ field }) {
  const v = field.value;
  if (isEmpty(field, v)) {
    return field.required ? (
      <Chip size="small" color="warning" variant="outlined" label="Missing" />
    ) : (
      <Typography variant="body2" sx={{ color: "text.disabled" }}>
        —
      </Typography>
    );
  }
  if (field.type === "check") {
    return (
      <Stack direction="row" spacing={0.5} alignItems="center">
        <CheckCircleIcon sx={{ fontSize: 18, color: "success.main" }} />
        <Typography variant="body2">Done</Typography>
      </Stack>
    );
  }
  return (
    <Typography variant="body2" sx={{ whiteSpace: "pre-wrap", wordBreak: "break-word", fontWeight: 500 }}>
      {String(v)}
      {field.type === "number" && field.unit ? ` ${field.unit}` : ""}
    </Typography>
  );
}

function Photos({ field }) {
  const photos = field.photos ?? [];
  if (!photos.length) {
    return field.required ? (
      <Chip size="small" color="warning" variant="outlined" label="Missing" />
    ) : (
      <Typography variant="body2" sx={{ color: "text.disabled" }}>
        —
      </Typography>
    );
  }
  return (
    <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
      {photos.map((p) => (
        <Tooltip key={p.id} title={lastChangeText(p, p.created_at)}>
          <Box
            component="a"
            href={p.url}
            target="_blank"
            rel="noreferrer"
            sx={{ display: "block", width: 72, height: 72, borderRadius: 1, overflow: "hidden", border: 1, borderColor: "divider", bgcolor: "action.hover" }}
          >
            <Box component="img" src={p.url} alt={p.file_name ?? field.label} loading="lazy" sx={{ width: 1, height: 1, objectFit: "cover", display: "block" }} />
          </Box>
        </Tooltip>
      ))}
    </Stack>
  );
}

export default function UnitFormDialog({ workOrderId, unitId, onClose, onChanged, onPhotos, refreshKey = 0 }) {
  const { user } = useAuthenticatedUser();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({});
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const url = `/api/program-work-orders/${workOrderId}/units/${unitId}/form`;

  const load = useCallback(async () => {
    try {
      const { data: d } = await axios.get(url);
      setData(d);
      setError("");
    } catch (e) {
      setError(apiError(e, "Couldn't load the unit's form"));
    }
  }, [url]);

  useEffect(() => {
    if (!unitId) return;
    setData(null);
    setEditing(false);
    setErrors({});
    load();
  }, [unitId, load]);
  // Photos changed in the photos dialog.
  useEffect(() => {
    if (unitId && refreshKey) load();
  }, [refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const fields = useMemo(() => (data?.sections ?? []).flatMap((s) => s.fields).filter((f) => f.type !== "photo"), [data]);
  const changed = fields.filter((f) => f.key in draft && !same(f, draft[f.key], toInput(f, f.value)));

  const startEditing = () => {
    setDraft(Object.fromEntries(fields.map((f) => [f.key, toInput(f, f.value)])));
    setErrors({});
    setError("");
    setEditing(true);
  };

  const save = async () => {
    if (!changed.length) return setEditing(false);
    setSaving(true);
    setErrors({});
    setError("");
    try {
      const answers = Object.fromEntries(changed.map((f) => [f.key, draft[f.key]]));
      const { data: d } = await axios.patch(url, { answers, user_id: user?.id });
      setData(d);
      setEditing(false);
      onChanged?.();
    } catch (e) {
      if (e.response?.data?.errors) setErrors(e.response.data.errors);
      setError(apiError(e, "Couldn't save the answers"));
    } finally {
      setSaving(false);
    }
  };

  const unit = data?.unit;
  const status = UNIT_STATUS[data?.status];
  const title = unit ? [unit.make, unit.model].filter(Boolean).join(" ") : "";

  return (
    <Dialog open={Boolean(unitId)} onClose={editing ? undefined : onClose} fullWidth maxWidth="md" scroll="paper">
      <DialogTitle sx={{ pr: 6 }}>
        {unit ? (
          <Stack spacing={0.5}>
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
              <Typography component="span" sx={{ fontFamily: "monospace", fontWeight: 700, fontSize: "1.1rem" }}>
                {unit.barcode}
              </Typography>
              {title && <Typography component="span" sx={{ fontWeight: 600 }}>{title}</Typography>}
              {status && <Chip size="small" label={status.label} color={status.color} variant={data.status === "open" ? "outlined" : "filled"} />}
            </Stack>
            <Typography variant="body2" sx={{ color: "text.secondary" }}>
              {[data.form, unit.location, data.last_updated_by && `Last changed by ${lastChangeText(data.last_updated_by, data.last_updated)}`]
                .filter(Boolean)
                .join(" · ")}
            </Typography>
          </Stack>
        ) : (
          "Unit"
        )}
        <IconButton aria-label="Close" onClick={onClose} disabled={editing && saving} sx={{ position: "absolute", top: 10, right: 10 }}>
          <CloseIcon />
        </IconButton>
      </DialogTitle>
      {unit && (
        <LinearProgress
          variant="determinate"
          value={unit.required ? (unit.done / unit.required) * 100 : 100}
          color={unit.missing.length ? "primary" : "success"}
          sx={{ height: 3 }}
        />
      )}
      <DialogContent dividers sx={{ bgcolor: "background.default" }}>
        {error && (
          <Alert severity="error" sx={{ mb: 2 }} onClose={data ? () => setError("") : undefined} action={!data && <Button onClick={load}>Retry</Button>}>
            {error}
          </Alert>
        )}
        {!data ? (
          !error && <Skeleton variant="rounded" height={320} />
        ) : (
          <Stack spacing={2}>
            {data.status === "removed" ? (
              <Alert severity="info">This unit was removed, so its form can't be changed. Put it back to change it.</Alert>
            ) : data.locked ? (
              <Alert severity="info">This work order is in finance, so the form is read-only.</Alert>
            ) : data.missing.length ? (
              <Alert severity="warning">
                {unit.done} of {unit.required} in. Still needed: <strong>{data.missing.join(", ")}</strong>
                {data.status === "complete" ? ". It was marked done anyway." : "."}
              </Alert>
            ) : (
              <Alert severity="success">Everything required is filled in.</Alert>
            )}
            {data.sections.map((s, i) => (
              <Box key={s.title ?? i} sx={{ bgcolor: "background.paper", border: 1, borderColor: "divider", borderRadius: 1.5, p: 2 }}>
                {s.title && <Typography sx={{ fontWeight: 700, mb: 1.5 }}>{s.title}</Typography>}
                <Stack spacing={editing ? 2 : 1.25}>
                  {s.fields.map((f) =>
                    editing && f.type !== "photo" ? (
                      <FormField
                        key={f.key}
                        field={f}
                        value={draft[f.key]}
                        onChange={(v) => setDraft((d) => ({ ...d, [f.key]: v }))}
                        disabled={saving}
                        error={errors[f.key]}
                      />
                    ) : (
                      <Stack
                        key={f.key}
                        direction={{ xs: "column", sm: "row" }}
                        spacing={{ xs: 0.5, sm: 2 }}
                        alignItems={{ sm: f.type === "photo" ? "flex-start" : "center" }}
                      >
                        <Typography variant="body2" sx={{ color: "text.secondary", width: { sm: 220 }, flexShrink: 0 }}>
                          {f.label}
                          {!f.required && (
                            <Typography component="span" variant="caption" sx={{ color: "text.disabled", ml: 0.5 }}>
                              optional
                            </Typography>
                          )}
                        </Typography>
                        <Box sx={{ flex: 1, minWidth: 0 }}>{f.type === "photo" ? <Photos field={f} /> : <Value field={f} />}</Box>
                      </Stack>
                    ),
                  )}
                </Stack>
              </Box>
            ))}
          </Stack>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 1.5 }}>
        {editing ? (
          <>
            <Typography variant="body2" sx={{ color: "text.secondary", flex: 1 }}>
              {changed.length ? `${changed.length} change${changed.length === 1 ? "" : "s"}` : "No changes yet"}
            </Typography>
            <Button onClick={() => setEditing(false)} disabled={saving}>
              Cancel
            </Button>
            <Button variant="contained" onClick={save} disabled={saving || !changed.length} startIcon={saving ? <CircularProgress size={16} /> : null}>
              Save
            </Button>
          </>
        ) : (
          <>
            {data && (
              <Button startIcon={<PhotoCameraOutlinedIcon />} onClick={() => onPhotos?.(unit)}>
                Photos
              </Button>
            )}
            {data?.can_edit && (
              <Button startIcon={<EditOutlinedIcon />} onClick={startEditing}>
                Edit answers
              </Button>
            )}
            <Box sx={{ flex: 1 }} />
            <Button variant="contained" onClick={onClose}>
              Close
            </Button>
          </>
        )}
      </DialogActions>
    </Dialog>
  );
}
