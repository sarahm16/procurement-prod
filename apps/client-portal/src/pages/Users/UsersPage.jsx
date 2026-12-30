// src/pages/Users/UsersPage.jsx — client admins only. Everyone at the
// company who can sign in to this portal: invite people, choose their role
// and which sites they see, resend the portal link, turn access off.
//
// The server enforces the rules (you can't change your own access, an admin
// limited to some sites can only give out those, and so on); the page just
// hides what you can't do.
import { useCallback, useEffect, useMemo, useState } from "react";
import { Navigate } from "react-router-dom";
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Checkbox,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  IconButton,
  Menu,
  MenuItem,
  Paper,
  Radio,
  RadioGroup,
  Skeleton,
  Stack,
  TextField,
  Tooltip,
  Typography,
  useMediaQuery,
} from "@mui/material";
import CheckBoxIcon from "@mui/icons-material/CheckBox";
import CheckBoxOutlineBlankIcon from "@mui/icons-material/CheckBoxOutlineBlank";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import PersonAddAltOutlinedIcon from "@mui/icons-material/PersonAddAltOutlined";
import { PageHeader, errorMessage, useAuth } from "@sarlacc/portal";
import api from "../../api";
import { fmtDate } from "../WorkOrders/workOrderFormat";

const siteLabel = (s) => [s.name, [s.city, s.state].filter(Boolean).join(", ")].filter(Boolean).join(" · ");

