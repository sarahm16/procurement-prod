// src/pages/WorkOrder/WorkOrderPage.jsx — one work order, as the client sees
// it: where it stands, the site, what was asked for, their price, the
// vendor's before/after photos, files they attached, and messages with NFC.
//
//   /work-orders/:id
import { useCallback, useEffect, useState } from "react";
import { Link as RouterLink, useParams } from "react-router-dom";
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  IconButton,
  Link,
  Paper,
  Skeleton,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableRow,
  Typography,
} from "@mui/material";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import AttachFileIcon from "@mui/icons-material/AttachFile";
import CloseIcon from "@mui/icons-material/Close";
import ChevronLeftIcon from "@mui/icons-material/ChevronLeft";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import PhotoLibraryOutlinedIcon from "@mui/icons-material/PhotoLibraryOutlined";
import PlaceOutlinedIcon from "@mui/icons-material/PlaceOutlined";
import { errorMessage } from "@sarlacc/portal";
import api from "../../api";
import { StatusChip } from "../WorkOrders/WorkOrdersPage";
import { PRIORITY_COLOR, fmtDate, fmtDay, fullAddress, money } from "../WorkOrders/workOrderFormat";
import MessagesPanel from "./MessagesPanel";

const Section = ({ title, action, children, sx }) => (
  <Paper variant="outlined" sx={{ p: { xs: 2, md: 2.5 }, ...sx }}>
    {title && (
      <Box sx={{ display: "flex", alignItems: "center", mb: 1.25 }}>
        <Typography sx={{ fontWeight: 700, flex: 1 }}>{title}</Typography>
        {action}
      </Box>
    )}
    {children}
  </Paper>
);

const Fact = ({ label, children }) => (
  <Box sx={{ minWidth: 0 }}>
    <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>
      {label}
    </Typography>
    <Box sx={{ fontWeight: 600, overflowWrap: "anywhere" }}>{children}</Box>
  </Box>
);

/** Before/after photos with a full-size viewer. */
function Photos({ photos }) {
  const all = [...photos.before.map((p) => ({ ...p, kind: "Before" })), ...photos.after.map((p) => ({ ...p, kind: "After" }))];
  const [open, setOpen] = useState(null); // index into all
  if (!all.length) {
    return (
      <Section title="Photos">
        <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, color: "text.secondary" }}>
          <PhotoLibraryOutlinedIcon />
          <Typography variant="body2">Before and after photos from the job will show here.</Typography>
        </Box>
      </Section>
    );
  }
  const group = (label, list, offset) =>
    list.length > 0 && (
      <Box>
        <Typography variant="body2" sx={{ fontWeight: 600, mb: 1 }}>
          {label} <Box component="span" sx={{ color: "text.secondary", fontWeight: 400 }}>({list.length})</Box>
        </Typography>
        <Box sx={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(104px, 1fr))", gap: 1 }}>
          {list.map((p, i) => (
            <Box
              key={p.id}
              component="button"
              type="button"
              onClick={() => setOpen(offset + i)}
              aria-label={`${label} photo ${i + 1}`}
              sx={{
                p: 0,
                border: 0,
                cursor: "pointer",
                aspectRatio: "1",
                borderRadius: 1.5,
                overflow: "hidden",
                bgcolor: "action.hover",
                backgroundImage: `url("${p.url}")`,
                backgroundSize: "cover",
                backgroundPosition: "center",
                "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: 2 },
              }}
            />
          ))}
        </Box>
      </Box>
    );
  const current = open == null ? null : all[open];
  const step = (n) => setOpen((i) => (i + n + all.length) % all.length);
  return (
    <Section title="Photos">
      <Stack spacing={2}>
        {group("Before", photos.before, 0)}
        {group("After", photos.after, photos.before.length)}
      </Stack>
      <Dialog
        open={current != null}
        onClose={() => setOpen(null)}
        maxWidth="lg"
        onKeyDown={(e) => {
          if (e.key === "ArrowRight") step(1);
          if (e.key === "ArrowLeft") step(-1);
        }}
        slotProps={{ paper: { sx: { bgcolor: "#111", backgroundImage: "none" } } }}
      >
        {current && (
          <Box sx={{ position: "relative" }}>
            <Box component="img" src={current.url} alt={`${current.kind} photo`} sx={{ display: "block", maxWidth: "100%", maxHeight: "85vh", mx: "auto" }} />
            <Box sx={{ position: "absolute", top: 8, left: 12, color: "#fff", fontWeight: 600, textShadow: "0 1px 3px #000" }}>
              {current.kind} · {open + 1} of {all.length}
            </Box>
            <IconButton onClick={() => setOpen(null)} aria-label="Close" sx={{ position: "absolute", top: 4, right: 4, color: "#fff" }}>
              <CloseIcon />
            </IconButton>
            {all.length > 1 && (
              <>
                <IconButton onClick={() => step(-1)} aria-label="Previous" sx={{ position: "absolute", left: 4, top: "50%", color: "#fff", bgcolor: "rgba(0,0,0,.35)" }}>
                  <ChevronLeftIcon />
                </IconButton>
                <IconButton onClick={() => step(1)} aria-label="Next" sx={{ position: "absolute", right: 4, top: "50%", color: "#fff", bgcolor: "rgba(0,0,0,.35)" }}>
                  <ChevronRightIcon />
                </IconButton>
              </>
            )}
          </Box>
        )}
      </Dialog>
    </Section>
  );
}

