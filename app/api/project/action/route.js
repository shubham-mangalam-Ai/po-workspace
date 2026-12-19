import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "../../../../lib/supabaseAdmin";
import {
  verifyCompanyInPinGroup,
  getCompaniesByPin,
  getRequests,
  saveRequests,
  sanitizeRequestForProject,
} from "../../../../lib/projectData";

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}
function todayStr() {
  const d = new Date();
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
}

// The only three things a project/company session is allowed to do:
// raise a new request for ITSELF, cancel its OWN still-pending request,
// or confirm receipt on its OWN generated PO. Every branch re-verifies the
// PIN against companyId and re-checks that the target request actually
// belongs to that company before touching anything.
export async function POST(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const { companyId, pin, action } = body || {};
  if (!companyId || !pin || !action) {
    return NextResponse.json({ error: "Missing fields" }, { status: 400 });
  }

  try {
    const supabase = getSupabaseAdmin();
    // companyId here authenticates the SESSION (proves this pin unlocks at
    // least this one company); the group it belongs to is what everything
    // below is actually scoped to, since one pin can now cover several
    // companies.
    const company = await verifyCompanyInPinGroup(supabase, companyId, pin);
    if (!company) return NextResponse.json({ error: "Invalid access" }, { status: 401 });

    const group = await getCompaniesByPin(supabase, pin);
    const groupIds = new Set(group.map((c) => c.id));

    const allRequests = await getRequests(supabase);

    if (action === "submit") {
      const {
        requestedBy,
        materialCategory,
        office,
        items,
        siteAddress,
        siteContactPerson,
        siteContactMobile,
        targetCompanyId,
      } = body;
      if (!requestedBy || !String(requestedBy).trim()) {
        return NextResponse.json({ error: "Enter your name" }, { status: 400 });
      }
      if (!materialCategory || !String(materialCategory).trim()) {
        return NextResponse.json({ error: "Select a material category" }, { status: 400 });
      }
      if (!office || !String(office).trim()) {
        return NextResponse.json({ error: "Select an office" }, { status: 400 });
      }
      // Which company (GST entity) this specific PO is for -- the
      // dropdown's selection when the pin covers more than one company.
      // Re-validated against the group here, server-side, so a tampered
      // or stale value from the client can never attribute a PO to a
      // company outside this pin's group.
      const chosenCompanyId = targetCompanyId && groupIds.has(targetCompanyId) ? targetCompanyId : company.id;
      const targetCompany = group.find((c) => c.id === chosenCompanyId) || company;

      const cleanItems = (Array.isArray(items) ? items : [])
        .filter((it) => it && String(it.description || "").trim())
        .map((it) => ({
          id: uid(),
          description: String(it.description).trim(),
          qty: it.qty === "" || it.qty === undefined ? 1 : it.qty,
          unit: it.unit || "pkt",
          rate: "",
          gstPercent: 18,
        }));
      if (!cleanItems.length) {
        return NextResponse.json({ error: "Add at least one material line" }, { status: 400 });
      }

      const newReq = {
        id: uid(),
        createdAt: Date.now(),
        requestedBy: String(requestedBy).trim(),
        companyId: targetCompany.id, // the company picked in the dropdown -- re-validated against the pin's group above
        vendorId: "", // vendor is chosen by admin while pricing, not by the requester
        category: `${String(materialCategory).trim()} — ${String(office).trim()}`,
        materialCategory: String(materialCategory).trim(),
        office: String(office).trim(),
        poNo: "",
        requestDate: todayStr(),
        poDate: "",
        siteAddress: siteAddress || targetCompany.siteAddress || "",
        siteContactPerson: siteContactPerson || targetCompany.siteContactPerson || "",
        siteContactMobile: siteContactMobile || targetCompany.siteContactMobile || "",
        items: cleanItems,
        transportNote: "Including",
        additionalTerms: "",
        status: "pending",
        pricedBy: "",
        generatedAt: null,
        materialReceivedBy: "",
        materialReceivedAt: null,
      };

      await saveRequests(supabase, [newReq, ...allRequests]);
      return NextResponse.json({ ok: true, request: sanitizeRequestForProject(newReq) });
    }

    if (action === "update") {
      // Lets the requesting company edit their own STILL-PENDING request's
      // materials (description/qty/unit) -- never rate or gstPercent,
      // which only exist once admin starts pricing, and never once
      // status has moved past "pending" (at that point admin is already
      // working on it via Process POs, so the item list is locked here).
      // "its own" now means any company in this pin's group, not just the
      // single company used to log in.
      const { requestId, items } = body;
      const target = allRequests.find((r) => r.id === requestId);
      if (!target || !groupIds.has(target.companyId)) {
        return NextResponse.json({ error: "Not found" }, { status: 404 });
      }
      if (target.status !== "pending") {
        return NextResponse.json({ error: "Only a still-pending request can be edited" }, { status: 400 });
      }
      const cleanItems = (Array.isArray(items) ? items : [])
        .filter((it) => it && String(it.description || "").trim())
        .map((it) => {
          const existing = target.items.find((x) => x.id === it.id);
          return {
            id: existing ? existing.id : uid(),
            description: String(it.description).trim(),
            qty: it.qty === "" || it.qty === undefined ? 1 : it.qty,
            unit: it.unit || "pkt",
            rate: existing ? existing.rate : "",
            gstPercent: existing ? existing.gstPercent : 18,
          };
        });
      if (!cleanItems.length) {
        return NextResponse.json({ error: "Add at least one material line" }, { status: 400 });
      }
      const next = allRequests.map((r) => (r.id === requestId ? { ...r, items: cleanItems } : r));
      await saveRequests(supabase, next);
      return NextResponse.json({ ok: true });
    }

    if (action === "cancel") {
      const { requestId } = body;
      const target = allRequests.find((r) => r.id === requestId);
      if (!target || !groupIds.has(target.companyId)) {
        return NextResponse.json({ error: "Not found" }, { status: 404 });
      }
      if (target.status !== "pending") {
        return NextResponse.json({ error: "Only a still-pending request can be cancelled" }, { status: 400 });
      }
      await saveRequests(supabase, allRequests.filter((r) => r.id !== requestId));
      return NextResponse.json({ ok: true });
    }

    if (action === "markReceived") {
      const { requestId, byName } = body;
      if (!byName || !String(byName).trim()) {
        return NextResponse.json({ error: "Enter your name" }, { status: 400 });
      }
      const target = allRequests.find((r) => r.id === requestId);
      if (!target || !groupIds.has(target.companyId)) {
        return NextResponse.json({ error: "Not found" }, { status: 404 });
      }
      if (target.status !== "generated") {
        return NextResponse.json({ error: "This request isn't ready to confirm yet" }, { status: 400 });
      }
      const next = allRequests.map((r) =>
        r.id === requestId
          ? { ...r, status: "received", materialReceivedBy: String(byName).trim(), materialReceivedAt: Date.now() }
          : r
      );
      await saveRequests(supabase, next);
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (err) {
    console.error("project action failed:", err);
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}
