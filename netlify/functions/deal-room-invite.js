// ============================================================================
// PEGASUS NETWORK — Deal Room Invitation Emailer
// netlify/functions/deal-room-invite.js
//
// Authenticated POST endpoint called after invite_deal_room_participant() RPC.
// Verifies the caller's Supabase JWT + room ownership (or admin), loads the
// participant row from Postgres (so target email & token cannot be spoofed),
// and sends a branded invitation email via Resend.
//
// Always returns the canonical invite_url so the owner can also copy/share it.
// Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, PEGASUS_RESEND_API_KEY|RESEND_API_KEY
// ============================================================================
"use strict";

function getCreateClient() {
  return require("@supabase/supabase-js").createClient;
}

const ORIGIN = (process.env.SITE_URL || "https://pegasuscapitalnetwork.com").replace(/\/$/, "");
const FROM = "Pegasus Capital Network <hello@pegasuscapitalnetwork.com>";
const REPLY_TO = "info@pegasuscapitalnetwork.com";

function esc(v) {
  return String(v == null ? "" : v)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function resp(statusCode, obj) {
  return {
    statusCode,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow",
    },
    body: JSON.stringify(obj),
  };
}

function buildInviteUrl(roomId, token, isExternal, origin = ORIGIN) {
  const base = String(origin || ORIGIN).replace(/\/$/, "");
  const roomPath = `/deal-room.html?id=${encodeURIComponent(roomId)}&invite=${encodeURIComponent(token)}`;
  if (isExternal) {
    return `${base}/signup.html?next=${encodeURIComponent(roomPath)}`;
  }
  return `${base}${roomPath}`;
}

function buildInviteEmail({ inviterName, roomName, role, requireNda, note, inviteUrl }) {
  const safeInviter = inviterName || "A Pegasus Capital Network member";
  const safeRoom = roomName || "Capital Workspace";
  const safeRole = role || "Capital Partner";
  const safeNote = (note || "").trim().slice(0, 500);
  const ndaLine = requireNda
    ? "This workspace requires a brief Confidentiality & NDA acknowledgment before opening the Document Vault."
    : "Documents and updates inside this workspace are restricted to invited participants.";

  const subject = `${safeInviter} invited you to a Pegasus Deal Room: ${safeRoom}`;
  const text = [
    `${safeInviter} invited you to collaborate as ${safeRole} inside "${safeRoom}" on Pegasus Capital Network.`,
    "",
    safeNote ? `Personal note: "${safeNote}"\n` : "",
    ndaLine,
    "",
    `Open workspace: ${inviteUrl}`,
    "",
    "Pegasus Capital Network facilitates member-directed collaboration and does not broker, lend, or verify participants.",
  ]
    .filter((line, i, arr) => !(line === "" && arr[i - 1] === ""))
    .join("\n");

  const html = `<!DOCTYPE html>
<html lang="en">
<body style="margin:0;padding:24px;background:#F4F6F9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#16202E">
  <div style="max-width:560px;margin:0 auto;background:#FFFFFF;border:1px solid #DCE3EC;border-radius:10px;overflow:hidden">
    <div style="background:#0B1626;padding:22px 28px;color:#FFFFFF">
      <div style="font-size:11px;letter-spacing:0.16em;text-transform:uppercase;color:#7FB0E8;font-family:monospace">Pegasus Capital Network · Deal Room</div>
      <h1 style="margin:8px 0 0;font-size:20px;font-weight:500;line-height:1.3">${esc(safeRoom)}</h1>
    </div>
    <div style="padding:26px 28px;font-size:14px;line-height:1.65;color:#2C3B4E">
      <p style="margin:0 0 14px"><strong>${esc(safeInviter)}</strong> invited you to collaborate in a protected Capital Workspace as <strong>${esc(safeRole)}</strong>.</p>
      ${safeNote ? `<div style="margin:14px 0;padding:12px 14px;background:#F5F8FC;border-left:3px solid #2B5580;border-radius:4px;font-size:13px;color:#1F2D3D">&ldquo;${esc(safeNote)}&rdquo;</div>` : ""}
      <p style="margin:0 0 22px;font-size:13px;color:#526173">${esc(ndaLine)}</p>
      <a href="${esc(inviteUrl)}" style="display:inline-block;padding:12px 22px;background:#1B3A5B;color:#FFFFFF;text-decoration:none;border-radius:6px;font-weight:600;font-size:14px">Open Capital Workspace &rarr;</a>
      <p style="margin:22px 0 0;font-size:11px;color:#737E8B;line-height:1.5">
        If the button doesn&rsquo;t open, copy this link:<br>
        <span style="word-break:break-all;color:#2B5580">${esc(inviteUrl)}</span>
      </p>
    </div>
    <div style="padding:14px 28px;background:#F8FAFC;border-top:1px solid #E6ECF2;font-size:11px;color:#737E8B;line-height:1.5">
      Member-directed invitation via Pegasus Capital Network. Verify all parties and terms independently.
    </div>
  </div>
</body>
</html>`;

  return { subject, text, html };
}