function Price({ wo }) {
  const { lines, total } = wo.pricing;
  if (!lines.length) {
    return (
      <Section title="Your price">
        <Typography variant="body2" sx={{ color: "text.secondary" }}>
          {wo.program ? `Billed at your ${wo.program} rates once the work is done.` : "We'll add the price here once it's set."}
        </Typography>
      </Section>
    );
  }
  return (
    <Section title="Your price">
      <Table size="small">
        <TableBody>
          {lines.map((l) => (
            <TableRow key={l.id}>
              <TableCell sx={{ pl: 0 }}>{l.name}</TableCell>
              <TableCell align="right" sx={{ pr: 0, fontWeight: 600, color: l.price == null ? "text.secondary" : undefined }}>
                {l.price == null ? "Pending" : money(l.price)}
              </TableCell>
            </TableRow>
          ))}
          <TableRow sx={{ "& td": { border: 0, fontWeight: 700 } }}>
            <TableCell sx={{ pl: 0 }}>Total</TableCell>
            <TableCell align="right" sx={{ pr: 0 }}>
              {total == null ? "Pending" : money(total)}
            </TableCell>
          </TableRow>
        </TableBody>
      </Table>
    </Section>
  );
}

export default function WorkOrderPage() {
  const { id } = useParams();
  const [wo, setWo] = useState(null);
  const [error, setError] = useState("");
  const [notFound, setNotFound] = useState(false);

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
    <Button component={RouterLink} to="/" startIcon={<ArrowBackIcon />} size="small" sx={{ mb: 1.5, ml: -0.5 }}>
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
        <Stack spacing={2}>
          <Skeleton variant="rounded" height={96} />
          <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "minmax(0,1.6fr) minmax(0,1fr)" }, gap: 2 }}>
            <Skeleton variant="rounded" height={320} />
            <Skeleton variant="rounded" height={320} />
          </Box>
        </Stack>
      </>
    );
  }

  const address = fullAddress(wo.site);
  const mapUrl = address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}` : null;

  return (
    <>
      {back}
      <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, flexWrap: "wrap", mb: 2 }}>
        <Typography variant="h5" component="h1" sx={{ fontWeight: 700 }}>
          {wo.work_order_number}
        </Typography>
        <StatusChip status={wo.status} size="medium" />
        {PRIORITY_COLOR[wo.priority] && <Chip variant="outlined" color={PRIORITY_COLOR[wo.priority]} label={`${wo.priority} priority`} sx={{ fontWeight: 600 }} />}
      </Box>

      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "minmax(0,1.6fr) minmax(0,1fr)" }, gap: 2, alignItems: "start" }}>
        <Stack spacing={2}>
          <Section>
            <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr 1fr", sm: "repeat(3, 1fr)" }, columnGap: 3, rowGap: 2 }}>
              <Fact label="Kind of work">{wo.service ?? "—"}</Fact>
              <Fact label="Priority">{wo.priority ?? "—"}</Fact>
              <Fact label="Needed by">{fmtDay(wo.due_date)}</Fact>
              <Fact label="Created">{fmtDate(wo.created_at)}</Fact>
              <Fact label="Submitted by">{wo.submitted_by ?? "NFC"}</Fact>
              <Fact label="Your reference">{wo.external_id ?? "—"}</Fact>
            </Box>
          </Section>

          <Section title="Site">
            <Typography sx={{ fontWeight: 600 }}>{wo.site?.name ?? "—"}</Typography>
            {address && (
              <Box sx={{ display: "flex", alignItems: "center", gap: 0.5, color: "text.secondary", mt: 0.25 }}>
                <PlaceOutlinedIcon sx={{ fontSize: 18 }} />
                {mapUrl ? (
                  <Link href={mapUrl} target="_blank" rel="noopener" color="inherit" underline="hover" variant="body2">
                    {address}
                  </Link>
                ) : (
                  <Typography variant="body2">{address}</Typography>
                )}
              </Box>
            )}
          </Section>

          <Section title="What was asked for">
            <Typography variant="body2" sx={{ whiteSpace: "pre-wrap", color: wo.scope_of_work ? "text.primary" : "text.secondary" }}>
              {wo.scope_of_work ?? "No description."}
            </Typography>
            {wo.attachments.length > 0 && (
              <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: "wrap", mt: 1.5 }}>
                {wo.attachments.map((a) => (
                  <Chip
                    key={a.id}
                    component="a"
                    href={a.url}
                    target="_blank"
                    rel="noopener"
                    clickable
                    size="small"
                    icon={<AttachFileIcon />}
                    label={a.file_name}
                    variant="outlined"
                  />
                ))}
              </Stack>
            )}
          </Section>

          <Photos photos={wo.photos} />
        </Stack>

        <Stack spacing={2}>
          <Price wo={wo} />
          <MessagesPanel workOrderId={wo.id} />
        </Stack>
      </Box>
    </>
  );
}
