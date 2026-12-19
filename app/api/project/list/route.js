import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "../../../../lib/supabaseAdmin";
import {
  verifyCompanyInPinGroup,
  getCompaniesByPin,
  getRequests,
  getSettingsValue,
  sanitizeRequestForProject,
} from "../../../../lib/projectData";

function publicCompany(c) {
  return {
    id: c.id,
    name: c.name,
    siteAddress: c.siteAddress || "",
    siteContactPerson: c.siteContactPerson || "",
    siteContactMobile: c.siteContactMobile || "",
  };
}

// Re-verifies the PIN on every call (not just at login). A PIN may now
// cover a GROUP of companies (several GST entities sharing one project
// access PIN), so this returns every company in that group -- for the
// company-select dropdown -- plus every request belonging to ANY company
// in the group, each tagged with its own companyId/company name so the
// dashboard can show the correct one per request. Never the vendor list,
// never companies outside the group, never pricing.
export async function POST(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const { companyId, pin } = body || {};
  if (!companyId || !pin) {
    return NextResponse.json({ error: "Missing companyId or pin" }, { status: 400 });
  }

  try {
    const supabase = getSupabaseAdmin();
    // Confirms companyId genuinely belongs to a company this pin unlocks.
    const activeCompany = await verifyCompanyInPinGroup(supabase, companyId, pin);
    if (!activeCompany) return NextResponse.json({ error: "Invalid access" }, { status: 401 });

    const group = await getCompaniesByPin(supabase, pin);
    const groupIds = new Set(group.map((c) => c.id));
    const nameById = Object.fromEntries(group.map((c) => [c.id, c.name]));

    const [allRequests, settingsValue] = await Promise.all([
      getRequests(supabase),
      getSettingsValue(supabase),
    ]);
    const requests = allRequests
      .filter((r) => groupIds.has(r.companyId))
      .map((r) => ({ ...sanitizeRequestForProject(r), companyName: nameById[r.companyId] || "" }));

    return NextResponse.json({
      ok: true,
      company: publicCompany(activeCompany),
      companies: group.map(publicCompany),
      requests,
      quickItems: Array.isArray(settingsValue.quickItems) ? settingsValue.quickItems : [],
      materialCategories: Array.isArray(settingsValue.materialCategories) ? settingsValue.materialCategories : [],
      officeOptions: Array.isArray(settingsValue.officeOptions) ? settingsValue.officeOptions : [],
    });
  } catch (err) {
    console.error("project list failed:", err);
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}
