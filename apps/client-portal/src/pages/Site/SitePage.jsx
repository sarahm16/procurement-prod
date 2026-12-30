// src/pages/Site/SitePage.jsx — one site: where it is, who to ask for, the
// services we provide there, and every work order at it. "Create work order"
// starts a request with this site already picked.
//
//   /sites/:id
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link as RouterLink, useNavigate, useParams } from "react-router-dom";
import {
  Alert,
  Box,
  Button,
  Chip,
  Link,
  MenuItem,
  Paper,
  Skeleton,
  Stack,
  TextField,
  Typography,
  useMediaQuery,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import AssignmentOutlinedIcon from "@mui/icons-material/AssignmentOutlined";
import ConstructionOutlinedIcon from "@mui/icons-material/ConstructionOutlined";
import ContactPhoneOutlinedIcon from "@mui/icons-material/ContactPhoneOutlined";
import LocationOnIcon from "@mui/icons-material/LocationOn";
import { errorMessage } from "@sarlacc/portal";
import api from "../../api";
import SubmitWorkOrderDialog from "../WorkOrders/SubmitWorkOrderDialog";
import { WorkOrderCards, WorkOrderTable } from "../WorkOrders/WorkOrdersPage";
import { cityState, fmtDate, fullAddress } from "../WorkOrders/workOrderFormat";

const Card = ({ icon: Icon, color, title, action, children }) => (
  <Paper variant="outlined" sx={{ borderRadius: 2, overflow: "hidden" }}>
    <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, px: 2.5, py: 1.75, borderBottom: 1, borderColor: "divider" }}>
      <Icon sx={{ color, fontSize: 24 }} />
      <Typography sx={{ fontWeight: 700, fontSize: "1.1rem", flex: 1 }}>{title}</Typography>
      {action}
    </Box>
    <Box sx={{ p: 2.5 }}>{children}</Box>
  </Paper>
);

function WorkOrdersCard({ site, onCreate }) {
  const navigate = useNavigate();
  const phone = useMediaQuery((t) => t.breakpoints.down("md"));
  // Open ones first; if nothing's open, the history.
  const [show, setShow] = useState(site.open_work_orders > 0 ? "open" : "all");
  const rows = useMemo(() => {
    const open = (w) => !["Completed", "Cancelled"].includes(w.status?.label);
    return show === "open" ? site.work_orders.filter(open) : site.work_orders;
  }, [site, show]);
  return (
    <Card
      icon={AssignmentOutlinedIcon}
      color="primary.main"
      title="Work Orders"
      action={
        <Button size="small" variant="contained" startIcon={<AddIcon />} onClick={onCreate}>
          Create work order
        </Button>
      }
    >
      {site.work_orders.length === 0 ? (
        <Typography variant="body2" sx={{ color: "text.secondary" }}>
          No work orders at this site yet.
        </Typography>
      ) : (
        <>
          <TextField select size="small" value={show} onChange={(e) => setShow(e.target.value)} sx={{ mb: 1.5, minWidth: 200 }}>
            <MenuItem value="open">Open ({site.open_work_orders})</MenuItem>
            <MenuItem value="all">All ({site.work_orders.length})</MenuItem>
          </TextField>
          {rows.length === 0 ? (
            <Typography variant="body2" sx={{ color: "text.secondary" }}>
              Nothing open right now.{" "}
              <Link component="button" type="button" onClick={() => setShow("all")} sx={{ verticalAlign: "baseline" }}>
                See all work orders
              </Link>
            </Typography>
          ) : phone ? (
            <WorkOrderCards rows={rows} onOpen={(w) => navigate(`/work-orders/${w.id}`)} />
          ) : (
            <WorkOrderTable rows={rows} hideSite onOpen={(w) => navigate(`/work-orders/${w.id}`)} />
          )}
        </>
      )}
    </Card>
  );
}

