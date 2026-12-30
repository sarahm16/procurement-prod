// src/pages/WorkOrder/WorkOrderPage.jsx — one work order, laid out like the
// old client portal so nothing has moved for clients:
//
//   [company name]  [site chip] [NFC-number chip]
//   Work Order Details  │ Pricing & Scope    │ Notes & Communication
//   Site Information    │ Completion Photos  │
//   Initial Photos      │                    │
//
// Two columns on a tablet, one on a phone (details, pricing, notes first).
// What changed from the old one: the NTE breaks down into its lines, Pending
// until it's priced; completion photos come as Before and After with a
// full-size viewer; Reopen asks why and posts it to the notes; broken images
// show a placeholder instead of alt text.
//
//   /work-orders/:id
import { useCallback, useEffect, useRef, useState } from "react";
import { Link as RouterLink, useParams } from "react-router-dom";
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Collapse,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Link,
  Paper,
  Skeleton,
  Stack,
  TextField,
  Typography,
  useMediaQuery,
} from "@mui/material";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import AttachFileIcon from "@mui/icons-material/AttachFile";
import ChevronLeftIcon from "@mui/icons-material/ChevronLeft";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import CloseIcon from "@mui/icons-material/Close";
import CloudUploadIcon from "@mui/icons-material/CloudUpload";
import DescriptionIcon from "@mui/icons-material/Description";
import EventOutlinedIcon from "@mui/icons-material/EventOutlined";
import ExpandLessIcon from "@mui/icons-material/ExpandLess";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import HandymanOutlinedIcon from "@mui/icons-material/HandymanOutlined";
import ImageIcon from "@mui/icons-material/Image";
import BrokenImageOutlinedIcon from "@mui/icons-material/BrokenImageOutlined";
import AttachMoneyIcon from "@mui/icons-material/AttachMoney";
import LocationOnIcon from "@mui/icons-material/LocationOn";
import NoteAltIcon from "@mui/icons-material/NoteAlt";
import ScheduleIcon from "@mui/icons-material/Schedule";
import TagIcon from "@mui/icons-material/Tag";
import { errorMessage, useAuth } from "@sarlacc/portal";
import api from "../../api";
import { StatusChip } from "../WorkOrders/WorkOrdersPage";
import { PRIORITY_COLOR, cityState, fmtDate, fmtDay, fullAddress, money } from "../WorkOrders/workOrderFormat";
import MessagesPanel from "./MessagesPanel";
import NteApprovals from "./NteApprovals";

const MAX_FILES = 10;
const isImage = (a) => /^image\//.test(a.content_type ?? "") || /\.(jpe?g|png|gif|webp|heic)$/i.test(a.file_name ?? "");

/* ── Building blocks ─────────────────────────────────────────────────── */

/** A collapsible card like the old portal's: colored icon, title, chevron. */
function Card({ icon: Icon, color, title, subtitle, children, defaultOpen = true }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <Paper variant="outlined" sx={{ borderRadius: 2, overflow: "hidden" }}>
      <Box
        component="button"
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        sx={{
          all: "unset",
          boxSizing: "border-box",
          width: "100%",
          display: "flex",
          alignItems: "center",
          gap: 1.5,
          px: 2.5,
          py: 2,
          cursor: "pointer",
          borderBottom: open ? 1 : 0,
          borderColor: "divider",
          "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: -2 },
        }}
      >
        <Icon sx={{ color, fontSize: 24 }} />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontWeight: 700, fontSize: "1.1rem", lineHeight: 1.3 }}>{title}</Typography>
          {subtitle && (
            <Typography variant="caption" sx={{ color: "text.secondary" }}>
              {subtitle}
            </Typography>
          )}
        </Box>
        {open ? <ExpandLessIcon sx={{ color: "text.secondary" }} /> : <ExpandMoreIcon sx={{ color: "text.secondary" }} />}
      </Box>
      <Collapse in={open}>
        <Box sx={{ p: 2.5 }}>{children}</Box>
      </Collapse>
    </Paper>
  );
}

