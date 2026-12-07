// components/ProgramWorkOrders/ProgramPicker.jsx
//
// The Program dropdown on the New Work Order form. It only appears when the
// chosen site's client has programs. Picking one makes it a program work
// order (PM, hourly…); "None" keeps it a standard one.
//
//   <ProgramPicker
//     siteId={form.site_id}
//     value={form.program_id}
//     onChange={(program) => setForm((f) => ({
//       ...f,
//       program_id: program?.id ?? "",
//       // Fill the scope from the program if nothing's typed yet.
//       scope_of_work: f.scope_of_work || program?.scope_of_work || "",
//     }))}
//   />
//
// Then send program_id with the POST /api/workorders body.
import { useEffect, useState } from "react";
import axios from "axios";
import { Box, MenuItem, TextField, Typography } from "@mui/material";

export default function ProgramPicker({ siteId, value, onChange, size, sx }) {
  const [programs, setPrograms] = useState([]);

  useEffect(() => {
    let live = true;
    if (!siteId) {
      setPrograms([]);
      return undefined;
    }
    axios
      .get("/api/program-work-orders/programs", { params: { site_id: siteId } })
      .then(({ data }) => {
        if (!live) return;
        setPrograms(data);
        // A program from another client doesn't fit the new site.
        if (value && !data.some((p) => p.id === Number(value))) onChange?.(null);
      })
      .catch(() => live && setPrograms([]));
    return () => {
      live = false;
    };
  }, [siteId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!programs.length) return null;

  return (
    <TextField
      select
      fullWidth
      size={size}
      label="Program"
      value={value ?? ""}
      onChange={(e) => onChange?.(programs.find((p) => p.id === Number(e.target.value)) ?? null)}
      helperText="For PM, hourly and other work billed by quantity. Leave as None for a standard work order."
      SelectProps={{ displayEmpty: true, renderValue: (v) => programs.find((p) => p.id === Number(v))?.name ?? "None" }}
      InputLabelProps={{ shrink: true }}
      sx={sx}
    >
      <MenuItem value="">None</MenuItem>
      {programs.map((p) => (
        <MenuItem key={p.id} value={p.id}>
          <Box>
            <Typography variant="body2">{p.name}</Typography>
            <Typography variant="caption" sx={{ color: "text.secondary" }}>
              {[p.category, p.uses_equipment ? (p.equipment_type ? `${p.equipment_type}s` : "Equipment") : "Hours logged by ops", `${p.line_count} line${p.line_count === 1 ? "" : "s"}`]
                .filter(Boolean)
                .join(" · ")}
            </Typography>
          </Box>
        </MenuItem>
      ))}
    </TextField>
  );
}