/** Role and sites, shared by Invite and Change access. */
function AccessFields({ role, setRole, limited, setLimited, picked, setPicked, sites, canGrantAll }) {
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
          {role === "admin" ? "Admins can also invite and manage people on this page." : "Members submit and follow work orders and message NFC."}
        </Typography>
      </Box>
      <Box>
        <Typography variant="body2" sx={{ fontWeight: 600 }}>
          Sites they can see
        </Typography>
        {canGrantAll ? (
          <RadioGroup row value={limited ? "some" : "all"} onChange={(e) => setLimited(e.target.value === "some")}>
            <FormControlLabel value="all" control={<Radio size="small" />} label="All sites" />
            <FormControlLabel value="some" control={<Radio size="small" />} label="Only some" />
          </RadioGroup>
        ) : (
          <Typography variant="caption" sx={{ color: "text.secondary", display: "block", mb: 1 }}>
            You can give access to the sites you can see.
          </Typography>
        )}
        {limited || !canGrantAll ? (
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
              <TextField
                {...params}
                size="small"
                placeholder={picked.length ? "" : "Search sites"}
                error={!picked.length}
                helperText={!picked.length ? "Pick at least one site." : `${picked.length} of ${sites.length} sites`}
              />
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

function AccessDialog({ open, login, sites, canGrantAll, onClose, onSave }) {
  const inviting = !login;
  const [form, setForm] = useState({ name: "", email: "", phone: "", send_welcome: true });
  const [role, setRole] = useState("member");
  const [limited, setLimited] = useState(false);
  const [picked, setPicked] = useState([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!open) return;
    setForm({ name: "", email: "", phone: "", send_welcome: true });
    setRole(login?.role ?? "member");
    setLimited(login ? login.site_ids.length > 0 : !canGrantAll);
    setPicked(login ? sites.filter((s) => login.site_ids.includes(s.id)) : sites.length === 1 && !canGrantAll ? sites : []);
    setError("");
  }, [open, login, sites, canGrantAll]);

  const sitesOk = !(limited || !canGrantAll) || picked.length > 0;
  const ready = sitesOk && (!inviting || (form.name.trim() && form.email.trim()));
  const save = async () => {
    setSaving(true);
    setError("");
    try {
      const access = { role, site_ids: limited || !canGrantAll ? picked.map((s) => s.id) : [] };
      await onSave(inviting ? { ...form, ...access } : access);
      onClose();
    } catch (e) {
      setError(errorMessage(e, "Couldn't save that."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onClose={() => !saving && onClose()} fullWidth maxWidth="sm">
      <DialogTitle>{inviting ? "Invite someone" : `${login?.name}'s access`}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          {inviting && (
            <>
              <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
                <TextField label="Name" required fullWidth value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />
                <TextField label="Phone" fullWidth value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} />
              </Stack>
              <TextField
                label="Work email"
                type="email"
                required
                value={form.email}
                onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                helperText="They sign in with this address and get a code by email. No password."
              />
            </>
          )}
          <AccessFields role={role} setRole={setRole} limited={limited} setLimited={setLimited} picked={picked} setPicked={setPicked} sites={sites} canGrantAll={canGrantAll} />
          {inviting && (
            <FormControlLabel
              control={<Checkbox checked={form.send_welcome} onChange={(e) => setForm((f) => ({ ...f, send_welcome: e.target.checked }))} />}
              label="Email them the portal link now"
            />
          )}
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button variant="contained" onClick={save} disabled={saving || !ready} startIcon={saving ? <CircularProgress size={16} color="inherit" /> : null}>
          {inviting ? "Invite" : "Save"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export default function UsersPage() {
  const { user } = useAuth();
  const phone = useMediaQuery((t) => t.breakpoints.down("sm"));
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState(null); // { severity, text }
  const [dialog, setDialog] = useState(null); // { login } — login null = invite
  const [menu, setMenu] = useState(null); // { anchor, login }
  const [confirmOff, setConfirmOff] = useState(null);

  const load = useCallback(() => {
    api
      .get("/users")
      .then(({ data: d }) => {
        setData(d);
        setError("");
      })
      .catch((e) => setError(errorMessage(e, "Couldn't load your users.")));
  }, []);
  useEffect(() => {
    if (user?.role === "admin") load();
  }, [user?.role, load]);

  const siteName = useMemo(() => new Map((data?.sites ?? []).map((s) => [s.id, s.name])), [data]);
  if (user && user.role !== "admin") return <Navigate to="/" replace />;

  const act = async (fn, okText) => {
    try {
      const r = await fn();
      if (r?.data?.users) setData(r.data);
      if (okText) setNotice({ severity: "success", text: okText });
    } catch (e) {
      setNotice({ severity: "error", text: errorMessage(e, "Couldn't save that.") });
    }
  };
  const invite = async (body) => {
    const { data: r } = await api.post("/users", body);
    setData(r);
    setNotice(
      r.welcome_error
        ? { severity: "warning", text: `${r.added.name} has access. ${r.welcome_error}` }
        : { severity: "success", text: r.welcome_sent ? `${r.added.name} has access. We emailed ${r.added.email} the portal link.` : `${r.added.name} has access. They can sign in with ${r.added.email}.` },
    );
  };
  const change = async (login, body) => {
    const { data: r } = await api.patch(`/users/${login.id}`, body);
    setData(r);
    setNotice({ severity: "success", text: `Saved ${login.name}'s access.` });
  };

  const scope = (u) => {
    if (!u.site_ids.length) return <Chip size="small" variant="outlined" label="All sites" />;
    const names = u.site_ids.map((id) => siteName.get(id)).filter(Boolean);
    const label = names.length === 1 ? names[0] : `${u.site_ids.length} sites`;
    return (
      <Tooltip title={names.length ? names.join(", ") : "Sites you can't see"}>
        <Chip size="small" variant="outlined" color="info" label={label} />
      </Tooltip>
    );
  };

  const users = data?.users ?? [];
  const active = users.filter((u) => u.is_active).length;

  return (
    <>
      <PageHeader
        title="Users"
        subtitle="People at your company who can sign in to this portal."
        actions={
          <Button variant="contained" startIcon={<PersonAddAltOutlinedIcon />} onClick={() => setDialog({ login: null })} disabled={!data}>
            Invite user
          </Button>
        }
      />
      {notice && (
        <Alert severity={notice.severity} onClose={() => setNotice(null)} sx={{ mb: 2 }}>
          {notice.text}
        </Alert>
      )}
      {error ? (
        <Alert severity="error" action={<Button color="inherit" size="small" onClick={load}>Retry</Button>}>
          {error}
        </Alert>
      ) : !data ? (
        <Stack spacing={1}>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} variant="rounded" height={64} />
          ))}
        </Stack>
      ) : (
        <>
          <Typography variant="body2" sx={{ color: "text.secondary", mb: 1.5 }}>
            {active === 1 ? "1 person" : `${active} people`} can sign in.
            {!data.can_grant_all && " You can manage people at the sites you can see."}
          </Typography>
          <Paper variant="outlined">
            {users.map((u, i) => (
              <Box
                key={u.id}
                sx={{ display: "flex", alignItems: "center", gap: 1.5, px: 2, py: 1.5, borderTop: i ? 1 : 0, borderColor: "divider", opacity: u.is_active ? 1 : 0.6 }}
              >
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Stack direction="row" spacing={0.75} useFlexGap sx={{ alignItems: "center", flexWrap: "wrap" }}>
                    <Typography sx={{ fontWeight: 700 }}>{u.name}</Typography>
                    {u.is_me && <Chip size="small" label="You" sx={{ height: 20, fontSize: "0.7rem" }} />}
                    {u.role === "admin" && <Chip size="small" color="secondary" label="Admin" sx={{ height: 20, fontSize: "0.7rem" }} />}
                    {scope(u)}
                    {!u.is_active && <Chip size="small" label="Access off" />}
                  </Stack>
                  <Typography variant="body2" sx={{ color: "text.secondary", overflowWrap: "anywhere" }}>
                    {u.email}
                    {u.phone ? ` · ${u.phone}` : ""}
                  </Typography>
                  {phone && (
                    <Typography variant="caption" sx={{ color: "text.secondary" }}>
                      {u.last_login_at ? `Last signed in ${fmtDate(u.last_login_at)}` : "Hasn't signed in yet"}
                    </Typography>
                  )}
                </Box>
                {!phone && (
                  <Typography variant="caption" sx={{ color: "text.secondary", textAlign: "right" }}>
                    {u.last_login_at ? `Last signed in ${fmtDate(u.last_login_at)}` : "Hasn't signed in yet"}
                    <br />
                    Added {fmtDate(u.created_at)}
                    {u.added_by ? ` by ${u.added_by}` : ""}
                  </Typography>
                )}
                {u.can_manage ? (
                  <IconButton size="small" aria-label={`Options for ${u.name}`} onClick={(e) => setMenu({ anchor: e.currentTarget, login: u })}>
                    <MoreVertIcon fontSize="small" />
                  </IconButton>
                ) : (
                  <Tooltip title={u.is_me ? "Another admin, or NFC, can change your access." : "They can see sites you can't. NFC or an admin with all sites can change them."}>
                    <Box sx={{ width: 34 }} />
                  </Tooltip>
                )}
              </Box>
            ))}
          </Paper>
          <Typography variant="caption" sx={{ color: "text.secondary", display: "block", mt: 1.5 }}>
            Need help with access? Contact your NFC account manager.
          </Typography>
        </>
      )}

      <Menu anchorEl={menu?.anchor} open={!!menu} onClose={() => setMenu(null)}>
        {menu?.login.is_active
          ? [
              <MenuItem key="edit" onClick={() => { setDialog({ login: menu.login }); setMenu(null); }}>
                Change role or sites
              </MenuItem>,
              <MenuItem key="resend" onClick={() => { const l = menu.login; setMenu(null); act(() => api.post(`/users/${l.id}/welcome`), `Sent the portal link to ${l.email} again.`); }}>
                Email the portal link again
              </MenuItem>,
              <MenuItem key="off" sx={{ color: "error.main" }} onClick={() => { setConfirmOff(menu.login); setMenu(null); }}>
                Turn off access
              </MenuItem>,
            ]
          : [
              <MenuItem key="on" onClick={() => { const l = menu.login; setMenu(null); act(() => api.patch(`/users/${l.id}`, { is_active: true }), `${l.name} can sign in again.`); }}>
                Turn access back on
              </MenuItem>,
            ]}
      </Menu>

      <Dialog open={!!confirmOff} onClose={() => setConfirmOff(null)} fullWidth maxWidth="xs">
        <DialogTitle>Turn off {confirmOff?.name}'s access?</DialogTitle>
        <DialogContent>
          <Typography variant="body2">They're signed out right away and can't sign in until access is turned back on. The work orders and notes they sent stay.</Typography>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setConfirmOff(null)}>Cancel</Button>
          <Button
            color="error"
            variant="contained"
            onClick={() => {
              const l = confirmOff;
              setConfirmOff(null);
              act(() => api.patch(`/users/${l.id}`, { is_active: false }), `${l.name} can't sign in anymore and was signed out.`);
            }}
          >
            Turn off access
          </Button>
        </DialogActions>
      </Dialog>

      <AccessDialog
        open={!!dialog}
        login={dialog?.login ?? null}
        sites={data?.sites ?? []}
        canGrantAll={Boolean(data?.can_grant_all)}
        onClose={() => setDialog(null)}
        onSave={(body) => (dialog?.login ? change(dialog.login, body) : invite(body))}
      />
    </>
  );
}
