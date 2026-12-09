// vendor-detail/components/VendorPortalAccess.jsx
//
// Who at this vendor can sign in to the vendor portal. Sign-in is by email
// code, so giving access is just name + email; they get a welcome email with
// the portal link.
//
//   <VendorPortalAccess vendorId={Number(id)} company={details.company} />
import axios from "axios";
import { useCallback, useEffect, useState } from "react";
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  IconButton,
  Menu,
  MenuItem,
  Skeleton,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import PersonAddAlt1OutlinedIcon from "@mui/icons-material/PersonAddAlt1Outlined";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import VpnKeyOutlinedIcon from "@mui/icons-material/VpnKeyOutlined";
import SectionCard from "../../../components/SectionCard";
import useAuthenticatedUser from "../../../*/hooks/useAuthenticatedUser";

const apiError = (e, fallback) => e?.response?.data?.error ?? fallback;
const day = (d) =>
  d ? new Date(d).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "";

const EMPTY = { contact: null, name: "", email: "", phone: "", send_welcome: true };

function AddDialog({ open, onClose, contacts, onAdd }) {
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (open) {
      setForm(EMPTY);
      setError("");
    }
  }, [open]);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const pickContact = (c) =>
    setForm((f) => ({
      ...f,
      contact: c,
      name: c?.name ?? f.name,
      email: c?.email ?? f.email,
      phone: c?.phone ?? f.phone,
    }));

  const save = async () => {
    setSaving(true);
    setError("");
    try {
      await onAdd({
        name: form.name,
        email: form.email,
        phone: form.phone,
        contact_id: form.contact?.id ?? null,
        send_welcome: form.send_welcome,
      });
      onClose();
    } catch (e) {
      setError(apiError(e, "Couldn't give them access"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onClose={() => !saving && onClose()} fullWidth maxWidth="xs">
      <DialogTitle>Give portal access</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          {contacts.length > 0 && (
            <Autocomplete
              options={contacts}
              value={form.contact}
              onChange={(_, c) => pickContact(c)}
              getOptionLabel={(c) => `${c.name} · ${c.email}`}
              isOptionEqualToValue={(a, b) => a.id === b.id}
              renderInput={(params) => (
                <TextField {...params} label="From their contacts" placeholder="Pick a contact, or type below" />
              )}
            />
          )}
          <TextField label="Name" value={form.name} onChange={(e) => set("name", e.target.value)} required />
          <TextField
            label="Email"
            type="email"
            value={form.email}
            onChange={(e) => set("email", e.target.value)}
            required
            helperText="They sign in with this address and get a code by email. No password."
          />
          <TextField label="Phone" value={form.phone ?? ""} onChange={(e) => set("phone", e.target.value)} />
          <FormControlLabel
            control={<Checkbox checked={form.send_welcome} onChange={(e) => set("send_welcome", e.target.checked)} />}
            label="Email them the portal link now"
          />
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button variant="contained" onClick={save} disabled={saving || !form.name.trim() || !form.email.trim()}>
          {saving ? "Saving…" : "Give access"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export default function VendorPortalAccess({ vendorId, company }) {
  const { user } = useAuthenticatedUser();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState(null); // { severity, text }
  const [adding, setAdding] = useState(false);
  const [menu, setMenu] = useState(null); // { anchor, login }
  const [confirmOff, setConfirmOff] = useState(null); // login

  const base = `/api/vendors/${vendorId}/portal-users`;
  const load = useCallback(async () => {
    try {
      const { data: d } = await axios.get(base);
      setData(d);
      setError("");
    } catch (e) {
      setError(apiError(e, "Couldn't load portal access"));
    }
  }, [base]);
  useEffect(() => {
    if (vendorId) load();
  }, [vendorId, load]);

  const add = async (body) => {
    const { data: r } = await axios.post(base, { ...body, user_id: user?.id });
    await load();
    setNotice(
      r.welcome_error
        ? { severity: "warning", text: `${r.user.name} has access. ${r.welcome_error}` }
        : {
            severity: "success",
            text: r.welcome_sent
              ? `${r.user.name} has access. We emailed ${r.user.email} the portal link.`
              : `${r.user.name} has access. They can sign in at the portal with ${r.user.email}.`,
          },
    );
  };

  const setActive = async (login, is_active) => {
    try {
      await axios.patch(`${base}/${login.id}`, { is_active, user_id: user?.id });
      await load();
      setNotice({
        severity: "success",
        text: is_active ? `${login.name} can sign in again.` : `${login.name} can't sign in anymore and was signed out.`,
      });
    } catch (e) {
      setNotice({ severity: "error", text: apiError(e, "Couldn't change their access") });
    }
  };

  const resend = async (login) => {
    try {
      await axios.post(`${base}/${login.id}/welcome`, { user_id: user?.id });
      setNotice({ severity: "success", text: `Sent the portal link to ${login.email} again.` });
    } catch (e) {
      setNotice({ severity: "error", text: apiError(e, "Couldn't send the email") });
    }
  };

  const users = data?.users ?? [];
  const active = users.filter((u) => u.is_active);

  return (
    <SectionCard
      title="Vendor Portal Access"
      icon={<VpnKeyOutlinedIcon />}
      actions={
        data && (
          <Button
            size="small"
            startIcon={<PersonAddAlt1OutlinedIcon sx={{ fontSize: 16 }} />}
            onClick={() => setAdding(true)}
          >
            Give access
          </Button>
        )
      }
    >
      {error && !data ? (
        <Alert severity="error" action={<Button onClick={load}>Retry</Button>}>
          {error}
        </Alert>
      ) : !data ? (
        <Skeleton variant="rounded" height={80} />
      ) : (
        <>
          {notice && (
            <Alert severity={notice.severity} onClose={() => setNotice(null)} sx={{ mb: 1.5, fontSize: "0.82rem" }}>
              {notice.text}
            </Alert>
          )}
          {users.length === 0 ? (
            <Typography sx={{ fontSize: "0.85rem", color: "text.secondary" }}>
              Nobody at {company ?? "this vendor"} can sign in to the portal yet, so they can't see released work orders or get
              release emails. Give someone access to start.
            </Typography>
          ) : (
            <>
              <Typography sx={{ fontSize: "0.8rem", color: "text.secondary", mb: 1 }}>
                {active.length === 1 ? "1 person" : `${active.length} people`} can sign in. They see the work orders released to{" "}
                {company ?? "this vendor"} and get an email when one is.
              </Typography>
              <Box>
                {users.map((u) => (
                  <Box
                    key={u.id}
                    sx={{
                      display: "flex",
                      alignItems: "center",
                      gap: 1.5,
                      py: 1,
                      borderTop: 1,
                      borderColor: "divider",
                      opacity: u.is_active ? 1 : 0.6,
                    }}
                  >
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Stack direction="row" spacing={1} alignItems="center">
                        <Typography sx={{ fontSize: "0.88rem", fontWeight: 600 }}>{u.name}</Typography>
                        {!u.is_active && <Chip size="small" label="Access off" />}
                      </Stack>
                      <Typography sx={{ fontSize: "0.8rem", color: "text.secondary", overflowWrap: "anywhere" }}>
                        {u.email}
                        {u.phone ? ` · ${u.phone}` : ""}
                      </Typography>
                    </Box>
                    <Typography
                      sx={{ fontSize: "0.75rem", color: "text.secondary", textAlign: "right", display: { xs: "none", sm: "block" } }}
                    >
                      {u.last_login_at ? `Last signed in ${day(u.last_login_at)}` : "Hasn't signed in yet"}
                      <br />
                      Added {day(u.created_at)}
                      {u.invited_by ? ` by ${u.invited_by}` : ""}
                    </Typography>
                    <IconButton
                      size="small"
                      aria-label={`Options for ${u.name}`}
                      onClick={(e) => setMenu({ anchor: e.currentTarget, login: u })}
                    >
                      <MoreVertIcon sx={{ fontSize: 18 }} />
                    </IconButton>
                  </Box>
                ))}
              </Box>
            </>
          )}
        </>
      )}

      <Menu anchorEl={menu?.anchor} open={!!menu} onClose={() => setMenu(null)}>
        {menu?.login.is_active
          ? [
              <MenuItem
                key="resend"
                sx={{ fontSize: "0.85rem" }}
                onClick={() => {
                  resend(menu.login);
                  setMenu(null);
                }}
              >
                Email the portal link again
              </MenuItem>,
              <MenuItem
                key="off"
                sx={{ fontSize: "0.85rem", color: "error.main" }}
                onClick={() => {
                  setConfirmOff(menu.login);
                  setMenu(null);
                }}
              >
                Turn off access
              </MenuItem>,
            ]
          : [
              <MenuItem
                key="on"
                sx={{ fontSize: "0.85rem" }}
                onClick={() => {
                  setActive(menu.login, true);
                  setMenu(null);
                }}
              >
                Turn access back on
              </MenuItem>,
            ]}
      </Menu>

      <Dialog open={!!confirmOff} onClose={() => setConfirmOff(null)} fullWidth maxWidth="xs">
        <DialogTitle>Turn off {confirmOff?.name}'s access?</DialogTitle>
        <DialogContent>
          <Typography sx={{ fontSize: "0.9rem" }}>
            They're signed out everywhere and can't sign in again until you turn it back on. Their past updates and messages
            stay.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmOff(null)}>Cancel</Button>
          <Button
            color="error"
            variant="contained"
            onClick={() => {
              setActive(confirmOff, false);
              setConfirmOff(null);
            }}
          >
            Turn off access
          </Button>
        </DialogActions>
      </Dialog>

      <AddDialog open={adding} onClose={() => setAdding(false)} contacts={data?.contacts ?? []} onAdd={add} />
    </SectionCard>
  );
}