/** "Label ······ value" rows, as in the old Work Order Details / Site Information. */
const Row = ({ icon: Icon, label, children }) => (
  <Box sx={{ display: "flex", alignItems: "flex-start", gap: 1, py: 0.9 }}>
    {Icon && <Icon sx={{ fontSize: 18, color: "text.secondary", mt: "1px" }} />}
    <Typography variant="body2" sx={{ fontWeight: 700, flexShrink: 0 }}>
      {label}
    </Typography>
    <Typography variant="body2" sx={{ ml: "auto", textAlign: "right", color: "text.secondary", overflowWrap: "anywhere", minWidth: 0 }}>
      {children || "—"}
    </Typography>
  </Box>
);

/** An image tile that shows a placeholder if the file won't load. */
function Thumb({ src, label, onClick }) {
  const [broken, setBroken] = useState(false);
  return (
    <Box
      component="button"
      type="button"
      onClick={broken ? undefined : onClick}
      aria-label={label}
      sx={{
        p: 0,
        border: 1,
        borderColor: "divider",
        borderRadius: 1.5,
        overflow: "hidden",
        aspectRatio: "1",
        bgcolor: "action.hover",
        cursor: broken ? "default" : "zoom-in",
        position: "relative",
        "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: 2 },
      }}
    >
      {broken ? (
        <Stack sx={{ alignItems: "center", justifyContent: "center", height: "100%", color: "text.secondary", gap: 0.5 }}>
          <BrokenImageOutlinedIcon />
          <Typography variant="caption">Couldn't load</Typography>
        </Stack>
      ) : (
        <Box component="img" src={src} alt={label} loading="lazy" onError={() => setBroken(true)} sx={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
      )}
    </Box>
  );
}

/** Full-size viewer for a list of photos: arrows, keyboard, counter. */
function PhotoViewer({ photos, index, onClose, onStep }) {
  const p = index == null ? null : photos[index];
  return (
    <Dialog
      open={p != null}
      onClose={onClose}
      maxWidth="lg"
      onKeyDown={(e) => {
        if (e.key === "ArrowRight") onStep(1);
        if (e.key === "ArrowLeft") onStep(-1);
      }}
      slotProps={{ paper: { sx: { bgcolor: "#111", backgroundImage: "none" } } }}
    >
      {p && (
        <Box sx={{ position: "relative" }}>
          <Box component="img" src={p.url} alt={p.label} sx={{ display: "block", maxWidth: "100%", maxHeight: "85vh", mx: "auto" }} />
          <Box sx={{ position: "absolute", top: 10, left: 14, color: "#fff", fontWeight: 600, textShadow: "0 1px 3px #000" }}>
            {p.label} · {index + 1} of {photos.length}
          </Box>
          <IconButton onClick={onClose} aria-label="Close" sx={{ position: "absolute", top: 4, right: 4, color: "#fff" }}>
            <CloseIcon />
          </IconButton>
          {photos.length > 1 && (
            <>
              <IconButton onClick={() => onStep(-1)} aria-label="Previous" sx={{ position: "absolute", left: 4, top: "50%", color: "#fff", bgcolor: "rgba(0,0,0,.35)" }}>
                <ChevronLeftIcon />
              </IconButton>
              <IconButton onClick={() => onStep(1)} aria-label="Next" sx={{ position: "absolute", right: 4, top: "50%", color: "#fff", bgcolor: "rgba(0,0,0,.35)" }}>
                <ChevronRightIcon />
              </IconButton>
            </>
          )}
        </Box>
      )}
    </Dialog>
  );
}

function useViewer(photos) {
  const [index, setIndex] = useState(null);
  const step = (n) => setIndex((i) => (i + n + photos.length) % photos.length);
  const viewer = <PhotoViewer photos={photos} index={index} onClose={() => setIndex(null)} onStep={step} />;
  return [setIndex, viewer];
}

/* ── The cards ───────────────────────────────────────────────────────── */

function DetailsCard({ wo, onReopen }) {
  const pColor = PRIORITY_COLOR[wo.priority] ?? "primary";
  return (
    <Card icon={DescriptionIcon} color="primary.main" title="Work Order Details">
      <Typography variant="caption" sx={{ fontWeight: 700, color: "text.secondary", display: "block", mb: 0.75 }}>
        Status
      </Typography>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, flexWrap: "wrap" }}>
        <StatusChip status={wo.status} size="medium" />
        {wo.can_reopen && (
          <Button size="small" variant="outlined" color="warning" onClick={onReopen}>
            Reopen Work Order
          </Button>
        )}
      </Box>
      {wo.reopen_note && wo.status?.label === "Completed" && (
        <Typography variant="caption" sx={{ color: "text.secondary", display: "block", mt: 1 }}>
          {wo.reopen_note}
        </Typography>
      )}

      <Box sx={{ mt: 2.5, p: 1.75, border: 2, borderColor: wo.priority ? `${pColor}.main` : "divider", borderRadius: 1.5 }}>
        <Typography variant="caption" sx={{ fontWeight: 700, color: wo.priority ? `${pColor}.main` : "text.secondary" }}>
          Priority Level
        </Typography>
        <Typography sx={{ fontWeight: 800, fontSize: "1.25rem", color: wo.priority ? `${pColor}.main` : "text.disabled" }}>{wo.priority ?? "Not set"}</Typography>
      </Box>

      <Box sx={{ mt: 2, pt: 1, borderTop: 1, borderColor: "divider" }}>
        <Row icon={TagIcon} label="External Work Order ID">
          {wo.external_id}
        </Row>
        <Row icon={HandymanOutlinedIcon} label="Service Type">
          {wo.service}
        </Row>
        <Row icon={EventOutlinedIcon} label="Target Completion">
          {wo.due_date ? fmtDay(wo.due_date) : null}
        </Row>
        <Row icon={ScheduleIcon} label="Created">
          {fmtDate(wo.created_at)}
        </Row>
      </Box>
    </Card>
  );
}

