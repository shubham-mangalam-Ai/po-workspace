import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "../../../../lib/supabaseAdmin";
import { getCompaniesByPin } from "../../../../lib/projectData";

// Checks a PIN against every company's accessPin and, on a match, returns
// EVERY company that shares this PIN (a PIN can now legitimately map to
// more than one company/GST entity, e.g. one contractor running several
// companies out of the same office) -- never any other company's data,
// never the PIN itself.
export async function POST(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const pin = typeof body?.pin === "string" ? body.pin.trim() : "";
  if (!pin) return NextResponse.json({ ok: false }, { status: 400 });

  try {
    const supabase = getSupabaseAdmin();
    const group = await getCompaniesByPin(supabase, pin);
    if (!group.length) return NextResponse.json({ ok: false });
    const companies = group.map((c) => ({ id: c.id, name: c.name }));
    return NextResponse.json({
      ok: true,
      companies,
      // Kept for compatibility with anything still expecting a single
      // company: the first (and, for an un-grouped PIN, only) match.
      companyId: companies[0].id,
      companyName: companies[0].name,
    });
  } catch (err) {
    console.error("project verify-pin failed:", err);
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}
