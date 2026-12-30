// src/pages/WorkOrders/WorkOrdersPage.jsx — the home page: every work order
// at the sites this login can see, newest first. Search, filter by status and
// site, open one, or create a new one.
//
// A table on a computer, cards on a phone. The server sends up to 1,000 of the
// newest; the page searches and filters those.
import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Alert,
  Box,
  Button,
  Chip,
  InputAdornment,
  MenuItem,
  Paper,
  Skeleton,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
  useMediaQuery,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import AssignmentOutlinedIcon from "@mui/icons-material/AssignmentOutlined";
import SearchIcon from "@mui/icons-material/Search";
import { PageHeader, errorMessage, useAuth } from "@sarlacc/portal";
import api from "../../api";
import SubmitWorkOrderDialog from "./SubmitWorkOrderDialog";
import { PRIORITY_COLOR, cityState, fmtDate, fmtDay, matchesSearch } from "./workOrderFormat";

const PAGE = 50;

export function StatusChip({ status, size = "small" }) {
  if (!status) return null;
  return <Chip size={size} label={status.label} color={status.color ?? "default"} sx={{ fontWeight: 600 }} />;
}

/** An NTE increase is waiting on the client's answer. */
const ApprovalChip = () => <Chip size="small" variant="outlined" color="warning" label="Approval needed" sx={{ fontWeight: 700, borderWidth: 2 }} />;

function PriorityText({ priority }) {
  if (!priority) return <Typography variant="body2" sx={{ color: "text.disabled" }}>—</Typography>;
  const color = PRIORITY_COLOR[priority];
  return color ? (
    <Chip size="small" variant="outlined" color={color} label={priority} sx={{ fontWeight: 600 }} />
  ) : (
    <Typography variant="body2">{priority}</Typography>
  );
}

function EmptyState({ filtered, onCreate }) {
  return (
    <Paper variant="outlined" sx={{ py: 8, px: 3, textAlign: "center" }}>
      <AssignmentOutlinedIcon sx={{ fontSize: 44, color: "text.disabled" }} />
      <Typography sx={{ fontWeight: 700, mt: 1 }}>{filtered ? "No work orders match" : "No work orders yet"}</Typography>
      <Typography variant="body2" sx={{ color: "text.secondary", mt: 0.5, mb: filtered ? 0 : 2 }}>
        {filtered ? "Try a different search or filter." : "Need something done at one of your sites? Send us a request."}
      </Typography>
      {!filtered && (
        <Button variant="contained" startIcon={<AddIcon />} onClick={onCreate}>
          Create work order
        </Button>
      )}
    </Paper>
  );
}

