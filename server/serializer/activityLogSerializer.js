// One activity entry as the detail pages' Activity tab shows it. Something a
// vendor did in the portal shows as "Dana Ruiz (North Shore HVAC)".
const serializeActivityLogEntry = (entry) => ({
  id: entry.id,
  action: entry.action,
  date: entry.changed_at,
  changed_by_id: entry.changed_by,
  changed_by_name: entry.Employee
    ? entry.Employee.name
    : entry.VendorUser
      ? `${entry.VendorUser.name}${entry.VendorUser.Vendor?.company ? ` (${entry.VendorUser.Vendor.company})` : ""}`
      : "Unknown",
  by_vendor: Boolean(entry.VendorUser),
});

export default serializeActivityLogEntry;
