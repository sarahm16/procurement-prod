// One activity entry as the detail pages' Activity tab shows it. Something
// done in a portal shows whose login and company it was:
//   vendor portal  "Dana Ruiz (North Shore HVAC)"
//   client portal  "Jen Park (IVX Health)"
const withOrg = (name, org) => `${name}${org ? ` (${org})` : ""}`;

const serializeActivityLogEntry = (entry) => ({
  id: entry.id,
  action: entry.action,
  date: entry.changed_at,
  changed_by_id: entry.changed_by,
  changed_by_name: entry.Employee
    ? entry.Employee.name
    : entry.VendorUser
      ? withOrg(entry.VendorUser.name, entry.VendorUser.Vendor?.company)
      : entry.ClientUser
        ? withOrg(entry.ClientUser.name, entry.ClientUser.Client?.client)
        : "Unknown",
  by_vendor: Boolean(entry.VendorUser),
  by_client: Boolean(entry.ClientUser),
});

export default serializeActivityLogEntry;
