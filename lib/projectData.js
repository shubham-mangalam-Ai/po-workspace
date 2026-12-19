// Shared helpers for the project/company-scoped API routes
// (app/api/project/*). Kept separate from the general-purpose
// app/api/kv/route.js because project routes need row-level filtering
// (only this company's requests) and field-level sanitizing (no pricing,
// no vendor bank details) -- a plain key/value GET can't do either safely.

export async function getCompanies(supabase) {
  const { data, error } = await supabase
    .from("po_workspace")
    .select("value")
    .eq("key", "companies")
    .maybeSingle();
  if (error) throw error;
  return Array.isArray(data?.value) ? data.value : [];
}

export async function getRequests(supabase) {
  const { data, error } = await supabase
    .from("po_workspace")
    .select("value")
    .eq("key", "requests")
    .maybeSingle();
  if (error) throw error;
  return Array.isArray(data?.value) ? data.value : [];
}

export async function saveRequests(supabase, requests) {
  const { error } = await supabase
    .from("po_workspace")
    .upsert({ key: "requests", value: requests }, { onConflict: "key" });
  if (error) throw error;
}

export async function getSettingsValue(supabase) {
  const { data, error } = await supabase
    .from("po_workspace")
    .select("value")
    .eq("key", "settings")
    .maybeSingle();
  if (error) throw error;
  return data?.value || {};
}

// Returns the full company record if `pin` matches that company's
// accessPin, otherwise null. A blank/unset accessPin never matches
// anything (so a company admin hasn't configured yet simply can't be
// logged into, rather than accidentally matching an empty PIN).
export async function verifyCompanyAccess(supabase, companyId, pin) {
  if (!companyId || !pin) return null;
  const companies = await getCompanies(supabase);
  const company = companies.find((c) => c.id === companyId);
  if (!company) return null;
  const accessPin = typeof company.accessPin === "string" ? company.accessPin.trim() : "";
  if (!accessPin || accessPin !== pin) return null;
  return company;
}

// Multiple companies can intentionally share one project-access PIN (e.g.
// one contractor running several GST entities out of the same site/office).
// This returns EVERY company whose accessPin matches, so a single PIN can
// resolve to a whole group instead of assuming a 1-to-1 mapping. Returns an
// empty array if the PIN matches nothing.
export async function getCompaniesByPin(supabase, pin) {
  const trimmedPin = typeof pin === "string" ? pin.trim() : "";
  if (!trimmedPin) return [];
  const companies = await getCompanies(supabase);
  return companies.filter((c) => {
    const accessPin = typeof c.accessPin === "string" ? c.accessPin.trim() : "";
    return accessPin && accessPin === trimmedPin;
  });
}

// Verifies that `companyId` is one of the companies that `pin` legitimately
// grants access to (i.e. it belongs to that PIN's group), and returns that
// company record. This re-checks the PIN itself (not just group
// membership), so a stale/forged companyId from the client can never slip
// through even if it happens to be a real company id.
export async function verifyCompanyInPinGroup(supabase, companyId, pin) {
  if (!companyId || !pin) return null;
  const group = await getCompaniesByPin(supabase, pin);
  return group.find((c) => c.id === companyId) || null;
}

// What a project/company dashboard is allowed to see for one of its own
// requests: never rate, gstPercent, computed amounts, vendor, transport
// cost, or admin notes -- only what's needed to track status.
export function sanitizeRequestForProject(r) {
  return {
    id: r.id,
    createdAt: r.createdAt,
    requestedBy: r.requestedBy,
    companyId: r.companyId,
    category: r.category,
    materialCategory: r.materialCategory || "",
    office: r.office || "",
    poNo: r.status === "pending" ? "" : r.poNo,
    poDate: r.status === "pending" ? "" : r.poDate,
    requestDate: r.requestDate,
    siteAddress: r.siteAddress,
    siteContactPerson: r.siteContactPerson,
    siteContactMobile: r.siteContactMobile,
    items: (r.items || []).map((it) => ({ id: it.id, description: it.description, qty: it.qty, unit: it.unit })),
    status: r.status,
    materialReceivedBy: r.materialReceivedBy,
    materialReceivedAt: r.materialReceivedAt,
  };
}
