import { useState, useMemo } from "react";
import {
  Autocomplete,
  Box,
  Button,
  Checkbox,
  Divider,
  FormControl,
  FormControlLabel,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { usePlacesWidget } from "react-google-autocomplete";
import { useTrades } from "../../*/hooks/useTrades";

/**
 * VendorForm — the "Create New Vendor" drawer body.
 *
 * Props:
 *  - onSubmit:   (payload) => Promise<boolean|void>. Return false if it failed,
 *                so the form keeps what was typed.
 *  - onClose:    () => void
 *  - submitting: boolean
 *
 * Sends:
 *   { company, quickbooks_id, sandbox, status_id, mailing_*, lat, lng,
 *     billing_*, trade_ids, contact: { name, email, phone, mobile } }
 * The contact goes into VendorContacts as the Primary contact (see
 * routes/createVendorRoute.js). `phone` is the office number.
 *
 * "Same as mailing" copies the mailing address into billing when the vendor
 * is created, so later edits to the mailing address are always included.
 */

const SECTION_LABEL_SX = {
  fontFamily: '"Barlow Condensed", sans-serif',
  fontWeight: 700,
  letterSpacing: "0.08em",
  textTransform: "uppercase",
  fontSize: "0.8rem",
  color: "text.secondary",
  mb: 1.5,
};

const US_STATES = [
  "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "FL", "GA", "HI", "ID", "IL", "IN", "IA", "KS", "KY",
  "LA", "ME", "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC", "ND",
  "OH", "OK", "OR", "PA", "RI", "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY",
];

const initialState = {
  company: "",
  sandbox: true,
  status_id: 1,
  contact_name: "",
  contact_email: "",
  contact_phone: "",
  contact_mobile: "",
  quickbooks_id: "",
  mailing_address: "",
  mailing_address2: "",
  mailing_city: "",
  mailing_state: "",
  mailing_zipcode: "",
  lat: null,
  lng: null,
  billing_address: "",
  billing_address2: "",
  billing_city: "",
  billing_state: "",
  billing_zipcode: "",
  trade_ids: [],
};

const ADDRESS_PARTS = ["address", "address2", "city", "state", "zipcode"];

/** Pulls the parts we care about out of a Google Place result. */
const parseGooglePlace = (place) => {
  const parts = { address: "", city: "", state: "", zipcode: "", lat: null, lng: null };
  if (!place) return parts;
  let streetNumber = "";
  let route = "";
  (place.address_components || []).forEach((c) => {
    const t = c.types || [];
    if (t.includes("street_number")) streetNumber = c.long_name;
    if (t.includes("route")) route = c.long_name;
    if (t.includes("locality")) parts.city = c.long_name;
    if (!parts.city && t.includes("sublocality")) parts.city = c.long_name;
    if (!parts.city && t.includes("postal_town")) parts.city = c.long_name;
    if (t.includes("administrative_area_level_1")) parts.state = c.short_name;
    if (t.includes("postal_code")) parts.zipcode = c.long_name;
  });
  parts.address = `${streetNumber} ${route}`.trim();
  const loc = place.geometry?.location;
  if (loc) {
    parts.lat = typeof loc.lat === "function" ? loc.lat() : loc.lat;
    parts.lng = typeof loc.lng === "function" ? loc.lng() : loc.lng;
  }
  return parts;
};

/** "123 Main St, Suite 4, Austin, TX 78701" */
const addressLine = (f, prefix) => {
  const v = (k) => (f[`${prefix}_${k}`] ?? "").trim();
  const cityLine = [v("city"), [v("state"), v("zipcode")].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  return [v("address"), v("address2"), cityLine].filter(Boolean).join(", ");
};

/** The address fields for mailing or billing. */
function AddressFields({ form, prefix, setField, autocompleteRef }) {
  const f = (k) => `${prefix}_${k}`;
  return (
    <Stack spacing={2}>
      <TextField
        label="Search Address"
        placeholder="Start typing an address…"
        fullWidth
        size="small"
        inputRef={autocompleteRef}
        defaultValue=""
        helperText="Selecting a result fills in the fields below"
      />
      <TextField
        label="Street Address"
        fullWidth
        size="small"
        value={form[f("address")]}
        onChange={setField(f("address"))}
        InputLabelProps={{ shrink: Boolean(form[f("address")]) }}
      />
      <TextField label="Apt / Suite / Unit" fullWidth size="small" value={form[f("address2")]} onChange={setField(f("address2"))} />
      <Stack direction="row" spacing={2}>
        <TextField
          label="City"
          fullWidth
          size="small"
          value={form[f("city")]}
          onChange={setField(f("city"))}
          InputLabelProps={{ shrink: Boolean(form[f("city")]) }}
        />
        <FormControl size="small" sx={{ minWidth: 100 }}>
          <InputLabel id={`${prefix}-state-label`} shrink={Boolean(form[f("state")])}>
            State
          </InputLabel>
          <Select labelId={`${prefix}-state-label`} label="State" value={form[f("state")]} onChange={setField(f("state"))}>
            <MenuItem value="">
              <em>—</em>
            </MenuItem>
            {US_STATES.map((s) => (
              <MenuItem key={s} value={s}>
                {s}
              </MenuItem>
            ))}
          </Select>
        </FormControl>
        <TextField
          label="ZIP"
          size="small"
          sx={{ width: 110 }}
          value={form[f("zipcode")]}
          onChange={setField(f("zipcode"))}
          InputLabelProps={{ shrink: Boolean(form[f("zipcode")]) }}
        />
      </Stack>
    </Stack>
  );
}

export default function VendorForm({ onSubmit, onClose, submitting = false }) {
  const [form, setForm] = useState(initialState);
  const [sameAsMailing, setSameAsMailing] = useState(false);
  const [errors, setErrors] = useState({});

  const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY;
  const { data: trades = [] } = useTrades();

  const placesOptions = {
    types: ["address"],
    componentRestrictions: { country: "us" },
    fields: ["address_components", "geometry"],
  };

  // Google Places: mailing
  const { ref: mailingAutocompleteRef } = usePlacesWidget({
    apiKey,
    onPlaceSelected: (place) => {
      const p = parseGooglePlace(place);
      setForm((prev) => ({
        ...prev,
        mailing_address: p.address,
        mailing_city: p.city,
        mailing_state: p.state,
        mailing_zipcode: p.zipcode,
        lat: p.lat,
        lng: p.lng,
      }));
    },
    options: placesOptions,
  });

  // Google Places: billing
  const { ref: billingAutocompleteRef } = usePlacesWidget({
    apiKey,
    onPlaceSelected: (place) => {
      const p = parseGooglePlace(place);
      setForm((prev) => ({
        ...prev,
        billing_address: p.address,
        billing_city: p.city,
        billing_state: p.state,
        billing_zipcode: p.zipcode,
      }));
    },
    options: placesOptions,
  });

  const setField = (field) => (e) => {
    const value = e?.target ? e.target.value : e;
    setForm((prev) => ({ ...prev, [field]: value }));
    if (errors[field]) setErrors((prev) => ({ ...prev, [field]: undefined }));
  };


  const validate = () => {
    const next = {};
    if (!form.company.trim()) next.company = "Company name is required";
    if (form.contact_email && !/^\S+@\S+\.\S+$/.test(form.contact_email.trim())) {
      next.contact_email = "Enter a valid email";
    }
    if (!form.contact_name.trim() && (form.contact_email || form.contact_phone || form.contact_mobile)) {
      next.contact_name = "Add the contact's name, or clear their details";
    }
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  /** What goes to POST /api/vendors. */
  const buildPayload = () => {
    const { contact_name, contact_email, contact_phone, contact_mobile, ...vendor } = form;
    // "Same as mailing": billing is the mailing address as it is now.
    if (sameAsMailing) {
      for (const k of ADDRESS_PARTS) vendor[`billing_${k}`] = vendor[`mailing_${k}`];
    }
    return {
      ...vendor,
      contact: contact_name.trim()
        ? { name: contact_name, email: contact_email, phone: contact_phone, mobile: contact_mobile }
        : null,
    };
  };

  const reset = () => {
    setForm(initialState);
    setSameAsMailing(false);
    setErrors({});
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!validate()) return;
    const ok = await onSubmit?.(buildPayload());
    if (ok !== false) reset();
  };

  const handleCancel = () => {
    reset();
    onClose?.();
  };

  const sortedTrades = useMemo(() => [...trades].sort((a, b) => String(a.name).localeCompare(String(b.name))), [trades]);
  const selectedTrades = useMemo(
    () => form.trade_ids.map((id) => trades.find((t) => t.id === id) ?? { id, name: String(id) }),
    [form.trade_ids, trades],
  );

  const mailingText = addressLine(form, "mailing");

  return (
    <Box
      component="form"
      onSubmit={handleSubmit}
      noValidate
      sx={{ p: 3, display: "flex", flexDirection: "column", gap: 3, height: "100%" }}
    >
      {/* COMPANY ------------------------------------------------------- */}
      <Box>
        <Typography sx={SECTION_LABEL_SX}>Company</Typography>
        <Stack spacing={2}>
          <TextField
            label="Company Name"
            required
            fullWidth
            size="small"
            value={form.company}
            onChange={setField("company")}
            error={Boolean(errors.company)}
            helperText={errors.company}
          />
          <TextField label="QuickBooks ID" fullWidth size="small" value={form.quickbooks_id} onChange={setField("quickbooks_id")} />
        </Stack>
      </Box>

      <Divider />

      {/* CONTACT ------------------------------------------------------- */}
      <Box>
        <Typography sx={SECTION_LABEL_SX}>Primary Contact</Typography>
        <Stack spacing={2}>
          <TextField
            label="Contact Name"
            fullWidth
            size="small"
            value={form.contact_name}
            onChange={setField("contact_name")}
            error={Boolean(errors.contact_name)}
            helperText={errors.contact_name ?? "Added to the vendor's Contacts as the Primary contact"}
          />
          <TextField
            label="Email"
            type="email"
            fullWidth
            size="small"
            value={form.contact_email}
            onChange={setField("contact_email")}
            error={Boolean(errors.contact_email)}
            helperText={errors.contact_email}
          />
          <Stack direction="row" spacing={2}>
            <TextField label="Office" fullWidth size="small" value={form.contact_phone} onChange={setField("contact_phone")} />
            <TextField label="Mobile" fullWidth size="small" value={form.contact_mobile} onChange={setField("contact_mobile")} />
          </Stack>
        </Stack>
      </Box>

      <Divider />

      {/* MAILING ADDRESS ---------------------------------------------- */}
      <Box>
        <Typography sx={SECTION_LABEL_SX}>Mailing Address</Typography>
        <AddressFields form={form} prefix="mailing" setField={setField} autocompleteRef={mailingAutocompleteRef} />
      </Box>

      <Divider />

      {/* BILLING ADDRESS ---------------------------------------------- */}
      <Box>
        <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1.5 }}>
          <Typography sx={{ ...SECTION_LABEL_SX, mb: 0 }}>Billing Address</Typography>
          <FormControlLabel
            sx={{ m: 0 }}
            control={<Checkbox size="small" checked={sameAsMailing} onChange={(e) => setSameAsMailing(e.target.checked)} />}
            label={
              <Typography variant="caption" sx={{ textTransform: "none" }}>
                Same as mailing
              </Typography>
            }
          />
        </Stack>

        {sameAsMailing && (
          <Typography variant="body2" sx={{ color: mailingText ? "text.primary" : "text.disabled", px: 1.5, py: 1, bgcolor: "action.hover", borderRadius: 1 }}>
            {mailingText || "Fill in the mailing address above; billing will match it."}
          </Typography>
        )}
        {/* Kept mounted while hidden so the billing address search stays hooked up. */}
        <Box sx={{ display: sameAsMailing ? "none" : "block" }}>
          <AddressFields form={form} prefix="billing" setField={setField} autocompleteRef={billingAutocompleteRef} />
        </Box>
      </Box>

      <Divider />

      {/* TRADES -------------------------------------------------------- */}
      <Box>
        <Typography sx={SECTION_LABEL_SX}>Trades</Typography>
        {/* Type to search; pick as many as apply. */}
        <Autocomplete
          multiple
          size="small"
          options={sortedTrades}
          value={selectedTrades}
          onChange={(_, picked) => setForm((prev) => ({ ...prev, trade_ids: picked.map((t) => t.id) }))}
          getOptionLabel={(t) => t.name ?? ""}
          isOptionEqualToValue={(a, b) => a.id === b.id}
          disableCloseOnSelect
          filterSelectedOptions={false}
          noOptionsText="No trades match"
          renderOption={(props, t, { selected }) => {
            const { key, ...rest } = props;
            return (
              <li key={key} {...rest}>
                <Checkbox size="small" checked={selected} sx={{ mr: 1, p: 0.5 }} />
                {t.name}
              </li>
            );
          }}
          renderInput={(params) => (
            <TextField {...params} label="Trades" placeholder={selectedTrades.length ? "" : "Search trades…"} />
          )}
          slotProps={{
            chip: { size: "small", color: "primary", variant: "outlined" },
            listbox: { style: { maxHeight: 320 } },
          }}
        />
      </Box>

      {/* ACTIONS ------------------------------------------------------- */}
      <Box sx={{ flexGrow: 1 }} />
      <Stack
        direction="row"
        spacing={1.5}
        justifyContent="flex-end"
        sx={{ position: "sticky", bottom: 0, pt: 2, mt: "auto", backgroundColor: "background.paper", borderTop: 1, borderColor: "divider" }}
      >
        <Button variant="text" color="inherit" onClick={handleCancel} disabled={submitting}>
          Cancel
        </Button>
        <Button type="submit" variant="contained" color="secondary" disabled={submitting}>
          {submitting ? "Creating…" : "Create Vendor"}
        </Button>
      </Stack>
    </Box>
  );
}
