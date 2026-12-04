// Edge Function: rep-track
// Background location upload for reps. The Android app holds a random per-device token (only its SHA-256 is stored).
//  - register (needs the rep's login JWT): creates a device token, revoking the rep's older ones
//  - revoke   (login JWT or device token): disables the token(s)  [logout]
//  - upload   (device token): inserts a batch of GPS points into rep_locations
//  - notifications (device token): the rep's shipment notifications newer than `after` (or the latest id with init=true)
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

async function sha256(s: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
function newToken() {
  const a = new Uint8Array(32);
  crypto.getRandomValues(a);
  return Array.from(a).map((b) => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: "bad request" }, 400); }
  const action = String(body.action ?? "");

  // ---- who is calling: login JWT (register/revoke) ----
  async function jwtRep() {
    const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!jwt) return null;
    const { data, error } = await admin.auth.getUser(jwt);
    if (error || !data?.user) return null;
    const { data: me } = await admin.from("profiles").select("id, username, role, approved").eq("id", data.user.id).maybeSingle();
    return me ?? null;
  }

  if (action === "register") {
    const me = await jwtRep();
    if (!me || me.role !== "rep" || !me.approved) return json({ error: "forbidden" }, 403);
    await admin.from("rep_devices").update({ revoked: true }).eq("rep_id", me.id).eq("revoked", false);
    const token = newToken();
    const { error } = await admin.from("rep_devices").insert({ rep_id: me.id, token_hash: await sha256(token) });
    if (error) return json({ error: "failed" }, 500);
    return json({ token });
  }

  if (action === "revoke") {
    const devToken = String(body.token ?? "");
    if (devToken) {
      await admin.from("rep_devices").update({ revoked: true }).eq("token_hash", await sha256(devToken));
      return json({ ok: true });
    }
    const me = await jwtRep();
    if (!me) return json({ error: "forbidden" }, 401);
    await admin.from("rep_devices").update({ revoked: true }).eq("rep_id", me.id).eq("revoked", false);
    return json({ ok: true });
  }

  if (action === "upload") {
    const devToken = String(body.token ?? "");
    if (devToken.length < 32) return json({ error: "unauthorized" }, 401);
    const { data: dev } = await admin.from("rep_devices").select("id, rep_id, revoked").eq("token_hash", await sha256(devToken)).maybeSingle();
    if (!dev || dev.revoked) return json({ error: "unauthorized" }, 401);
    const { data: me } = await admin.from("profiles").select("id, username, role, approved").eq("id", dev.rep_id).maybeSingle();
    if (!me || me.role !== "rep" || !me.approved) return json({ error: "unauthorized" }, 403);

    const pts = Array.isArray(body.points) ? (body.points as Record<string, unknown>[]).slice(0, 100) : [];
    const now = Date.now();
    const rows: Record<string, unknown>[] = [];
    for (const p of pts) {
      const lat = Number(p.lat), lng = Number(p.lng), t = Number(p.t);
      if (!isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) continue;
      if (!isFinite(t) || t > now + 5 * 60000 || t < now - 24 * 3600000) continue;
      const b = Number(p.b);
      rows.push({
        rep_id: me.id,
        rep_name: me.username,
        lat, lng,
        status: "active",
        battery_level: isFinite(b) && b >= 0 && b <= 100 ? b : null,
        timestamp: new Date(t).toISOString(),
      });
    }
    if (rows.length) {
      const { error } = await admin.from("rep_locations").insert(rows);
      if (error) return json({ error: "failed" }, 500);
    }
    await admin.from("rep_devices").update({ last_seen: new Date().toISOString() }).eq("id", dev.id);
    return json({ ok: true, saved: rows.length });
  }

  if (action === "notifications") {
    const devToken = String(body.token ?? "");
    if (devToken.length < 32) return json({ error: "unauthorized" }, 401);
    const { data: dev } = await admin.from("rep_devices").select("id, rep_id, revoked").eq("token_hash", await sha256(devToken)).maybeSingle();
    if (!dev || dev.revoked) return json({ error: "unauthorized" }, 401);
    const { data: me } = await admin.from("profiles").select("id, username, role, approved").eq("id", dev.rep_id).maybeSingle();
    if (!me || me.role !== "rep" || !me.approved) return json({ error: "unauthorized" }, 403);
    await admin.from("rep_devices").update({ last_seen: new Date().toISOString() }).eq("id", dev.id);
    if (body.init === true) {
      const { data: m } = await admin.from("rep_notifications").select("id").eq("rep_name", me.username).order("id", { ascending: false }).limit(1);
      return json({ max: (m && m[0] && m[0].id) || 0 });
    }
    const after = Number(body.after);
    const { data: rows, error } = await admin.from("rep_notifications")
      .select("id, kind, daily, invoice_code, title, body")
      .eq("rep_name", me.username).gt("id", isFinite(after) ? after : 0)
      .order("id", { ascending: true }).limit(200);
    if (error) return json({ error: "failed" }, 500);
    return json({ rows: rows ?? [] });
  }

  return json({ error: "unknown action" }, 400);
});