function SiteCard({ wo }) {
  const s = wo.site ?? {};
  const address = fullAddress(s);
  const mapUrl = address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}` : null;
  return (
    <Card icon={LocationOnIcon} color="success.main" title="Site Information">
      <Box sx={{ p: 1.75, border: 1, borderColor: "divider", borderRadius: 1.5, bgcolor: "action.hover" }}>
        <Typography variant="caption" sx={{ fontWeight: 700, color: "text.secondary" }}>
          Location
        </Typography>
        <Typography sx={{ fontWeight: 700 }}>
          {s.name ?? "—"}
          {cityState(s) ? ` (${cityState(s)})` : ""}
        </Typography>
      </Box>
      <Box sx={{ mt: 1.5, pt: 0.5, borderTop: 1, borderColor: "divider" }}>
        <Row label="Address">
          {mapUrl ? (
            <Link href={mapUrl} target="_blank" rel="noopener" color="inherit" underline="hover">
              {address}
            </Link>
          ) : null}
        </Row>
        <Row label="Contact">{s.contact?.name}</Row>
        <Row label="Email">{s.contact?.email ? <Link href={`mailto:${s.contact.email}`} color="inherit" underline="hover">{s.contact.email}</Link> : null}</Row>
        <Row label="Phone">{s.contact?.phone ? <Link href={`tel:${s.contact.phone}`} color="inherit" underline="hover">{s.contact.phone}</Link> : null}</Row>
        <Row label="Created By">{wo.created_by}</Row>
      </Box>
    </Card>
  );
}

function PricingCard({ wo, onChanged }) {
  const { lines, total } = wo.pricing;
  const showLines = lines.length > 1 || lines.some((l) => l.increase || l.price == null);
  return (
    <Card icon={AttachMoneyIcon} color="warning.main" title="Pricing & Scope">
      <Box sx={{ p: 2.25, border: 2, borderColor: "text.primary", borderRadius: 1.5 }}>
        <Typography variant="caption" sx={{ fontWeight: 700, color: "primary.main" }}>
          Not To Exceed (NTE)
        </Typography>
        {total != null ? (
          <Typography sx={{ fontWeight: 800, fontSize: { xs: "1.75rem", md: "2rem" }, color: "primary.main", lineHeight: 1.2 }}>{money(total)} USD</Typography>
        ) : (
          <>
            <Typography sx={{ fontWeight: 800, fontSize: "1.5rem", color: "text.secondary", lineHeight: 1.3 }}>Pending</Typography>
            <Typography variant="caption" sx={{ color: "text.secondary" }}>
              {wo.program ? `Billed at your ${wo.program} rates once the work is done.` : "We'll set this once we've reviewed the work."}
            </Typography>
          </>
        )}
        {showLines && lines.length > 0 && (
          <Box sx={{ mt: 1.5, pt: 1, borderTop: 1, borderColor: "divider" }}>
            {lines.map((l) => (
              <Box key={l.id} sx={{ display: "flex", justifyContent: "space-between", gap: 2, py: 0.25 }}>
                <Typography variant="body2" sx={{ color: "text.secondary" }}>
                  {l.name}
                </Typography>
                <Typography variant="body2" sx={{ fontWeight: 600, color: l.price == null ? "text.secondary" : "text.primary" }}>
                  {l.price == null ? "Pending" : money(l.price)}
                </Typography>
              </Box>
            ))}
          </Box>
        )}
      </Box>

      <NteApprovals workOrderId={wo.id} currentTotal={total} onAnswered={onChanged} />

      <Typography sx={{ fontWeight: 700, mt: 2.5, mb: 1 }}>Scope of Work</Typography>
      <Box sx={{ p: 2, border: 1, borderColor: "divider", borderRadius: 1.5, bgcolor: "action.hover", maxHeight: 520, overflowY: "auto" }}>
        <Typography variant="body2" sx={{ whiteSpace: "pre-wrap", color: wo.scope_of_work ? "text.primary" : "text.secondary", lineHeight: 1.7 }}>
          {wo.scope_of_work ?? "No scope of work yet."}
        </Typography>
      </Box>
    </Card>
  );
}

function InitialPhotosCard({ wo, onUploaded }) {
  const input = useRef(null);
  const [drag, setDrag] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const images = wo.attachments.filter(isImage);
  const others = wo.attachments.filter((a) => !isImage(a));
  const photos = images.map((a, i) => ({ url: a.url, label: `Initial photo ${i + 1}` }));
  const [openAt, viewer] = useViewer(photos);

  const upload = async (list) => {
    const files = Array.from(list ?? []).filter((f) => /^image\//.test(f.type) || f.type === "application/pdf");
    if (!files.length) return;
    if (files.length > MAX_FILES) return setError(`Add up to ${MAX_FILES} at a time.`);
    setUploading(true);
    setError("");
    try {
      const body = new FormData();
      files.forEach((f) => body.append("files", f));
      const { data } = await api.post(`/work-orders/${wo.id}/photos`, body);
      onUploaded(data);
    } catch (e) {
      setError(errorMessage(e, "Couldn't upload. Try again."));
    } finally {
      setUploading(false);
      if (input.current) input.current.value = "";
    }
  };

  const count = wo.attachments.length;
  return (
    <Card
      icon={ImageIcon}
      color="secondary.main"
      title="Initial Photos"
      subtitle={count ? `${count} file${count === 1 ? "" : "s"} from your team` : "Photos from your team"}
    >
      <Box
        onClick={() => !uploading && input.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          upload(e.dataTransfer.files);
        }}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && input.current?.click()}
        sx={{
          p: 2.5,
          textAlign: "center",
          border: 2,
          borderStyle: "dashed",
          borderColor: drag ? "primary.main" : "divider",
          borderRadius: 2,
          bgcolor: drag ? "action.selected" : "transparent",
          cursor: uploading ? "progress" : "pointer",
          transition: "background-color .15s, border-color .15s",
          "&:hover": { borderColor: "primary.main" },
        }}
      >
        {uploading ? <CircularProgress size={36} /> : <CloudUploadIcon sx={{ fontSize: 40, color: "primary.main" }} />}
        <Typography sx={{ fontWeight: 700, mt: 0.5 }}>{uploading ? "Uploading…" : "Upload Images"}</Typography>
        <Typography variant="body2" sx={{ color: "text.secondary" }}>
          Drag and drop, or click to choose photos or PDFs
        </Typography>
        <Typography variant="caption" sx={{ color: "text.secondary" }}>
          They're added as soon as you pick them
        </Typography>
        <input ref={input} type="file" hidden multiple accept="image/*,application/pdf" onChange={(e) => upload(e.target.files)} />
      </Box>
      {error && (
        <Alert severity="error" sx={{ mt: 1.5 }} onClose={() => setError("")}>
          {error}
        </Alert>
      )}
      {images.length > 0 && (
        <Box sx={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(96px, 1fr))", gap: 1, mt: 2 }}>
          {photos.map((p, i) => (
            <Thumb key={images[i].id} src={p.url} label={p.label} onClick={() => openAt(i)} />
          ))}
        </Box>
      )}
      {others.length > 0 && (
        <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: "wrap", mt: 1.5 }}>
          {others.map((a) => (
            <Chip key={a.id} component="a" href={a.url} target="_blank" rel="noopener" clickable size="small" icon={<AttachFileIcon />} label={a.file_name} variant="outlined" />
          ))}
        </Stack>
      )}
      {viewer}
    </Card>
  );
}

function CompletionPhotosCard({ wo }) {
  const photos = [
    ...wo.photos.before.map((p, i) => ({ url: p.url, label: `Before ${i + 1}`, kind: "before" })),
    ...wo.photos.after.map((p, i) => ({ url: p.url, label: `After ${i + 1}`, kind: "after" })),
  ];
  const [openAt, viewer] = useViewer(photos);
  const group = (kind, title) => {
    const list = photos.map((p, i) => ({ ...p, i })).filter((p) => p.kind === kind);
    if (!list.length) return null;
    return (
      <Box>
        <Typography variant="body2" sx={{ fontWeight: 700, mb: 1 }}>
          {title}{" "}
          <Box component="span" sx={{ color: "text.secondary", fontWeight: 400 }}>
            ({list.length})
          </Box>
        </Typography>
        <Box sx={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(112px, 1fr))", gap: 1 }}>
          {list.map((p) => (
            <Thumb key={p.label} src={p.url} label={p.label} onClick={() => openAt(p.i)} />
          ))}
        </Box>
      </Box>
    );
  };
  return (
    <Card icon={ImageIcon} color="primary.main" title="Completion Photos" subtitle={photos.length ? `${wo.photos.before.length} before · ${wo.photos.after.length} after` : null}>
      {photos.length ? (
        <Stack spacing={2}>
          {group("after", "After")}
          {group("before", "Before")}
        </Stack>
      ) : (
        <Typography variant="body2" sx={{ color: "text.secondary" }}>
          Before and after photos from the technician will show here.
        </Typography>
      )}
      {viewer}
    </Card>
  );
}

function NotesCard({ wo, refreshKey }) {
  return (
    <Card icon={NoteAltIcon} color="#8e24aa" title="Notes & Communication">
      <MessagesPanel workOrderId={wo.id} refreshKey={refreshKey} />
    </Card>
  );
}

function ReopenDialog({ open, wo, onClose, onDone }) {
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (open) {
      setReason("");
      setError("");
    }
  }, [open]);
  const submit = async () => {
    if (!reason.trim()) return setError("Tell us what still needs attention.");
    setSaving(true);
    setError("");
    try {
      const { data } = await api.post(`/work-orders/${wo.id}/reopen`, { reason: reason.trim() });
      onDone(data);
    } catch (e) {
      setError(errorMessage(e, "Couldn't reopen it. Try again."));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>Reopen {wo?.work_order_number}?</DialogTitle>
      <DialogContent>
        <Typography variant="body2" sx={{ color: "text.secondary", mb: 2 }}>
          Tell us what still isn't right. It goes to our team and shows in the notes, and we'll follow up.
        </Typography>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <TextField
          autoFocus
          fullWidth
          multiline
          minRows={4}
          label="What still needs attention?"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          slotProps={{ htmlInput: { maxLength: 1500 } }}
        />
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button variant="contained" color="warning" onClick={submit} disabled={saving} startIcon={saving ? <CircularProgress size={16} color="inherit" /> : null}>
          Reopen work order
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/* ── The page ────────────────────────────────────────────────────────── */

export default function WorkOrderPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const lg = useMediaQuery((t) => t.breakpoints.up("lg"));
  const md = useMediaQuery((t) => t.breakpoints.up("md"));
  const [wo, setWo] = useState(null);
  const [error, setError] = useState("");
  const [notFound, setNotFound] = useState(false);
  const [reopening, setReopening] = useState(false);
  const [notesKey, setNotesKey] = useState(0);

  const load = useCallback(() => {
    setError("");
    api
      .get(`/work-orders/${id}`)
      .then(({ data }) => setWo(data))
      .catch((e) => {
        if (e?.response?.status === 404) setNotFound(true);
        else setError(errorMessage(e, "Couldn't load this work order."));
      });
  }, [id]);
  useEffect(load, [load]);

  const back = (
    <Button component={RouterLink} to="/" startIcon={<ArrowBackIcon />} size="small" sx={{ mb: 1, ml: -0.5 }}>
      Work orders
    </Button>
  );

  if (notFound) {
    return (
      <>
        {back}
        <Alert severity="info">This work order doesn't exist, or it's at a site your login can't see.</Alert>
      </>
    );
  }
  if (error) {
    return (
      <>
        {back}
        <Alert severity="error" action={<Button color="inherit" size="small" onClick={load}>Retry</Button>}>
          {error}
        </Alert>
      </>
    );
  }
  if (!wo) {
    return (
      <>
        {back}
        <Skeleton variant="text" width={320} height={48} />
        <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "1fr 1fr", lg: "1fr 1fr 1fr" }, gap: 2.5, mt: 2 }}>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} variant="rounded" height={420} />
          ))}
        </Box>
      </>
    );
  }

  const cards = {
    details: <DetailsCard key="details" wo={wo} onReopen={() => setReopening(true)} />,
    site: <SiteCard key="site" wo={wo} />,
    initial: <InitialPhotosCard key="initial" wo={wo} onUploaded={setWo} />,
    pricing: <PricingCard key="pricing" wo={wo} onChanged={load} />,
    completion: <CompletionPhotosCard key="completion" wo={wo} />,
    notes: <NotesCard key="notes" wo={wo} refreshKey={notesKey} />,
  };
  // Same columns as the old portal on a computer; fewer columns, sensible
  // order on smaller screens.
  const columns = lg
    ? [["details", "site", "initial"], ["pricing", "completion"], ["notes"]]
    : md
      ? [["details", "site", "initial"], ["pricing", "notes", "completion"]]
      : [["details", "pricing", "notes", "site", "initial", "completion"]];

  return (
    <>
      {back}
      <Typography variant="h4" component="h1" sx={{ fontWeight: 800, fontSize: { xs: "1.6rem", md: "2.1rem" } }}>
        {user?.client?.name ?? "Work order"}
      </Typography>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap", mt: 1, mb: 3 }}>
        <Chip
          icon={<LocationOnIcon />}
          label={wo.site?.name ?? "Site"}
          variant="outlined"
          color="primary"
          size="small"
          sx={{ fontWeight: 600 }}
          {...(wo.site?.id && { component: RouterLink, to: `/sites/${wo.site.id}`, clickable: true })}
        />
        <Chip label={wo.work_order_number} variant="outlined" size="small" sx={{ fontFamily: "ui-monospace, monospace", fontWeight: 700 }} />
      </Box>

      {wo.approvals_waiting > 0 && (
        <Alert
          severity="warning"
          sx={{ mb: 2.5 }}
          action={
            <Button color="inherit" size="small" onClick={() => document.getElementById("nte-approvals")?.scrollIntoView({ behavior: "smooth", block: "center" })}>
              Review
            </Button>
          }
        >
          <strong>Approval needed.</strong> NFC is asking you to approve an increase to the NTE. Details are under Pricing &amp; Scope.
        </Alert>
      )}

      <Box sx={{ display: "grid", gridTemplateColumns: `repeat(${columns.length}, minmax(0, 1fr))`, gap: 2.5, alignItems: "start" }}>
        {columns.map((col, i) => (
          <Stack key={i} spacing={2.5}>
            {col.map((k) => cards[k])}
          </Stack>
        ))}
      </Box>

      <ReopenDialog
        open={reopening}
        wo={wo}
        onClose={() => setReopening(false)}
        onDone={(data) => {
          setWo(data);
          setReopening(false);
          setNotesKey((k) => k + 1); // the reason is now a note
        }}
      />
    </>
  );
}
