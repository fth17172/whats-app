import webpush from "web-push";

const SB_URL = "https://rhjsvgyfrzxwkilqsghj.supabase.co";
const SB_KEY = "sb_publishable_mgXH_b7_EwI1JWlKjgzhvQ__yQnYJu8";

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  const { VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT = "mailto:admin@aether.local" } = process.env;
  if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) {
    return res.status(500).json({ error: "VAPID keys missing in Vercel Env" });
  }

  webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);

  const { to, title, body, room, kind = "message" } = req.body || {};
  if (!to) return res.status(400).json({ error: "Missing target user" });

  const r = await fetch(
    `${SB_URL}/rest/v1/push_subscriptions?user_name=eq.${encodeURIComponent(to)}&select=subscription`,
    { headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` } }
  );
  const rows = await r.json();
  if (!Array.isArray(rows) || !rows[0]?.subscription) {
    return res.status(404).json({ error: "No subscription" });
  }

  try {
    await webpush.sendNotification(
      rows[0].subscription,
      JSON.stringify({ title: title || "AETHER", body: body || "Yeni bildirim", room: room || "", kind })
    );
    return res.status(200).json({ ok: true });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