export function WorkOrderTable({ rows, onOpen, hideSite = false }) {
  return (
    <Paper variant="outlined" sx={{ overflowX: "auto" }}>
      <Table size="small" sx={{ minWidth: hideSite ? 680 : 860, "& td, & th": { py: 1.25 } }}>
        <TableHead>
          <TableRow sx={{ "& th": { fontWeight: 700, color: "text.secondary", fontSize: "0.75rem", textTransform: "uppercase", letterSpacing: "0.04em" } }}>
            <TableCell>Work order</TableCell>
            {!hideSite && <TableCell>Site</TableCell>}
            <TableCell>Status</TableCell>
            <TableCell>Priority</TableCell>
            <TableCell>Created</TableCell>
            <TableCell>Needed by</TableCell>
            <TableCell>Your reference</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map((wo) => (
            <TableRow
              key={wo.id}
              hover
              onClick={() => onOpen(wo)}
              onKeyDown={(e) => e.key === "Enter" && onOpen(wo)}
              tabIndex={0}
              sx={{ cursor: "pointer", "&:last-child td": { border: 0 } }}
            >
              <TableCell>
                <Typography sx={{ fontWeight: 700, fontSize: "0.9rem" }}>{wo.work_order_number}</Typography>
                <Typography variant="body2" sx={{ color: "text.secondary" }}>
                  {wo.service ?? "—"}
                </Typography>
              </TableCell>
              {!hideSite && (
                <TableCell>
                  <Typography variant="body2" sx={{ fontWeight: 600 }}>
                    {wo.site?.name ?? "—"}
                  </Typography>
                  <Typography variant="body2" sx={{ color: "text.secondary" }}>
                    {cityState(wo.site)}
                  </Typography>
                </TableCell>
              )}
              <TableCell>
                <Stack direction="row" spacing={0.75} useFlexGap sx={{ flexWrap: "wrap" }}>
                  <StatusChip status={wo.status} />
                  {wo.approvals_waiting > 0 && <ApprovalChip />}
                </Stack>
              </TableCell>
              <TableCell>
                <PriorityText priority={wo.priority} />
              </TableCell>
              <TableCell>
                <Typography variant="body2">{fmtDate(wo.created_at)}</Typography>
                {wo.submitted_by && (
                  <Typography variant="caption" sx={{ color: "text.secondary" }}>
                    by {wo.submitted_by}
                  </Typography>
                )}
              </TableCell>
              <TableCell>
                <Typography variant="body2">{fmtDay(wo.due_date)}</Typography>
              </TableCell>
              <TableCell>
                <Typography variant="body2" sx={{ color: wo.external_id ? "text.primary" : "text.disabled" }}>
                  {wo.external_id ?? "—"}
                </Typography>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Paper>
  );
}

export function WorkOrderCards({ rows, onOpen }) {
  return (
    <Stack spacing={1.25}>
      {rows.map((wo) => (
        <Paper key={wo.id} variant="outlined" onClick={() => onOpen(wo)} sx={{ p: 1.75, cursor: "pointer", "&:active": { bgcolor: "action.hover" } }}>
          <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
            <Typography sx={{ fontWeight: 700, flex: 1 }}>{wo.work_order_number}</Typography>
            {wo.approvals_waiting > 0 && <ApprovalChip />}
            <StatusChip status={wo.status} />
          </Box>
          <Typography variant="body2" sx={{ fontWeight: 600, mt: 0.5 }}>
            {wo.site?.name ?? "—"}
            {cityState(wo.site) && (
              <Box component="span" sx={{ color: "text.secondary", fontWeight: 400 }}>
                {" "}
                · {cityState(wo.site)}
              </Box>
            )}
          </Typography>
          {wo.service && (
            <Typography variant="body2" sx={{ color: "text.secondary" }}>
              {wo.service}
            </Typography>
          )}
          <Box sx={{ display: "flex", alignItems: "center", gap: 1, mt: 1, flexWrap: "wrap" }}>
            {PRIORITY_COLOR[wo.priority] && <PriorityText priority={wo.priority} />}
            <Typography variant="caption" sx={{ color: "text.secondary" }}>
              Created {fmtDate(wo.created_at)}
              {wo.due_date ? ` · needed by ${fmtDay(wo.due_date)}` : ""}
              {wo.external_id ? ` · ${wo.external_id}` : ""}
            </Typography>
          </Box>
        </Paper>
      ))}
    </Stack>
  );
}

export default function WorkOrdersPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const phone = useMediaQuery((t) => t.breakpoints.down("md"));
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const [submitted, setSubmitted] = useState([]);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [siteId, setSiteId] = useState("all");
  const [shown, setShown] = useState(PAGE);

  const load = useCallback(() => {
    api
      .get("/work-orders")
      .then(({ data: d }) => {
        setData(d);
        setError("");
      })
      .catch((e) => setError(errorMessage(e, "Couldn't load your work orders.")));
  }, []);
  useEffect(load, [load]);
  useEffect(() => setShown(PAGE), [search, status, siteId]);

  const rows = data?.work_orders ?? [];
  const sites = useMemo(() => {
    const m = new Map();
    rows.forEach((w) => w.site?.id && m.set(w.site.id, w.site.name ?? `Site ${w.site.id}`));
    return [...m].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  }, [rows]);
  // Only statuses that some work order actually has.
  const statuses = useMemo(() => (data?.statuses ?? []).filter((s) => rows.some((w) => w.status?.label === s.label)), [data, rows]);
  const filtered = useMemo(
    () =>
      rows.filter(
        (w) =>
          (status === "all" || (status === "approval" ? w.approvals_waiting > 0 : w.status?.label === status)) && (siteId === "all" || w.site?.id === siteId) && matchesSearch(w, search),
      ),
    [rows, status, siteId, search],
  );
  const isFiltered = search.trim() !== "" || status !== "all" || siteId !== "all";
  const openWo = (wo) => navigate(`/work-orders/${wo.id}`);

  const scope =
    user?.site_count == null ? "all of your sites" : `your ${user.site_count} site${user.site_count === 1 ? "" : "s"}`;

  return (
    <>
      <PageHeader
        title="Work orders"
        subtitle={`Requests for ${scope}.`}
        actions={
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setOpen(true)}>
            Create work order
          </Button>
        }
      />

      {submitted.map((wo) => (
        <Alert
          key={wo.id}
          severity="success"
          sx={{ mb: 2 }}
          onClose={() => setSubmitted((xs) => xs.filter((x) => x.id !== wo.id))}
          action={
            <Button color="inherit" size="small" onClick={() => openWo(wo)}>
              Open
            </Button>
          }
        >
          Request <strong>{wo.work_order_number}</strong> sent. Our team will review it and be in touch.
        </Alert>
      ))}

      {error && (
        <Alert severity="error" sx={{ mb: 2 }} action={<Button color="inherit" size="small" onClick={load}>Retry</Button>}>
          {error}
        </Alert>
      )}

      {!data && !error ? (
        <Stack spacing={1}>
          <Skeleton variant="rounded" height={56} />
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} variant="rounded" height={phone ? 110 : 52} />
          ))}
        </Stack>
      ) : data && rows.length === 0 ? (
        <EmptyState onCreate={() => setOpen(true)} />
      ) : data ? (
        <>
          <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5} sx={{ mb: 2 }}>
            <TextField
              size="small"
              placeholder="Search number, site, reference…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              sx={{ flex: 1, maxWidth: { sm: 380 } }}
              slotProps={{ input: { startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> } }}
            />
            <TextField select size="small" label="Status" value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 180 }}>
              <MenuItem value="all">All statuses</MenuItem>
              {rows.some((w) => w.approvals_waiting > 0) && <MenuItem value="approval">Approval needed</MenuItem>}
              {statuses.map((s) => (
                <MenuItem key={s.label} value={s.label}>
                  {s.label}
                </MenuItem>
              ))}
            </TextField>
            {sites.length > 1 && (
              <TextField select size="small" label="Site" value={siteId} onChange={(e) => setSiteId(e.target.value)} sx={{ minWidth: 180 }}>
                <MenuItem value="all">All sites</MenuItem>
                {sites.map((s) => (
                  <MenuItem key={s.id} value={s.id}>
                    {s.name}
                  </MenuItem>
                ))}
              </TextField>
            )}
          </Stack>

          {filtered.length === 0 ? (
            <EmptyState filtered />
          ) : phone ? (
            <WorkOrderCards rows={filtered.slice(0, shown)} onOpen={openWo} />
          ) : (
            <WorkOrderTable rows={filtered.slice(0, shown)} onOpen={openWo} />
          )}

          <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", mt: 1.5, gap: 2, flexWrap: "wrap" }}>
            <Typography variant="caption" sx={{ color: "text.secondary" }}>
              {filtered.length === rows.length
                ? `${rows.length} work order${rows.length === 1 ? "" : "s"}`
                : `${filtered.length} of ${rows.length} work orders`}
              {data.truncated ? " (your newest 1,000)" : ""}
            </Typography>
            {filtered.length > shown && (
              <Button size="small" onClick={() => setShown((n) => n + PAGE)}>
                Show more
              </Button>
            )}
          </Box>
        </>
      ) : null}

      <SubmitWorkOrderDialog
        open={open}
        onClose={() => setOpen(false)}
        onSubmitted={(wo) => {
          setSubmitted((xs) => [wo, ...xs]);
          load();
        }}
      />
    </>
  );
}
