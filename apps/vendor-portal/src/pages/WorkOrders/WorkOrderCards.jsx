// src/pages/WorkOrders/WorkOrderCards.jsx — the phone list, like the old
// portal: three count tiles (Upcoming, In Progress, Completed), All /
// Upcoming / In Progress / Completed buttons, a search box, and a card per
// work order with the due date in a calendar block.
import { useMemo } from "react";
import { useNavigate } from "react-router-dom";
import {
  Box,
  ButtonBase,
  Card,
  CardActionArea,
  Chip,
  IconButton,
  InputAdornment,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
  alpha,
} from "@mui/material";
import CalendarMonthOutlinedIcon from "@mui/icons-material/CalendarMonthOutlined";
import AutorenewIcon from "@mui/icons-material/Autorenew";
import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutline";
import SearchIcon from "@mui/icons-material/Search";
import ClearIcon from "@mui/icons-material/Clear";
import PlaceOutlinedIcon from "@mui/icons-material/PlaceOutlined";
import { cityState, dueParts, isOverdue, matches, statusColor, useSessionState } from "./workOrderHelpers";

const TILES = [
  { status: "Upcoming", label: "Upcoming", icon: CalendarMonthOutlinedIcon },
  { status: "In Progress", label: "In Progress", icon: AutorenewIcon },
  { status: "Completed", label: "Completed", icon: CheckCircleOutlineIcon },
];

function CountTile({ tile, count, selected, onClick }) {
  const Icon = tile.icon;
  const color = statusColor(tile.status);
  return (
    <ButtonBase
      onClick={onClick}
      aria-pressed={selected}
      sx={(t) => ({
        flex: 1,
        flexDirection: "column",
        alignItems: "flex-start",
        p: 1.5,
        borderRadius: 2,
        bgcolor: "background.paper",
        border: 2,
        borderColor: selected ? `${color}.main` : "transparent",
        boxShadow: selected ? "none" : t.shadows[1],
        textAlign: "left",
      })}
    >
      <Icon sx={{ color: `${color}.main`, fontSize: 22, mb: 0.5 }} />
      <Typography sx={{ fontSize: "1.6rem", fontWeight: 700, lineHeight: 1.1 }}>{count}</Typography>
      <Typography variant="caption" sx={{ color: "text.secondary", fontWeight: 600 }}>
        {tile.label}
      </Typography>
    </ButtonBase>
  );
}

function WorkOrderCard({ wo }) {
  const navigate = useNavigate();
  const due = dueParts(wo.due_date);
  const color = statusColor(wo.status);
  const late = isOverdue(wo);
  return (
    <Card
      variant="outlined"
      sx={(t) => ({
        borderLeft: 4,
        borderLeftColor: color === "default" ? t.palette.grey[400] : t.palette[color].main,
      })}
    >
      <CardActionArea onClick={() => navigate(`/work-orders/${wo.id}`)} sx={{ p: 1.25, display: "flex", alignItems: "stretch", gap: 1.5 }}>
        <Box
          sx={(t) => ({
            width: 64,
            flexShrink: 0,
            borderRadius: 1.5,
            py: 0.75,
            textAlign: "center",
            bgcolor: late ? alpha(t.palette.error.main, 0.1) : "action.hover",
            color: late ? "error.main" : "text.primary",
          })}
        >
          {due ? (
            <>
              <Typography sx={{ fontWeight: 800, fontSize: "0.85rem", lineHeight: 1.2 }}>{due.month}</Typography>
              <Typography sx={{ fontWeight: 800, fontSize: "1.5rem", lineHeight: 1.1 }}>{due.day}</Typography>
              <Typography sx={{ fontWeight: 700, fontSize: "0.75rem", color: late ? "error.main" : "text.secondary" }}>
                {late ? "PAST DUE" : due.year}
              </Typography>
            </>
          ) : (
            <Typography variant="caption" sx={{ color: "text.secondary" }}>
              No due date
            </Typography>
          )}
        </Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
            <Typography variant="caption" sx={{ color: "text.secondary", fontWeight: 600, flex: 1 }}>
              {wo.work_order_number}
            </Typography>
            <Chip size="small" label={wo.status} color={color} sx={{ height: 22 }} />
          </Box>
          <Typography sx={{ fontWeight: 700, lineHeight: 1.3, mt: 0.25 }} noWrap>
            {wo.service ?? wo.type ?? "Work order"}
          </Typography>
          <Typography variant="body2" sx={{ color: "text.secondary" }} noWrap>
            {[wo.site?.client, wo.site?.name].filter(Boolean).join(" · ")}
          </Typography>
          {cityState(wo.site) && (
            <Typography variant="caption" sx={{ color: "text.secondary", display: "flex", alignItems: "center", gap: 0.25 }} noWrap>
              <PlaceOutlinedIcon sx={{ fontSize: 14 }} />
              {cityState(wo.site)}
            </Typography>
          )}
          {(wo.reopened || wo.program?.units > 0) && (
            <Stack direction="row" spacing={0.75} sx={{ mt: 0.75 }}>
              {wo.reopened && <Chip size="small" label="Reopened" color="error" variant="outlined" sx={{ height: 22 }} />}
              {wo.program?.units > 0 && (
                <Chip size="small" variant="outlined" label={`${wo.program.units_done}/${wo.program.units} units`} sx={{ height: 22 }} />
              )}
            </Stack>
          )}
        </Box>
      </CardActionArea>
    </Card>
  );
}

