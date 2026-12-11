// src/pages/WorkOrder/WorkOrderPage.jsx — one work order, laid out like the
// old portal: Details, Check In, Equipment (program work orders with units),
// Check Out, Messages.
//   computer   a sidebar with the work order's summary and the four sections
//   phone      a header with the number, due date and status, and the four
//              sections as tabs along the bottom
// The section is in the address (?tab=checkout), so refresh and Back keep it.
import { useCallback, useEffect, useState } from "react";
import { Link as RouterLink, useParams, useSearchParams } from "react-router-dom";
import {
  Alert,
  BottomNavigation,
  BottomNavigationAction,
  Box,
  Button,
  Chip,
  CircularProgress,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Paper,
  Typography,
  useMediaQuery,
} from "@mui/material";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import ReceiptLongOutlinedIcon from "@mui/icons-material/ReceiptLongOutlined";
import HowToRegOutlinedIcon from "@mui/icons-material/HowToRegOutlined";
import ExitToAppIcon from "@mui/icons-material/ExitToApp";
import ForumOutlinedIcon from "@mui/icons-material/ForumOutlined";
import Inventory2OutlinedIcon from "@mui/icons-material/Inventory2Outlined";
import EventOutlinedIcon from "@mui/icons-material/EventOutlined";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import { errorMessage } from "@sarlacc/portal";
import api from "../../api";
import { fmtDate, isOverdue, statusColor } from "../WorkOrders/workOrderHelpers";
import CheckInTab from "./CheckInTab";
import CheckOutTab from "./CheckOutTab";
import DetailsTab from "./DetailsTab";
import MessagesTab from "./MessagesTab";
import EquipmentTab from "./equipment/EquipmentTab";

const ALL_SECTIONS = [
  { value: "details", label: "Details", icon: ReceiptLongOutlinedIcon },
  { value: "checkin", label: "Check In", icon: HowToRegOutlinedIcon },
  { value: "equipment", label: "Equipment", icon: Inventory2OutlinedIcon, equipmentOnly: true },
  { value: "checkout", label: "Check Out", icon: ExitToAppIcon },
  { value: "messages", label: "Messages", icon: ForumOutlinedIcon },
];
/** Equipment only shows on program work orders that track units. */
const hasEquipment = (wo) => Boolean(wo?.program?.equipment_type);
const sectionsFor = (wo) => ALL_SECTIONS.filter((s) => !s.equipmentOnly || hasEquipment(wo));
const SIDEBAR = 272;

/** Which sections are finished, for the ticks in the sidebar and tabs. */
const doneFor = (wo) => ({
  checkin: Boolean(wo.visit?.checked_in_at),
  checkout: Boolean(wo.visit?.checked_out),
  equipment: wo.program?.units > 0 && wo.program.units_done === wo.program.units,
});

