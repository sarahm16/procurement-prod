// src/pages/Sites/SitesPage.jsx — every site this login can see: address,
// the site's main contact, and how many work orders are open there. Open one
// for its services, contacts and work order history.
//
// A table on a computer, cards on a phone.
import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Alert,
  Box,
  Button,
  Chip,
  InputAdornment,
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
import PlaceOutlinedIcon from "@mui/icons-material/PlaceOutlined";
import SearchIcon from "@mui/icons-material/Search";
import { PageHeader, errorMessage } from "@sarlacc/portal";
import api from "../../api";
import { cityState, fmtDate, fullAddress } from "../WorkOrders/workOrderFormat";

const OpenCount = ({ site }) => (
  <Stack direction="row" spacing={0.75} useFlexGap sx={{ alignItems: "center", flexWrap: "wrap" }}>
    {site.open_work_orders > 0 ? (
      <Chip size="small" color="info" label={`${site.open_work_orders} open`} sx={{ fontWeight: 600 }} />
    ) : (
      <Typography variant="body2" sx={{ color: "text.secondary" }}>
        None open
      </Typography>
    )}
    {site.approvals_waiting > 0 && <Chip size="small" variant="outlined" color="warning" label="Approval needed" sx={{ fontWeight: 700, borderWidth: 2 }} />}
  </Stack>
);

const matches = (s, q) => {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = [s.name, s.address, s.city, s.state, s.zipcode, s.contact?.name].filter(Boolean).join(" ").toLowerCase();
  return words.every((w) => hay.includes(w));
};

export default function SitesPage() {
  const navigate = useNavigate();
  const phone = useMediaQuery((t) => t.breakpoints.down("md"));
  const [sites, setSites] = useState(null);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");

  const load = useCallback(() => {
    api
      .get("/sites")
      .then(({ data }) => {
        setSites(data.sites);
        setError("");
      })
      .catch((e) => setError(errorMessage(e, "Couldn't load your sites.")));
  }, []);
  useEffect(load, [load]);

  const shown = useMemo(() => (sites ?? []).filter((s) => matches(s, search)), [sites, search]);
  const open = (s) => navigate(`/sites/${s.id}`);

  return (
    <>
      <PageHeader title="Sites" subtitle="Your locations and the services at each." />

      {error && (
        <Alert severity="error" sx={{ mb: 2 }} action={<Button color="inherit" size="small" onClick={load}>Retry</Button>}>
          {error}
        </Alert>
      )}

      {!sites && !error ? (
        <Stack spacing={1}>
          <Skeleton variant="rounded" height={40} width={360} />
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} variant="rounded" height={phone ? 96 : 56} />
          ))}
        </Stack>
      ) : sites && sites.length === 0 ? (
        <Paper variant="outlined" sx={{ py: 8, px: 3, textAlign: "center" }}>
          <PlaceOutlinedIcon sx={{ fontSize: 44, color: "text.disabled" }} />
          <Typography sx={{ fontWeight: 700, mt: 1 }}>No sites yet</Typography>
          <Typography variant="body2" sx={{ color: "text.secondary", mt: 0.5 }}>
            Your login doesn't have any sites. Ask your NFC account manager to add them.
          </Typography>
        </Paper>
      ) : sites ? (
        <>
          {sites.length > 5 && (
            <TextField
              size="small"
              placeholder="Search name, address, city…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              sx={{ mb: 2, width: { xs: "100%", sm: 380 } }}
              slotProps={{ input: { startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> } }}
            />
          )}

          {shown.length === 0 ? (
            <Paper variant="outlined" sx={{ py: 6, textAlign: "center" }}>
              <Typography sx={{ fontWeight: 700 }}>No sites match</Typography>
              <Typography variant="body2" sx={{ color: "text.secondary" }}>
                Try a different search.
              </Typography>
            </Paper>
          ) : phone ? (
            <Stack spacing={1.25}>
              {shown.map((s) => (
                <Paper key={s.id} variant="outlined" onClick={() => open(s)} sx={{ p: 1.75, cursor: "pointer", "&:active": { bgcolor: "action.hover" } }}>
                  <Typography sx={{ fontWeight: 700 }}>{s.name}</Typography>
                  <Typography variant="body2" sx={{ color: "text.secondary" }}>
                    {fullAddress(s) || cityState(s) || "No address on file"}
                  </Typography>
                  <Box sx={{ mt: 1 }}>
                    <OpenCount site={s} />
                  </Box>
                </Paper>
              ))}
            </Stack>
          ) : (
            <Paper variant="outlined" sx={{ overflowX: "auto" }}>
              <Table size="small" sx={{ minWidth: 820, "& td, & th": { py: 1.25 } }}>
                <TableHead>
                  <TableRow sx={{ "& th": { fontWeight: 700, color: "text.secondary", fontSize: "0.75rem", textTransform: "uppercase", letterSpacing: "0.04em" } }}>
                    <TableCell>Site</TableCell>
                    <TableCell>Address</TableCell>
                    <TableCell>Site contact</TableCell>
                    <TableCell>Work orders</TableCell>
                    <TableCell>Last request</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {shown.map((s) => (
                    <TableRow
                      key={s.id}
                      hover
                      tabIndex={0}
                      onClick={() => open(s)}
                      onKeyDown={(e) => e.key === "Enter" && open(s)}
                      sx={{ cursor: "pointer", "&:last-child td": { border: 0 } }}
                    >
                      <TableCell>
                        <Typography sx={{ fontWeight: 700, fontSize: "0.9rem" }}>{s.name}</Typography>
                      </TableCell>
                      <TableCell>
                        <Typography variant="body2">{s.address ?? "—"}</Typography>
                        <Typography variant="body2" sx={{ color: "text.secondary" }}>
                          {[cityState(s), s.zipcode].filter(Boolean).join(" ")}
                        </Typography>
                      </TableCell>
                      <TableCell>
                        {s.contact ? (
                          <>
                            <Typography variant="body2" sx={{ fontWeight: 600 }}>
                              {s.contact.name}
                            </Typography>
                            <Typography variant="body2" sx={{ color: "text.secondary" }}>
                              {s.contact.phone ?? s.contact.email ?? ""}
                            </Typography>
                          </>
                        ) : (
                          <Typography variant="body2" sx={{ color: "text.disabled" }}>
                            —
                          </Typography>
                        )}
                      </TableCell>
                      <TableCell>
                        <OpenCount site={s} />
                        <Typography variant="caption" sx={{ color: "text.secondary" }}>
                          {s.total_work_orders} total
                        </Typography>
                      </TableCell>
                      <TableCell>
                        <Typography variant="body2">{s.last_work_order_at ? fmtDate(s.last_work_order_at) : "—"}</Typography>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Paper>
          )}
          <Typography variant="caption" sx={{ color: "text.secondary", display: "block", mt: 1.5 }}>
            {shown.length === sites.length ? `${sites.length} site${sites.length === 1 ? "" : "s"}` : `${shown.length} of ${sites.length} sites`}
          </Typography>
        </>
      ) : null}
    </>
  );
}
