// src/components/help/VendorHelp.jsx — what "Help & support" opens.
//
// A message form. Questions about a work order are posted to that work
// order's Messages (its team gets an email, and the conversation stays with
// the job). Everything else is emailed to our support inbox and answered by
// email. On a work order's page, that work order is picked to start with.
//
// Wired in App.jsx: PortalLayout's config.help.Component (see @sarlacc/portal
// HelpDialog).
import { useEffect, useMemo, useRef, useState } from "react";
import { Link as RouterLink, useLocation, useMatch } from "react-router-dom";
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  ButtonBase,
  Chip,
  CircularProgress,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import AssignmentOutlinedIcon from "@mui/icons-material/AssignmentOutlined";
import PaymentsOutlinedIcon from "@mui/icons-material/PaymentsOutlined";
import DescriptionOutlinedIcon from "@mui/icons-material/DescriptionOutlined";
import LockPersonOutlinedIcon from "@mui/icons-material/LockPersonOutlined";
import HelpOutlineIcon from "@mui/icons-material/HelpOutline";
import AttachFileIcon from "@mui/icons-material/AttachFile";
import CloseIcon from "@mui/icons-material/Close";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import { errorMessage, useAuth } from "@sarlacc/portal";
import api from "../../api";
import { resizePhoto } from "../../pages/WorkOrder/resizePhoto";

const TOPICS = [
  { value: "work_order", label: "A work order", icon: AssignmentOutlinedIcon },
  { value: "payment", label: "Payments and invoices", icon: PaymentsOutlinedIcon },
  { value: "documents", label: "Documents and insurance", icon: DescriptionOutlinedIcon },
  { value: "account", label: "Signing in or the portal", icon: LockPersonOutlinedIcon },
  { value: "other", label: "Something else", icon: HelpOutlineIcon },
];
const MAX_FILES = 3;
const MAX_TOTAL = 3 * 1024 * 1024;
const ACCEPT = "image/*,application/pdf,.doc,.docx,.xls,.xlsx,.txt";
const OPEN_STATUSES = ["Upcoming", "In Progress"];

const woLabel = (w) => [w.work_order_number, w.site?.name, w.site?.client].filter(Boolean).join(" · ");
const size = (n) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