export default function WorkOrderPage() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const desktop = useMediaQuery((t) => t.breakpoints.up("md"));
  const [wo, setWo] = useState(null);
  const [error, setError] = useState("");
  const SECTIONS = sectionsFor(wo);
  const tab = SECTIONS.some((s) => s.value === params.get("tab")) ? params.get("tab") : "details";

  const load = useCallback(async () => {
    setError("");
    try {
      const { data } = await api.get(`/work-orders/${id}`);
      setWo(data);
    } catch (e) {
      setError(errorMessage(e, "Couldn't load this work order."));
    }
  }, [id]);
  useEffect(() => {
    setWo(null);
    load();
  }, [load]);

  const goTo = (value) => {
    setParams(value === "details" ? {} : { tab: value }, { replace: true });
    window.scrollTo({ top: 0 });
  };

  if (error && !wo) {
    return (
      <Box sx={{ maxWidth: 640 }}>
        <Button component={RouterLink} to="/" startIcon={<ArrowBackIcon />} sx={{ mb: 2, color: "text.secondary" }}>
          Work orders
        </Button>
        <Alert severity="error" action={<Button onClick={load}>Retry</Button>}>
          {error}
        </Alert>
      </Box>
    );
  }
  if (!wo) {
    return (
      <Box sx={{ py: 10, display: "flex", justifyContent: "center" }}>
        <CircularProgress size={28} />
      </Box>
    );
  }

  const done = doneFor(wo);
  const late = isOverdue(wo);
  const content = (
    <>
      {tab === "details" && <DetailsTab wo={wo} goTo={goTo} />}
      {tab === "checkin" && <CheckInTab wo={wo} onChange={setWo} />}
      {tab === "equipment" && <EquipmentTab wo={wo} onUnitsChange={load} />}
      {tab === "checkout" && <CheckOutTab wo={wo} onChange={setWo} goTo={goTo} />}
      {tab === "messages" && <MessagesTab wo={wo} />}
    </>
  );
  const title = <title>{`${wo.work_order_number} · Vendor Portal`}</title>;

  if (desktop) {
    return (
      <Box sx={{ display: "flex", gap: 3, alignItems: "flex-start" }}>
        {title}
        <Paper variant="outlined" component="nav" sx={{ width: SIDEBAR, flexShrink: 0, position: "sticky", top: 88 }}>
          <Box sx={{ p: 2, pb: 0 }}>
            <Button component={RouterLink} to="/" size="small" startIcon={<ArrowBackIcon />} sx={{ ml: -0.5, color: "text.secondary" }}>
              Work orders
            </Button>
          </Box>
          <Box sx={{ px: 2.5, pt: 1.5, pb: 2 }}>
            <Typography variant="overline" sx={{ color: "text.secondary", fontWeight: 700, lineHeight: 1.5 }}>
              Work order
            </Typography>
            <Typography variant="h6" sx={{ fontWeight: 700, lineHeight: 1.2 }}>
              {wo.work_order_number}
            </Typography>
            {wo.service && (
              <Typography variant="body2" sx={{ color: "text.secondary", mt: 0.25 }}>
                {wo.service}
              </Typography>
            )}
            <Typography variant="body2" sx={{ color: "text.secondary" }}>
              {[wo.site?.client, wo.site?.name].filter(Boolean).join(" · ")}
            </Typography>
            <Box sx={{ display: "flex", gap: 0.75, flexWrap: "wrap", mt: 1.5 }}>
              <Chip size="small" label={wo.status} color={statusColor(wo.status)} sx={{ fontWeight: 600 }} />
              {wo.reopened && <Chip size="small" label="Reopened" color="error" variant="outlined" />}
            </Box>
            <Box sx={{ display: "flex", alignItems: "center", gap: 0.75, mt: 1.25, color: late ? "error.main" : "text.secondary" }}>
              <EventOutlinedIcon fontSize="small" />
              <Typography variant="body2" sx={{ fontWeight: late ? 700 : 400 }}>
                Due {fmtDate(wo.due_date)}
                {late ? " · past due" : ""}
              </Typography>
            </Box>
          </Box>
          <List sx={{ px: 1.25, pb: 1.5, borderTop: 1, borderColor: "divider", pt: 1.25 }}>
            {SECTIONS.map((s) => {
              const Icon = s.icon;
              const selected = tab === s.value;
              return (
                <ListItemButton
                  key={s.value}
                  selected={selected}
                  onClick={() => goTo(s.value)}
                  sx={{
                    borderRadius: 2,
                    mb: 0.5,
                    "&.Mui-selected, &.Mui-selected:hover": { bgcolor: "primary.main", color: "primary.contrastText" },
                    "&.Mui-selected .MuiListItemIcon-root": { color: "primary.contrastText" },
                  }}
                >
                  <ListItemIcon sx={{ minWidth: 38 }}>
                    <Icon />
                  </ListItemIcon>
                  <ListItemText primary={s.label} slotProps={{ primary: { sx: { fontWeight: selected ? 700 : 500 } } }} />
                  {done[s.value] && <CheckCircleIcon sx={{ fontSize: 18, color: selected ? "inherit" : "success.main" }} />}
                </ListItemButton>
              );
            })}
          </List>
        </Paper>
        <Box sx={{ flex: 1, minWidth: 0, maxWidth: 960 }}>{content}</Box>
      </Box>
    );
  }

  // Phone
  return (
    <Box sx={{ pb: 10 }}>
      {title}
      <Button component={RouterLink} to="/" size="small" startIcon={<ArrowBackIcon />} sx={{ ml: -1, color: "text.secondary" }}>
        Work orders
      </Button>
      <Box sx={{ display: "flex", alignItems: "flex-start", gap: 1, mt: 0.5, mb: 2 }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontWeight: 800, fontSize: "1.35rem", lineHeight: 1.2 }}>{wo.work_order_number}</Typography>
          <Typography variant="body2" sx={{ color: "text.secondary" }} noWrap>
            {wo.service ?? wo.type}
          </Typography>
          <Typography variant="body2" sx={{ color: late ? "error.main" : "text.secondary", fontWeight: late ? 700 : 400 }}>
            Due {fmtDate(wo.due_date)}
            {late ? " · past due" : ""}
          </Typography>
        </Box>
        <Chip label={wo.status} color={statusColor(wo.status)} sx={{ fontWeight: 600 }} />
      </Box>
      {content}
      <Paper
        elevation={8}
        sx={{ position: "fixed", left: 0, right: 0, bottom: 0, zIndex: (t) => t.zIndex.appBar, pb: "env(safe-area-inset-bottom)" }}
      >
        <BottomNavigation showLabels value={tab} onChange={(_, v) => goTo(v)}>
          {SECTIONS.map((s) => {
            const Icon = s.icon;
            return (
              <BottomNavigationAction
                key={s.value}
                value={s.value}
                label={s.label}
                icon={
                  done[s.value] ? (
                    <Box sx={{ position: "relative", display: "inline-flex" }}>
                      <Icon />
                      <CheckCircleIcon
                        sx={{ position: "absolute", right: -8, top: -4, fontSize: 14, color: "success.main", bgcolor: "background.paper", borderRadius: "50%" }}
                      />
                    </Box>
                  ) : (
                    <Icon />
                  )
                }
              />
            );
          })}
        </BottomNavigation>
      </Paper>
    </Box>
  );
}
