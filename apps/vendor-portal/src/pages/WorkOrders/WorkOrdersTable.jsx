// src/pages/WorkOrders/WorkOrdersTable.jsx — the desktop list, like the old
// portal's grid: search, client and status filters, sortable columns, and a
// row opens the work order.
import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Box,
  Button,
  Chip,
  IconButton,
  InputAdornment,
  MenuItem,
  Paper,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TablePagination,
  TableRow,
  TableSortLabel,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import SearchIcon from "@mui/icons-material/Search";
import ClearIcon from "@mui/icons-material/Clear";
import WarningAmberRoundedIcon from "@mui/icons-material/WarningAmberRounded";
import { cityState, fmtDate, isOverdue, matches, statusColor, useSessionState } from "./workOrderHelpers";

const ALL = "all";
const ACTIVE = "active";
const STATUS_OPTIONS = [
  { value: ACTIVE, label: "Active (hide cancelled)" },
  { value: ALL, label: "All statuses" },
  { value: "Upcoming", label: "Upcoming" },
  { value: "In Progress", label: "In Progress" },
  { value: "Completed", label: "Completed" },
  { value: "Cancelled", label: "Cancelled" },
];

const COLUMNS = [
  { key: "work_order_number", label: "Work order", get: (w) => w.work_order_number },
  { key: "client", label: "Client", get: (w) => w.site?.client ?? "" },
  { key: "site", label: "Site", get: (w) => w.site?.name ?? "" },
  { key: "service", label: "Service", get: (w) => w.service ?? "" },
  { key: "due_date", label: "Complete NLT", get: (w) => w.due_date ?? "" },
  { key: "status", label: "Status", get: (w) => w.status },
];

