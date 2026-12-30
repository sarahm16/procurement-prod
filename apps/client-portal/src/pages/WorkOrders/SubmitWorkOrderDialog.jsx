// src/pages/WorkOrders/SubmitWorkOrderDialog.jsx — "Create work order".
//
// A client asks for work at one of their sites. It lands in ops as a New
// work order and NFC's team is emailed. Full screen on a phone.
//
//   <SubmitWorkOrderDialog open={open} onClose={…} onSubmitted={(wo) => …} />
//   siteId={12} picks that site to start with (from a site's page)
import { useEffect, useRef, useState } from "react";
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  MenuItem,
  Skeleton,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
  useMediaQuery,
} from "@mui/material";
import AttachFileIcon from "@mui/icons-material/AttachFile";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import CloseIcon from "@mui/icons-material/Close";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import { errorMessage } from "@sarlacc/portal";
import api from "../../api";
import { PORTAL } from "../../config";

const MAX_FILES = 10;
const PRIORITY_HELP = {
  Low: "Whenever it fits in.",
  Normal: "The usual turnaround.",
  High: "Needs attention soon.",
  Emergency: "Something's unsafe, leaking or stopping business.",
};
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const EMPTY = { site: null, priority: "Normal", trade_id: "", scope_of_work: "", due_date: "", external_id: "", site_contact: "" };

