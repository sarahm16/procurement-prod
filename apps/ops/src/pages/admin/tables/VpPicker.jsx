// pages/admin/tables/VpPicker.jsx — an employee picker for a VP, with a
// saving / saved / former-employee indicator beside it.
import { useMemo } from "react";
import Autocomplete from "@mui/material/Autocomplete";
import Box from "@mui/material/Box";
import CircularProgress from "@mui/material/CircularProgress";
import TextField from "@mui/material/TextField";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import CheckIcon from "@mui/icons-material/Check";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";

/** Employee picker. `value` is an employee object or null. */
export default function VpPicker({ employees, value, onChange, placeholder, saving, saved, width = 280, label }) {
  // A former employee still assigned shows as the value, but can't be picked.
  const options = useMemo(() => {
    const active = employees.filter((e) => !e.terminated);
    return value && value.terminated ? [value, ...active] : active;
  }, [employees, value]);
  return (
    <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
      <Autocomplete
        size="small"
        sx={{ width }}
        options={options}
        value={value}
        onChange={(_, v) => onChange(v)}
        getOptionLabel={(e) => e?.name ?? ""}
        getOptionDisabled={(e) => Boolean(e.terminated)}
        isOptionEqualToValue={(a, b) => a.id === b.id}
        disabled={saving}
        renderOption={(props, e) => {
          const { key, ...rest } = props;
          return (
            <Box component="li" key={key} {...rest}>
              <Box sx={{ minWidth: 0 }}>
                <Typography sx={{ fontSize: "0.85rem" }}>{e.name}</Typography>
                <Typography sx={{ fontSize: "0.72rem", color: "text.secondary" }}>{e.email}</Typography>
              </Box>
            </Box>
          );
        }}
        renderInput={(params) => <TextField {...params} label={label} placeholder={placeholder} />}
      />
      <Box sx={{ width: 22, display: "flex", justifyContent: "center" }}>
        {saving ? (
          <CircularProgress size={16} />
        ) : saved ? (
          <CheckIcon sx={{ fontSize: 18, color: "success.main" }} />
        ) : value?.terminated ? (
          <Tooltip title={`${value.name} is a former employee. Exhibits use the default VP until you pick someone else.`}>
            <WarningAmberIcon sx={{ fontSize: 18, color: "warning.main" }} />
          </Tooltip>
        ) : null}
      </Box>
    </Box>
  );
}