export default function SitePage() {
  const { id } = useParams();
  const [site, setSite] = useState(null);
  const [error, setError] = useState("");
  const [notFound, setNotFound] = useState(false);
  const [creating, setCreating] = useState(false);

  const load = useCallback(() => {
    setError("");
    api
      .get(`/sites/${id}`)
      .then(({ data }) => setSite(data))
      .catch((e) => {
        if (e?.response?.status === 404) setNotFound(true);
        else setError(errorMessage(e, "Couldn't load this site."));
      });
  }, [id]);
  useEffect(load, [load]);

  const back = (
    <Button component={RouterLink} to="/sites" startIcon={<ArrowBackIcon />} size="small" sx={{ mb: 1, ml: -0.5 }}>
      Sites
    </Button>
  );
  if (notFound) {
    return (
      <>
        {back}
        <Alert severity="info">This site doesn't exist, or your login can't see it.</Alert>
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
  if (!site) {
    return (
      <>
        {back}
        <Skeleton variant="text" width={280} height={48} />
        <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", lg: "minmax(0,1fr) minmax(0,2fr)" }, gap: 2.5, mt: 2 }}>
          <Skeleton variant="rounded" height={360} />
          <Skeleton variant="rounded" height={360} />
        </Box>
      </>
    );
  }

  const address = fullAddress(site);
  const mapUrl = address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}` : null;

  return (
    <>
      {back}
      <Typography variant="h4" component="h1" sx={{ fontWeight: 800, fontSize: { xs: "1.6rem", md: "2.1rem" } }}>
        {site.name}
      </Typography>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap", mt: 1, mb: 3 }}>
        {cityState(site) && <Chip icon={<LocationOnIcon />} label={cityState(site)} variant="outlined" color="primary" size="small" sx={{ fontWeight: 600 }} />}
        <Chip
          size="small"
          color={site.open_work_orders ? "info" : "default"}
          variant={site.open_work_orders ? "filled" : "outlined"}
          label={`${site.open_work_orders} open work order${site.open_work_orders === 1 ? "" : "s"}`}
          sx={{ fontWeight: 600 }}
        />
      </Box>

      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", lg: "minmax(0,1fr) minmax(0,2fr)" }, gap: 2.5, alignItems: "start" }}>
        <Stack spacing={2.5}>
          <Card icon={LocationOnIcon} color="success.main" title="Site Information">
            <Typography variant="caption" sx={{ fontWeight: 700, color: "text.secondary" }}>
              Address
            </Typography>
            {mapUrl ? (
              <Link href={mapUrl} target="_blank" rel="noopener" underline="hover" sx={{ display: "block", fontWeight: 600 }}>
                {address}
              </Link>
            ) : (
              <Typography sx={{ color: "text.secondary" }}>No address on file</Typography>
            )}
          </Card>

          <Card icon={ContactPhoneOutlinedIcon} color="#8e24aa" title="Site Contacts">
            {site.contacts.length === 0 ? (
              <Typography variant="body2" sx={{ color: "text.secondary" }}>
                No contacts on file for this site. Send us a note on any work order if you'd like one added.
              </Typography>
            ) : (
              <Stack spacing={1.5}>
                {site.contacts.map((c) => (
                  <Box key={c.id} sx={{ pb: 1.5, borderBottom: 1, borderColor: "divider", "&:last-child": { border: 0, pb: 0 } }}>
                    <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
                      <Typography sx={{ fontWeight: 700 }}>{c.name}</Typography>
                      {c.role && <Chip size="small" label={c.role} variant={c.primary ? "filled" : "outlined"} color={c.primary ? "primary" : "default"} sx={{ height: 20, fontSize: "0.7rem" }} />}
                    </Box>
                    {c.email && (
                      <Link href={`mailto:${c.email}`} underline="hover" variant="body2" sx={{ display: "block" }}>
                        {c.email}
                      </Link>
                    )}
                    {c.phone && (
                      <Link href={`tel:${c.phone}`} underline="hover" variant="body2" color="text.secondary" sx={{ display: "block" }}>
                        {c.phone}
                      </Link>
                    )}
                  </Box>
                ))}
              </Stack>
            )}
          </Card>

          <Card icon={ConstructionOutlinedIcon} color="warning.main" title="Services">
            {site.services.length === 0 ? (
              <Typography variant="body2" sx={{ color: "text.secondary" }}>
                No recurring services at this site. You can still request work anytime.
              </Typography>
            ) : (
              <Stack spacing={1}>
                {site.services.map((s) => (
                  <Box key={s.name} sx={{ display: "flex", alignItems: "center", gap: 1 }}>
                    <Typography sx={{ fontWeight: 600, flex: 1 }}>{s.name}</Typography>
                    {s.status === "upcoming" ? (
                      <Chip size="small" variant="outlined" color="info" label={`Starts ${fmtDate(s.since)}`} />
                    ) : (
                      <Chip size="small" color="success" label="Active" />
                    )}
                  </Box>
                ))}
              </Stack>
            )}
          </Card>
        </Stack>

        <WorkOrdersCard site={site} onCreate={() => setCreating(true)} />
      </Box>

      <SubmitWorkOrderDialog
        open={creating}
        siteId={site.id}
        onClose={() => setCreating(false)}
        onSubmitted={() => load()}
      />
    </>
  );
}
