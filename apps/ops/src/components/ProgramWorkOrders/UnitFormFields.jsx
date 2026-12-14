// components/ProgramWorkOrders/UnitFormFields.jsx — one field of a program's
// form as an input, drawn from its definition (services/programs/forms.js):
//   text, textarea, number   typed answers (number shows its unit, e.g. tons)
//   choice                   buttons, each with its help line
//   yesno                    Yes / No
//   check                    a checklist item with its steps; tick when done
// The same inputs the vendor sees in the portal. Photos are in UnitPhotosDialog.
import {
  Box,
  ButtonBase,
  Checkbox,
  InputAdornment,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";

const optionOf = (o) => (typeof o === "string" ? { value: o } : o);

const Label = ({ field, error }) => (
  <Typography sx={{ fontWeight: 600, mb: 0.75, color: error ? "error.main" : "text.primary" }}>
    {field.label}
    {!field.required && (
      <Typography component="span" variant="caption" sx={{ color: "text.secondary", ml: 0.75 }}>
        optional
      </Typography>
    )}
  </Typography>
);

export default function FormField({ field, value, onChange, disabled, error }) {
  const help = error || field.help;
  switch (field.type) {
    case "choice":
      return (
        <Box>
          <Label field={field} error={error} />
          <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "repeat(auto-fit, minmax(150px, 1fr))" }, gap: 1 }}>
            {field.options.map(optionOf).map((o) => {
              const on = value === o.value;
              return (
                <ButtonBase
                  key={o.value}
                  disabled={disabled}
                  onClick={() => onChange(on && !field.required ? null : o.value)}
                  aria-pressed={on}
                  sx={{
                    display: "block",
                    textAlign: "left",
                    p: 1.5,
                    borderRadius: 2,
                    border: 2,
                    borderColor: on ? "primary.main" : "divider",
                    bgcolor: on ? "action.selected" : "background.paper",
                  }}
                >
                  <Typography sx={{ fontWeight: 700 }}>{o.value}</Typography>
                  {o.help && (
                    <Typography variant="body2" sx={{ color: "text.secondary" }}>
                      {o.help}
                    </Typography>
                  )}
                </ButtonBase>
              );
            })}
          </Box>
          {help && (
            <Typography variant="caption" sx={{ color: error ? "error.main" : "text.secondary" }}>
              {help}
            </Typography>
          )}
        </Box>
      );
    case "yesno":
      return (
        <Box>
          <Label field={field} error={error} />
          <ToggleButtonGroup
            exclusive
            fullWidth
            color="primary"
            disabled={disabled}
            value={value ?? null}
            onChange={(_, v) => onChange(v)}
            sx={{ "& .MuiToggleButton-root": { py: 1.25, fontWeight: 700, textTransform: "none" } }}
          >
            <ToggleButton value="Yes">Yes</ToggleButton>
            <ToggleButton value="No">No</ToggleButton>
          </ToggleButtonGroup>
          {help && (
            <Typography variant="caption" sx={{ color: error ? "error.main" : "text.secondary" }}>
              {help}
            </Typography>
          )}
        </Box>
      );
    case "check":
      return (
        <ButtonBase
          disabled={disabled}
          onClick={() => onChange(!value)}
          aria-pressed={Boolean(value)}
          sx={{
            display: "flex",
            alignItems: "flex-start",
            gap: 1,
            width: 1,
            textAlign: "left",
            p: 1.25,
            borderRadius: 2,
            border: 1,
            borderColor: value ? "success.main" : "divider",
            bgcolor: value ? "action.hover" : "background.paper",
          }}
        >
          <Checkbox checked={Boolean(value)} tabIndex={-1} disableRipple color="success" sx={{ p: 0.25 }} />
          <Box sx={{ flex: 1 }}>
            <Typography sx={{ fontWeight: 600 }}>{field.label}</Typography>
            {field.items?.length > 0 && (
              <Box component="ul" sx={{ m: 0, mt: 0.25, pl: 2.25, color: "text.secondary", fontSize: "0.875rem" }}>
                {field.items.map((i) => (
                  <li key={i}>{i}</li>
                ))}
              </Box>
            )}
          </Box>
        </ButtonBase>
      );
    default: {
      const number = field.type === "number";
      return (
        <TextField
          fullWidth
          label={`${field.label}${field.required ? "" : " (optional)"}`}
          value={value ?? ""}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
          multiline={field.type === "textarea"}
          minRows={field.type === "textarea" ? 3 : undefined}
          error={Boolean(error)}
          helperText={help || " "}
          slotProps={{
            htmlInput: {
              inputMode: number ? "decimal" : undefined,
              maxLength: field.type === "textarea" ? 2000 : 200,
            },
            input: field.unit ? { endAdornment: <InputAdornment position="end">{field.unit}</InputAdornment> } : undefined,
          }}
        />
      );
    }
  }
}