async function handler(event) {
  if (event.httpMethod !== "POST") {
    return resp(405, { ok: false, error: "Method Not Allowed" });
  }

  let body;
  try {
    body = JSON.parse(event.body || "{}");
  } catch {
    return resp(400, { ok: false, error: "Invalid JSON body" });
  }

  const roomId = String(body.deal_room_id || "").trim();
  const participantId = String(body.participant_id || "").trim();
  const note = String(body.note || "").trim().slice(0, 500);
  if (!roomId || !participantId) {
    return resp(400, { ok: false, error: "deal_room_id and participant_id are required" });
  }

  const sbUrl = process.env.SUPABASE_URL;
  const sbKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!sbUrl || !sbKey) {
    return resp(500, { ok: false, error: "Supabase service credentials not configured" });
  }

  const createClient = getCreateClient();
  const supabase = createClient(sbUrl, sbKey, { auth: { persistSession: false } });
  const authHeader = (event.headers && (event.headers.authorization || event.headers.Authorization)) || "";
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();
  if (!token) {
    return resp(401, { ok: false, error: "Missing auth token" });
  }

  const { data: userData, error: userErr } = await supabase.auth.getUser(token);
  const uid = userData && userData.user && userData.user.id;
  if (userErr || !uid) {
    return resp(401, { ok: false, error: "Invalid auth token" });
  }

  const [{ data: room, error: roomErr }, { data: callerProf }] = await Promise.all([
    supabase.from("deal_rooms").select("id, owner_id, name, require_nda").eq("id", roomId).maybeSingle(),
    supabase.from("profiles").select("full_name, is_admin, role").eq("id", uid).maybeSingle(),
  ]);

  if (roomErr || !room) {
    return resp(404, { ok: false, error: "Deal Room not found" });
  }

  const isAdmin = !!(callerProf && (callerProf.is_admin === true || callerProf.role === "admin"));
  if (room.owner_id !== uid && !isAdmin) {
    return resp(403, { ok: false, error: "Only the workspace owner can send invitations" });
  }

  const { data: part, error: partErr } = await supabase
    .from("deal_room_participants")
    .select("id, deal_room_id, user_id, email, display_name, role, status, invite_token")
    .eq("id", participantId)
    .eq("deal_room_id", roomId)
    .maybeSingle();

  if (partErr || !part) {
    return resp(404, { ok: false, error: "Participant record not found" });
  }
  if (part.status !== "invited" || !part.invite_token) {
    return resp(400, { ok: false, error: "Participant does not have an active invitation" });
  }

  let targetEmail = (part.email || "").trim().toLowerCase();
  if (!targetEmail && part.user_id) {
    const { data: targetProf } = await supabase
      .from("profiles")
      .select("email")
      .eq("id", part.user_id)
      .maybeSingle();
    targetEmail = (targetProf && targetProf.email ? targetProf.email : "").trim().toLowerCase();
  }

  const inviteUrl = buildInviteUrl(room.id, part.invite_token, !part.user_id);
  const resendKey = process.env.PEGASUS_RESEND_API_KEY || process.env.RESEND_API_KEY;

  if (!targetEmail || !resendKey) {
    return resp(200, {
      ok: true,
      emailed: false,
      reason: !targetEmail ? "no_target_email" : "resend_not_configured",
      invite_url: inviteUrl,
    });
  }

  const emailPayload = buildInviteEmail({
    inviterName: (callerProf && callerProf.full_name) || "A Pegasus Capital Network member",
    roomName: room.name,
    role: part.role,
    requireNda: !!room.require_nda,
    note,
    inviteUrl,
  });

  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: FROM,
        reply_to: REPLY_TO,
        to: [targetEmail],
        subject: emailPayload.subject,
        text: emailPayload.text,
        html: emailPayload.html,
      }),
      signal: AbortSignal.timeout(8000),
    });

    if (!r.ok) {
      const detail = await r.text().catch(() => "");
      console.error("[deal-room-invite] Resend error:", r.status, detail.slice(0, 200));
      return resp(200, {
        ok: true,
        emailed: false,
        reason: "email_provider_error",
        invite_url: inviteUrl,
      });
    }

    const sent = await r.json().catch(() => ({}));
    return resp(200, {
      ok: true,
      emailed: true,
      email_id: sent.id || null,
      invite_url: inviteUrl,
    });
  } catch (err) {
    console.error("[deal-room-invite] Send failed:", err && err.message);
    return resp(200, {
      ok: true,
      emailed: false,
      reason: "network_error",
      invite_url: inviteUrl,
    });
  }
}

module.exports = { handler, buildInviteUrl, buildInviteEmail, esc };
