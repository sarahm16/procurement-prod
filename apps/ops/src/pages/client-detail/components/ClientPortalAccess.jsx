// client-detail/components/ClientPortalAccess.jsx
//
// Who at this client can sign in to the client portal. Sign-in is by email
// code, so giving access is a name and an email; they get a welcome email
// with the portal link. Each login also has:
//   Role   Member, or Admin (can manage the client's other logins in the
//          portal, once that page is built)
//   Sites  All sites (including ones added later), or only the ones picked
//          (a store manager, say)
//
//   <ClientPortalAccess clientId={Number(id)} company={details.client} />
import axios from "axios";
import { useCallback, useEffect, useMemo, useState } from "react";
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
  Radio,
  RadioGroup,
  Skeleton,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import PersonAddAlt1OutlinedIcon from "@mui/icons-material/PersonAddAlt1Outlined";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import VpnKeyOutlinedIcon from "@mui/icons-material/VpnKeyOutlined";
import CheckBoxOutlineBlankIcon from "@mui/icons-material/CheckBoxOutlineBlank";
import CheckBoxIcon from "@mui/icons-material/CheckBox";
import SectionCard from "../../../components/SectionCard";
import useAuthenticatedUser from "../../../*/hooks/useAuthenticatedUser";

const apiError = (e, fallback) => e?.response?.data?.error ?? fallback;
const day = (d) => (d ? new Date(d).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "");
const siteLabel = (s) => [s.name, [s.city, s.state].filter(Boolean).join(", ")].filter(Boolean).join(" · ");

/** Role and which sites, shared by the add and edit dialogs. */
function AccessFields({ role, setRole, limited, setLimited, picked, setPicked, sites }) {
  return (
    <>
      <Box>
        <Typography variant="body2" sx={{ fontWeight: 600 }}>
          Role
        </Typography>
        <RadioGroup row value={role} onChange={(e) => setRole(e.target.value)}>
          <FormControlLabel value="member" control={<Radio size="small" />} label="Member" />
          <FormControlLabel value="admin" control={<Radio size="small" />} label="Admin" />
        </RadioGroup>
        <Typography variant="caption" sx={{ color: "text.secondary" }}>
          {role === "admin"
            ? "Admins can also manage the other people at their company who use the portal."
            : "Members submit and follow work orders and message our team."}
        </Typography>
      </Box>
      <Box>
        <Typography variant="body2" sx={{ fontWeight: 600 }}>
          Sites they can see
        </Typography>
        <RadioGroup row value={limited ? "some" : "all"} onChange={(e) => setLimited(e.target.value === "some")}>
          <FormControlLabel value="all" control={<Radio size="small" />} label={`All sites (${sites.length})`} />
          <FormControlLabel value="some" control={<Radio size="small" />} label="Only some" disabled={!sites.length} />
        </RadioGroup>
        {limited ? (
          <Autocomplete
            multiple
            disableCloseOnSelect
            options={sites}
            value={picked}
            onChange={(_, v) => setPicked(v)}
            getOptionLabel={siteLabel}
            isOptionEqualToValue={(a, b) => a.id === b.id}
            renderOption={(props, s, { selected }) => {
              const { key, ...rest } = props;
              return (
                <li key={key} {...rest}>
                  <Checkbox size="small" icon={<CheckBoxOutlineBlankIcon fontSize="small" />} checkedIcon={<CheckBoxIcon fontSize="small" />} checked={selected} sx={{ mr: 1 }} />
                  {siteLabel(s)}
                </li>
              );
            }}
            slotProps={{ chip: { size: "small" } }}
            renderInput={(params) => (
              <TextField {...params} size="small" placeholder={picked.length ? "" : "Search sites"} error={!picked.length} helperText={!picked.length ? "Pick at least one site." : `${picked.length} of ${sites.length} sites`} />
            )}
          />
        ) : (
          <Typography variant="caption" sx={{ color: "text.secondary" }}>
            Including sites added later.
          </Typography>
        )}
      </Box>
    </>
  );
}

const EMPTY = { contact: null, name: "", email: "", phone: "", send_welcome: true };