export default function WorkOrdersTable({ rows }) {
  const navigate = useNavigate();
  const [search, setSearch] = useSessionState("wo.search", "");
  const [client, setClient] = useSessionState("wo.client", ALL);
  const [status, setStatus] = useSessionState("wo.status", ACTIVE);
  const [sort, setSort] = useSessionState("wo.sort", { key: "due_date", dir: "asc" });
  const [page, setPage] = useState(0);
  const [perPage, setPerPage] = useState(50);

  const clients = useMemo(
    () => [...new Set(rows.map((w) => w.site?.client).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [rows],
  );

  const shown = useMemo(() => {
    const col = COLUMNS.find((c) => c.key === sort.key) ?? COLUMNS[4];
    return rows
      .filter((w) => (status === ACTIVE ? w.status !== "Cancelled" : status === ALL || w.status === status))
      .filter((w) => client === ALL || w.site?.client === client)
      .filter((w) => matches(w, search))
      .sort((a, b) => {
        const x = String(col.get(a));
        const y = String(col.get(b));
        const c = x.localeCompare(y, undefined, { numeric: true });
        return sort.dir === "asc" ? c : -c;
      });
  }, [rows, status, client, search, sort]);

  const filtered = search.trim() || client !== ALL || status !== ACTIVE;
  const reset = () => {
    setSearch("");
    setClient(ALL);
    setStatus(ACTIVE);
    setPage(0);
  };
  const sortBy = (key) => setSort((s) => ({ key, dir: s.key === key && s.dir === "asc" ? "desc" : "asc" }));
  const pageRows = shown.slice(page * perPage, page * perPage + perPage);

  return (
    <>
      <Paper
        variant="outlined"
        sx={{ p: 1.5, mb: 2, display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1.5 }}
      >
        <TextField
          size="small"
          placeholder="Search work orders…"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(0);
          }}
          sx={{ flex: "1 1 240px", maxWidth: 380 }}
          slotProps={{
            input: {
              startAdornment: (
                <InputAdornment position="start">
                  <SearchIcon fontSize="small" />
                </InputAdornment>
              ),
              endAdornment: search ? (
                <InputAdornment position="end">
                  <IconButton size="small" edge="end" aria-label="Clear search" onClick={() => setSearch("")}>
                    <ClearIcon fontSize="small" />
                  </IconButton>
                </InputAdornment>
              ) : null,
            },
          }}
        />
        {clients.length > 1 && (
          <TextField
            select
            size="small"
            label="Client"
            value={clients.includes(client) ? client : ALL}
            onChange={(e) => {
              setClient(e.target.value);
              setPage(0);
            }}
            sx={{ width: 220 }}
          >
            <MenuItem value={ALL}>All clients</MenuItem>
            {clients.map((c) => (
              <MenuItem key={c} value={c}>
                {c}
              </MenuItem>
            ))}
          </TextField>
        )}
        <TextField
          select
          size="small"
          label="Status"
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(0);
          }}
          sx={{ width: 220 }}
        >
          {STATUS_OPTIONS.map((o) => (
            <MenuItem key={o.value} value={o.value}>
              {o.label}
            </MenuItem>
          ))}
        </TextField>
        {filtered && (
          <Button size="small" color="inherit" startIcon={<ClearIcon fontSize="small" />} onClick={reset}>
            Reset
          </Button>
        )}
        <Box sx={{ flex: 1 }} />
        <Typography variant="body2" sx={{ color: "text.secondary" }}>
          Showing {shown.length} of {rows.length}
        </Typography>
      </Paper>

      <Paper variant="outlined" sx={{ overflow: "hidden" }}>
        <TableContainer>
          <Table size="small" sx={{ "& td, & th": { py: 1.25 } }}>
            <TableHead>
              <TableRow sx={{ "& th": { fontWeight: 600, bgcolor: "action.hover" } }}>
                {COLUMNS.map((c) => (
                  <TableCell key={c.key} sortDirection={sort.key === c.key ? sort.dir : false}>
                    <TableSortLabel active={sort.key === c.key} direction={sort.key === c.key ? sort.dir : "asc"} onClick={() => sortBy(c.key)}>
                      {c.label}
                    </TableSortLabel>
                  </TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {pageRows.map((w) => {
                const late = isOverdue(w);
                return (
                  <TableRow
                    key={w.id}
                    hover
                    onClick={() => navigate(`/work-orders/${w.id}`)}
                    sx={{ cursor: "pointer", "&:last-child td": { border: 0 } }}
                  >
                    <TableCell sx={{ fontWeight: 600, whiteSpace: "nowrap" }}>{w.work_order_number}</TableCell>
                    <TableCell>{w.site?.client ?? "—"}</TableCell>
                    <TableCell>
                      <Typography variant="body2">{w.site?.name ?? "—"}</Typography>
                      <Typography variant="caption" sx={{ color: "text.secondary" }}>
                        {cityState(w.site)}
                      </Typography>
                    </TableCell>
                    <TableCell>
                      {w.service ?? "—"}
                      {w.program?.units > 0 && (
                        <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>
                          {w.program.units_done} of {w.program.units} units done
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell sx={{ whiteSpace: "nowrap", color: late ? "error.main" : undefined, fontWeight: late ? 600 : undefined }}>
                      {fmtDate(w.due_date)}
                      {late && (
                        <Tooltip title="Past due">
                          <WarningAmberRoundedIcon sx={{ fontSize: 16, ml: 0.5, verticalAlign: "-3px" }} />
                        </Tooltip>
                      )}
                    </TableCell>
                    <TableCell>
                      <Chip size="small" label={w.status} color={statusColor(w.status)} />
                      {w.reopened && <Chip size="small" label="Reopened" color="error" variant="outlined" sx={{ ml: 0.75 }} />}
                    </TableCell>
                  </TableRow>
                );
              })}
              {shown.length === 0 && (
                <TableRow>
                  <TableCell colSpan={COLUMNS.length} sx={{ py: 6, textAlign: "center", color: "text.secondary" }}>
                    {rows.length === 0 ? "No work orders have been sent to you yet." : "No work orders match your filters."}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </TableContainer>
        {shown.length > 25 && (
          <TablePagination
            component="div"
            count={shown.length}
            page={Math.min(page, Math.max(0, Math.ceil(shown.length / perPage) - 1))}
            onPageChange={(_, p) => setPage(p)}
            rowsPerPage={perPage}
            onRowsPerPageChange={(e) => {
              setPerPage(Number(e.target.value));
              setPage(0);
            }}
            rowsPerPageOptions={[25, 50, 100]}
          />
        )}
      </Paper>
    </>
  );
}