export default function VendorHelp({ onClose }) {
  const { user } = useAuth();
  const location = useLocation();
  const onWorkOrder = useMatch("/work-orders/:id");
  const fileInput = useRef(null);

  const [topic, setTopic] = useState(onWorkOrder ? "work_order" : "");
  const [workOrders, setWorkOrders] = useState(null);
  const [wo, setWo] = useState(null);
  const [message, setMessage] = useState("");
  const [files, setFiles] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(null); // { kind: "email", to } | { kind: "work_order", wo }

  // Work orders to pick from: open ones first.
  useEffect(() => {
    if (topic !== "work_order" || workOrders) return;
    api
      .get("/work-orders")
      .then(({ data }) => {
        const rows = [...data].sort((a, b) => OPEN_STATUSES.includes(b.status) - OPEN_STATUSES.includes(a.status));
        setWorkOrders(rows);
        if (onWorkOrder && !wo) setWo(rows.find((w) => String(w.id) === onWorkOrder.params.id) ?? null);
      })
      .catch(() => setWorkOrders([]));
  }, [topic, workOrders, onWorkOrder, wo]);

  const total = useMemo(() => files.reduce((n, f) => n + f.size, 0), [files]);
  const isWo = topic === "work_order";
  const ready = topic && message.trim() && (!isWo || wo) && total <= MAX_TOTAL;

  const addFiles = async (list) => {
    setError("");
    const picked = [...list].slice(0, MAX_FILES - files.length);
    const resized = await Promise.all(picked.map(resizePhoto));
    const next = [...files, ...resized];
    if (next.reduce((n, f) => n + f.size, 0) > MAX_TOTAL) setError("Attachments have to be under 3 MB in all. Try fewer or smaller files.");
    setFiles(next);
  };

  const send = async () => {
    setBusy(true);
    setError("");
    try {
      if (isWo) {
        await api.post(`/work-orders/${wo.id}/messages`, { content: message.trim() });
        setDone({ kind: "work_order", wo });
      } else {
        const fd = new FormData();
        fd.append("topic", topic);
        fd.append("message", message.trim());
        fd.append("page", location.pathname + location.search);
        files.forEach((f) => fd.append("files", f, f.name));
        const { data } = await api.post("/support", fd);
        setDone({ kind: "email", to: data.reply_to });
      }
    } catch (e) {
      setError(errorMessage(e, "Couldn't send your message. Check your connection and try again."));
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <>
        <DialogContent sx={{ textAlign: "center", pt: 5, pb: 3 }}>
          <CheckCircleIcon sx={{ fontSize: 56, color: "success.main", mb: 1 }} />
          <Typography sx={{ fontWeight: 700, fontSize: "1.2rem", mb: 1 }}>Message sent</Typography>
          <Typography sx={{ color: "text.secondary", maxWidth: 400, mx: "auto" }}>
            {done.kind === "work_order"
              ? `It's on ${done.wo.work_order_number}'s Messages, and the team on that work order has been emailed. Their reply will show there.`
              : `Our team will reply by email${done.to ? ` to ${done.to}` : ""}. We've sent you a copy of your message.`}
          </Typography>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2, justifyContent: "center" }}>
          {done.kind === "work_order" && (
            <Button component={RouterLink} to={`/work-orders/${done.wo.id}?tab=messages`} onClick={onClose}>
              Open messages
            </Button>
          )}
          <Button variant="contained" onClick={onClose}>
            Done
          </Button>
        </DialogActions>
      </>
    );
  }

  return (
    <>
      <DialogTitle sx={{ fontFamily: '"Barlow Condensed", sans-serif', fontSize: "1.5rem", pr: 6 }}>
        Help &amp; support
        <IconButton aria-label="Close" onClick={onClose} sx={{ position: "absolute", top: 10, right: 10 }}>
          <CloseIcon />
        </IconButton>
      </DialogTitle>
      <DialogContent>
        <Typography sx={{ color: "text.secondary", mb: 2 }}>
          Send us a message{user?.name ? `, ${user.name.split(/\s+/)[0]}` : ""}. Tell us what's going on and we'll get back to you.
        </Typography>

        <Typography sx={{ fontWeight: 600, mb: 1 }}>What's it about?</Typography>
        <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" }, gap: 1, mb: 2.5 }}>
          {TOPICS.map((t) => {
            const on = topic === t.value;
            const Icon = t.icon;
            return (
              <ButtonBase
                key={t.value}
                onClick={() => setTopic(t.value)}
                aria-pressed={on}
                sx={{
                  justifyContent: "flex-start",
                  gap: 1.25,
                  px: 1.5,
                  py: 1.25,
                  borderRadius: 2,
                  border: 2,
                  borderColor: on ? "primary.main" : "divider",
                  bgcolor: on ? "action.selected" : "background.paper",
                  textAlign: "left",
                }}
              >
                <Icon sx={{ color: on ? "primary.main" : "text.secondary" }} />
                <Typography sx={{ fontWeight: on ? 700 : 500 }}>{t.label}</Typography>
              </ButtonBase>
            );
          })}
        </Box>

        {isWo && (
          <Autocomplete
            options={workOrders ?? []}
            loading={!workOrders}
            value={wo}
            onChange={(_, v) => setWo(v)}
            getOptionLabel={woLabel}
            isOptionEqualToValue={(a, b) => a.id === b.id}
            groupBy={(w) => (OPEN_STATUSES.includes(w.status) ? "Open" : "Earlier")}
            noOptionsText="No work orders yet"
            renderOption={(props, w) => {
              const { key, ...rest } = props;
              return (
                <Box component="li" key={key} {...rest}>
                  <Box sx={{ minWidth: 0 }}>
                    <Typography sx={{ fontWeight: 600 }}>{w.work_order_number}</Typography>
                    <Typography variant="body2" sx={{ color: "text.secondary" }}>
                      {[w.site?.client, w.site?.name, [w.site?.city, w.site?.state].filter(Boolean).join(", ")].filter(Boolean).join(" · ")}
                    </Typography>
                  </Box>
                </Box>
              );
            }}
            renderInput={(params) => (
              <TextField
                {...params}
                label="Which work order?"
                helperText="Your message goes on this work order's Messages, where its team will reply."
              />
            )}
            sx={{ mb: 2 }}
          />
        )}

        <TextField
          fullWidth
          multiline
          minRows={4}
          label="Your message"
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          disabled={busy}
          slotProps={{ htmlInput: { maxLength: isWo ? 2000 : 4000 } }}
          placeholder={
            topic === "payment"
              ? "Which invoice or work order, and what's wrong?"
              : topic === "account"
                ? "What happened when you tried?"
                : "How can we help?"
          }
        />

        {!isWo && topic && (
          <Box sx={{ mt: 1.5 }}>
            <input
              ref={fileInput}
              type="file"
              accept={ACCEPT}
              multiple
              hidden
              onChange={(e) => {
                addFiles(e.target.files ?? []);
                e.target.value = "";
              }}
            />
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
              {files.map((f, i) => (
                <Chip
                  key={`${f.name}-${i}`}
                  label={`${f.name} · ${size(f.size)}`}
                  onDelete={() => setFiles(files.filter((_, j) => j !== i))}
                  sx={{ maxWidth: 260 }}
                />
              ))}
              {files.length < MAX_FILES && (
                <Button size="small" startIcon={<AttachFileIcon />} onClick={() => fileInput.current?.click()} disabled={busy}>
                  {files.length ? "Attach another" : "Attach a file"}
                </Button>
              )}
            </Stack>
            <Typography variant="caption" sx={{ color: total > MAX_TOTAL ? "error.main" : "text.secondary", display: "block", mt: 0.5 }}>
              Photos, PDFs, Word or Excel. Up to {MAX_FILES} files, 3 MB in all.
            </Typography>
          </Box>
        )}

        {error && (
          <Alert severity="error" sx={{ mt: 2 }}>
            {error}
          </Alert>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button variant="contained" onClick={send} disabled={!ready || busy} startIcon={busy ? <CircularProgress size={16} color="inherit" /> : null}>
          {busy ? "Sending…" : "Send"}
        </Button>
      </DialogActions>
    </>
  );
}