function AddDialog({ open, onClose, contacts, sites, onAdd }) {
  const [form, setForm] = useState(EMPTY);
  const [role, setRole] = useState("member");
  const [limited, setLimited] = useState(false);
  const [picked, setPicked] = useState([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!open) return;
    setForm(EMPTY);
    setRole("member");
    setLimited(false);
    setPicked([]);
    setError("");
  }, [open]);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const pickContact = (c) => setForm((f) => ({ ...f, contact: c, name: c?.name ?? f.name, email: c?.email ?? f.email, phone: c?.phone ?? f.phone }));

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
        role,
        site_ids: limited ? picked.map((s) => s.id) : [],
      });
      onClose();
    } catch (e) {
      setError(apiError(e, "Couldn't give them access"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onClose={() => !saving && onClose()} fullWidth maxWidth="sm">
      <DialogTitle>Give client portal access</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          {contacts.length > 0 && (
            <Autocomplete
              options={contacts}
              value={form.contact}
              onChange={(_, c) => pickContact(c)}
              getOptionLabel={(c) => `${c.name} · ${c.email}`}
              isOptionEqualToValue={(a, b) => a.id === b.id}
              renderInput={(params) => <TextField {...params} label="From their contacts" placeholder="Pick a contact, or type below" />}
            />
          )}
          <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
            <TextField label="Name" value={form.name} onChange={(e) => set("name", e.target.value)} required fullWidth />
            <TextField label="Phone" value={form.phone ?? ""} onChange={(e) => set("phone", e.target.value)} fullWidth />
          </Stack>
          <TextField
            label="Email"
            type="email"
            value={form.email}
            onChange={(e) => set("email", e.target.value)}
            required
            helperText="They sign in with this address and get a code by email. No password."
          />
          <AccessFields role={role} setRole={setRole} limited={limited} setLimited={setLimited} picked={picked} setPicked={setPicked} sites={sites} />
          <FormControlLabel control={<Checkbox checked={form.send_welcome} onChange={(e) => set("send_welcome", e.target.checked)} />} label="Email them the portal link now" />
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button variant="contained" onClick={save} disabled={saving || !form.name.trim() || !form.email.trim() || (limited && !picked.length)}>
          {saving ? "Saving…" : "Give access"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function EditDialog({ login, sites, onClose, onSave }) {
  const [role, setRole] = useState("member");
  const [limited, setLimited] = useState(false);
  const [picked, setPicked] = useState([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!login) return;
    setRole(login.role);
    setLimited(login.site_ids.length > 0);
    setPicked(sites.filter((s) => login.site_ids.includes(s.id)));
    setError("");
  }, [login, sites]);
  const save = async () => {
    setSaving(true);
    setError("");
    try {
      await onSave(login, { role, site_ids: limited ? picked.map((s) => s.id) : [] });
      onClose();
    } catch (e) {
      setError(apiError(e, "Couldn't save that"));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog open={!!login} onClose={() => !saving && onClose()} fullWidth maxWidth="sm">
      <DialogTitle>{login?.name}'s access</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <AccessFields role={role} setRole={setRole} limited={limited} setLimited={setLimited} picked={picked} setPicked={setPicked} sites={sites} />
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button variant="contained" onClick={save} disabled={saving || (limited && !picked.length)}>
          {saving ? "Saving…" : "Save"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export default function ClientPortalAccess({ clientId, company }) {
  const { user } = useAuthenticatedUser();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState(null); // { severity, text }
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(null); // login
  const [menu, setMenu] = useState(null); // { anchor, login }
  const [confirmOff, setConfirmOff] = useState(null); // login

  const base = `/api/clients/${clientId}/portal-users`;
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
    if (clientId) load();
  }, [clientId, load]);

  const sites = data?.sites ?? [];
  const siteName = useMemo(() => new Map(sites.map((s) => [s.id, s.name])), [sites]);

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
  const save = async (login, body) => {
    await axios.patch(`${base}/${login.id}`, { ...body, user_id: user?.id });
    await load();
    setNotice({ severity: "success", text: `Saved ${login.name}'s access.` });
  };
  const setActive = async (login, is_active) => {
    try {
      await axios.patch(`${base}/${login.id}`, { is_active, user_id: user?.id });
      await load();
      setNotice({ severity: "success", text: is_active ? `${login.name} can sign in again.` : `${login.name} can't sign in anymore and was signed out.` });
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

  const scopeChip = (u) => {
    if (!u.site_ids.length) return <Chip size="small" variant="outlined" label="All sites" />;
    const names = u.site_ids.map((id) => siteName.get(id)).filter(Boolean);
    const label = names.length === 1 ? names[0] : `${names.length} sites`;
    return (
      <Tooltip title={names.join(", ")}>
        <Chip size="small" variant="outlined" color="info" label={label} />
      </Tooltip>
    );
  };

  const users = data?.users ?? [];
  const active = users.filter((u) => u.is_active);

  return (
    <SectionCard
      title="Client Portal Access"
      icon={<VpnKeyOutlinedIcon />}
      actions={
        data && (
          <Button size="small" startIcon={<PersonAddAlt1OutlinedIcon sx={{ fontSize: 16 }} />} onClick={() => setAdding(true)}>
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
              Nobody at {company ?? "this client"} can sign in to the client portal yet. Give someone access so they can submit work orders, follow them and message
              our team.
            </Typography>
          ) : (
            <>
              <Typography sx={{ fontSize: "0.8rem", color: "text.secondary", mb: 1 }}>
                {active.length === 1 ? "1 person" : `${active.length} people`} can sign in. They see work orders at the sites shown, and get an email when we reply to them.
              </Typography>
              <Box>
                {users.map((u) => (
                  <Box key={u.id} sx={{ display: "flex", alignItems: "center", gap: 1.5, py: 1, borderTop: 1, borderColor: "divider", opacity: u.is_active ? 1 : 0.6 }}>
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Stack direction="row" spacing={0.75} alignItems="center" useFlexGap sx={{ flexWrap: "wrap" }}>
                        <Typography sx={{ fontSize: "0.88rem", fontWeight: 600 }}>{u.name}</Typography>
                        {u.role === "admin" && <Chip size="small" color="secondary" label="Admin" sx={{ height: 20, fontSize: "0.7rem" }} />}
                        {scopeChip(u)}
                        {!u.is_active && <Chip size="small" label="Access off" />}
                      </Stack>
                      <Typography sx={{ fontSize: "0.8rem", color: "text.secondary", overflowWrap: "anywhere" }}>
                        {u.email}
                        {u.phone ? ` · ${u.phone}` : ""}
                      </Typography>
                    </Box>
                    <Typography sx={{ fontSize: "0.75rem", color: "text.secondary", textAlign: "right", display: { xs: "none", sm: "block" } }}>
                      {u.last_login_at ? `Last signed in ${day(u.last_login_at)}` : "Hasn't signed in yet"}
                      <br />
                      Added {day(u.created_at)}
                      {u.invited_by ? ` by ${u.invited_by}` : ""}
                    </Typography>
                    <IconButton size="small" aria-label={`Options for ${u.name}`} onClick={(e) => setMenu({ anchor: e.currentTarget, login: u })}>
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
              <MenuItem key="edit" sx={{ fontSize: "0.85rem" }} onClick={() => { setEditing(menu.login); setMenu(null); }}>
                Change role or sites
              </MenuItem>,
              <MenuItem key="resend" sx={{ fontSize: "0.85rem" }} onClick={() => { resend(menu.login); setMenu(null); }}>
                Email the portal link again
              </MenuItem>,
              <MenuItem key="off" sx={{ fontSize: "0.85rem", color: "error.main" }} onClick={() => { setConfirmOff(menu.login); setMenu(null); }}>
                Turn off access
              </MenuItem>,
            ]
          : [
              <MenuItem key="on" sx={{ fontSize: "0.85rem" }} onClick={() => { setActive(menu.login, true); setMenu(null); }}>
                Turn access back on
              </MenuItem>,
            ]}
      </Menu>

      <Dialog open={!!confirmOff} onClose={() => setConfirmOff(null)} fullWidth maxWidth="xs">
        <DialogTitle>Turn off {confirmOff?.name}'s access?</DialogTitle>
        <DialogContent>
          <Typography sx={{ fontSize: "0.9rem" }}>
            They're signed out everywhere and can't sign in again until you turn it back on. The work orders and messages they sent stay.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmOff(null)}>Cancel</Button>
          <Button color="error" variant="contained" onClick={() => { setActive(confirmOff, false); setConfirmOff(null); }}>
            Turn off access
          </Button>
        </DialogActions>
      </Dialog>

      <AddDialog open={adding} onClose={() => setAdding(false)} contacts={data?.contacts ?? []} sites={sites} onAdd={add} />
      <EditDialog login={editing} sites={sites} onClose={() => setEditing(null)} onSave={save} />
    </SectionCard>
  );
}