export default function SubmitWorkOrderDialog({ open, onClose, onSubmitted, siteId = null }) {
  const phone = useMediaQuery((t) => t.breakpoints.down("sm"));
  const fileRef = useRef(null);
  const [options, setOptions] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [form, setForm] = useState(EMPTY);
  const [files, setFiles] = useState([]);
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(null); // { id, work_order_number }

  // Fresh each time it opens; the options load once.
  useEffect(() => {
    if (!open) return;
    const startSite = (sites) => (sites?.length === 1 ? sites[0] : sites?.find((s) => s.id === siteId) ?? null);
    setForm(() => ({ ...EMPTY, site: startSite(options?.sites) }));
    setFiles([]);
    setTouched(false);
    setError("");
    setDone(null);
    if (options) return;
    api
      .get("/work-orders/form-options")
      .then(({ data }) => {
        setOptions(data);
        const site = startSite(data.sites);
        if (site) setForm((f) => ({ ...f, site }));
      })
      .catch((e) => setLoadError(errorMessage(e, "Couldn't load the form. Try again in a minute.")));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));
  const siteOk = Boolean(form.site);
  const scopeOk = form.scope_of_work.trim().length > 0;

  const submit = async () => {
    setTouched(true);
    if (!siteOk || !scopeOk) return;
    setSaving(true);
    setError("");
    try {
      const body = new FormData();
      body.append("site_id", String(form.site.id));
      body.append("priority", form.priority);
      body.append("scope_of_work", form.scope_of_work.trim());
      if (form.trade_id) body.append("trade_id", String(form.trade_id));
      if (form.due_date) body.append("due_date", form.due_date);
      if (form.external_id.trim()) body.append("external_id", form.external_id.trim());
      if (form.site_contact.trim()) body.append("site_contact", form.site_contact.trim());
      files.forEach((f) => body.append("files", f));
      const { data } = await api.post("/work-orders", body);
      setDone(data);
      onSubmitted?.(data);
    } catch (e) {
      setError(errorMessage(e, "Couldn't send your request. Try again."));
    } finally {
      setSaving(false);
    }
  };

  const title = (
    <DialogTitle sx={{ pr: 6 }}>
      {done ? "Request sent" : "Create work order"}
      <IconButton onClick={onClose} disabled={saving} sx={{ position: "absolute", right: 8, top: 8 }} aria-label="Close">
        <CloseIcon />
      </IconButton>
    </DialogTitle>
  );

  if (done) {
    return (
      <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm" fullScreen={phone}>
        {title}
        <DialogContent>
          <Stack spacing={2} sx={{ alignItems: "center", textAlign: "center", py: 3 }}>
            <CheckCircleIcon color="success" sx={{ fontSize: 56 }} />
            <Typography variant="h6" sx={{ fontWeight: 700 }}>
              {done.work_order_number}
            </Typography>
            <Typography sx={{ color: "text.secondary", maxWidth: 420 }}>
              We've got it. Our team will review your request for {form.site?.name} and be in touch
              {form.priority === "Emergency" ? " right away" : ""}. Use this number if you need to ask about it.
            </Typography>
            {form.priority === "Emergency" && PORTAL.help?.phone && (
              <Alert severity="warning" icon={<WarningAmberIcon />}>
                For an emergency, also call us at <strong>{PORTAL.help.phone}</strong>.
              </Alert>
            )}
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button
            onClick={() => {
              setForm({ ...EMPTY, site: form.site });
              setFiles([]);
              setTouched(false);
              setDone(null);
            }}
          >
            Submit another
          </Button>
          <Button variant="contained" onClick={onClose}>
            Done
          </Button>
        </DialogActions>
      </Dialog>
    );
  }

  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} fullWidth maxWidth="sm" fullScreen={phone}>
      {title}
      <DialogContent>
        {loadError ? (
          <Alert severity="error">{loadError}</Alert>
        ) : !options ? (
          <Stack spacing={2} sx={{ pt: 1 }}>
            {[56, 40, 56, 120].map((h, i) => (
              <Skeleton key={i} variant="rounded" height={h} />
            ))}
          </Stack>
        ) : options.sites.length === 0 ? (
          <Alert severity="info">
            Your login doesn't have any sites yet. Ask your NFC account manager to add them, then you can request work here.
          </Alert>
        ) : (
          <Stack spacing={2.5} sx={{ pt: 1 }}>
            {error && <Alert severity="error">{error}</Alert>}

            <Autocomplete
              options={options.sites}
              value={form.site}
              onChange={(_, v) => set("site")(v)}
              getOptionLabel={(s) => s?.name ?? ""}
              isOptionEqualToValue={(a, b) => a.id === b.id}
              disabled={options.sites.length === 1}
              filterOptions={(opts, { inputValue }) => {
                const q = inputValue.trim().toLowerCase();
                return q ? opts.filter((s) => `${s.name} ${s.address}`.toLowerCase().includes(q)) : opts;
              }}
              renderOption={(props, s) => {
                const { key, ...rest } = props;
                return (
                  <Box component="li" key={key} {...rest}>
                    <Box sx={{ minWidth: 0 }}>
                      <Typography sx={{ fontWeight: 600 }}>{s.name}</Typography>
                      {s.address && (
                        <Typography variant="body2" sx={{ color: "text.secondary" }}>
                          {s.address}
                        </Typography>
                      )}
                    </Box>
                  </Box>
                );
              }}
              renderInput={(params) => (
                <TextField
                  {...params}
                  label="Site"
                  placeholder="Search your sites"
                  error={touched && !siteOk}
                  helperText={touched && !siteOk ? "Pick the site the work is at." : form.site?.address || " "}
                />
              )}
            />

            <Box>
              <Typography variant="body2" sx={{ fontWeight: 600, mb: 0.75 }}>
                Priority
              </Typography>
              <ToggleButtonGroup
                exclusive
                fullWidth
                size="small"
                value={form.priority}
                onChange={(_, v) => v && set("priority")(v)}
                // One row even on a phone: four short words fit.
                sx={{ "& .MuiToggleButton-root": { px: 0.5, fontSize: { xs: "0.78rem", sm: "0.85rem" } } }}
              >
                {options.priorities.map((p) => (
                  <ToggleButton key={p} value={p} color={p === "Emergency" ? "error" : p === "High" ? "warning" : "primary"}>
                    {p}
                  </ToggleButton>
                ))}
              </ToggleButtonGroup>
              <Typography variant="caption" sx={{ color: form.priority === "Emergency" ? "error.main" : "text.secondary" }}>
                {PRIORITY_HELP[form.priority]}
                {form.priority === "Emergency" && PORTAL.help?.phone ? ` Please also call us at ${PORTAL.help.phone}.` : ""}
              </Typography>
            </Box>

            <TextField select label="Kind of work" value={form.trade_id} onChange={(e) => set("trade_id")(e.target.value)} slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
              <MenuItem value="">
                <em>Not sure</em>
              </MenuItem>
              {options.trades.map((t) => (
                <MenuItem key={t.id} value={t.id}>
                  {t.name}
                </MenuItem>
              ))}
            </TextField>

            <TextField
              label="What needs to be done?"
              value={form.scope_of_work}
              onChange={(e) => set("scope_of_work")(e.target.value)}
              multiline
              minRows={4}
              error={touched && !scopeOk}
              helperText={touched && !scopeOk ? "Tell us what needs to be done." : "What's wrong, where it is on site, and anything we should know before we arrive."}
              slotProps={{ htmlInput: { maxLength: 4000 } }}
            />

            <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
              <TextField
                label="Needed by (optional)"
                type="date"
                value={form.due_date}
                onChange={(e) => set("due_date")(e.target.value)}
                fullWidth
                slotProps={{ inputLabel: { shrink: true }, htmlInput: { min: today() } }}
              />
              <TextField
                label="Your reference / PO # (optional)"
                value={form.external_id}
                onChange={(e) => set("external_id")(e.target.value)}
                fullWidth
                slotProps={{ htmlInput: { maxLength: 100 } }}
              />
            </Stack>

            <TextField
              label="On-site contact (optional)"
              placeholder="Name and phone of who to ask for"
              value={form.site_contact}
              onChange={(e) => set("site_contact")(e.target.value)}
              slotProps={{ htmlInput: { maxLength: 200 } }}
            />

            <Box>
              <input
                ref={fileRef}
                type="file"
                hidden
                multiple
                accept="image/*,application/pdf"
                onChange={(e) => {
                  setFiles((prev) => [...prev, ...Array.from(e.target.files ?? [])].slice(0, MAX_FILES));
                  e.target.value = "";
                }}
              />
              <Button startIcon={<AttachFileIcon />} onClick={() => fileRef.current?.click()} disabled={files.length >= MAX_FILES}>
                Add photos or files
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
        )}
      </DialogContent>
      {options?.sites?.length > 0 && (
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button
            variant="contained"
            color={form.priority === "Emergency" ? "error" : "primary"}
            onClick={submit}
            disabled={saving}
            startIcon={saving ? <CircularProgress size={16} color="inherit" /> : null}
          >
            {saving ? "Sending…" : "Submit request"}
          </Button>
        </DialogActions>
      )}
    </Dialog>
  );
}