export default function WorkOrderCards({ rows }) {
  const [tab, setTab] = useSessionState("wo.mobileTab", "Upcoming");
  const [search, setSearch] = useSessionState("wo.mobileSearch", "");

  const counts = useMemo(() => {
    const c = { Upcoming: 0, "In Progress": 0, Completed: 0 };
    for (const w of rows) if (w.status in c) c[w.status] += 1;
    return c;
  }, [rows]);

  // Upcoming soonest first; Completed newest first.
  const list = useMemo(() => {
    const out = rows
      .filter((w) => (tab === "All" ? w.status !== "Cancelled" : w.status === tab))
      .filter((w) => matches(w, search));
    const dir = tab === "Completed" ? -1 : 1;
    return out.sort((a, b) => dir * String(a.due_date ?? "").localeCompare(String(b.due_date ?? "")));
  }, [rows, tab, search]);

  return (
    <Box>
      <Stack direction="row" spacing={1.25} sx={{ mb: 2 }}>
        {TILES.map((t) => (
          <CountTile key={t.status} tile={t} count={counts[t.status]} selected={tab === t.status} onClick={() => setTab(t.status)} />
        ))}
      </Stack>

      <ToggleButtonGroup
        exclusive
        fullWidth
        size="small"
        color="primary"
        value={tab}
        onChange={(_, v) => v && setTab(v)}
        sx={{ mb: 1.5, bgcolor: "background.paper", "& .MuiToggleButton-root": { py: 0.9, fontWeight: 600, textTransform: "none" } }}
      >
        <ToggleButton value="All">All</ToggleButton>
        <ToggleButton value="Upcoming">Upcoming</ToggleButton>
        <ToggleButton value="In Progress">In Progress</ToggleButton>
        <ToggleButton value="Completed">Completed</ToggleButton>
      </ToggleButtonGroup>

      <TextField
        fullWidth
        placeholder="Search work orders…"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        sx={{ mb: 2, bgcolor: "background.paper" }}
        slotProps={{
          input: {
            startAdornment: (
              <InputAdornment position="start">
                <SearchIcon />
              </InputAdornment>
            ),
            endAdornment: search ? (
              <InputAdornment position="end">
                <IconButton edge="end" size="small" aria-label="Clear search" onClick={() => setSearch("")}>
                  <ClearIcon />
                </IconButton>
              </InputAdornment>
            ) : null,
          },
        }}
      />

      {list.length > 0 ? (
        <Stack spacing={1.25}>
          {list.map((w) => (
            <WorkOrderCard key={w.id} wo={w} />
          ))}
        </Stack>
      ) : (
        <Typography variant="body2" sx={{ textAlign: "center", color: "text.secondary", py: 4 }}>
          {rows.length === 0
            ? "No work orders have been sent to you yet."
            : search.trim()
              ? `Nothing matches "${search.trim()}" in ${tab === "All" ? "your work orders" : tab}.`
              : `No ${tab === "All" ? "" : `${tab.toLowerCase()} `}work orders.`}
        </Typography>
      )}
    </Box>
  );
}
