/* Известия по имейл: Microsoft Graph (препоръчително) или SMTP (резервен вариант).
   Graph: приложение в Microsoft Entra с право Mail.Send (Application). Ключовете се задават като променливи на средата. */
'use strict';

function createGraphSender(env, fetchImpl = fetch) {
  const { MS_TENANT_ID: tenant, MS_CLIENT_ID: id, MS_CLIENT_SECRET: secret, MAIL_FROM: from } = env;
  if (!tenant || !id || !secret || !from) return null;
  let token = null, expires = 0;
  async function getToken() {
    if (token && Date.now() < expires - 60_000) return token;
    const res = await fetchImpl(`https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: id, client_secret: secret, scope: 'https://graph.microsoft.com/.default', grant_type: 'client_credentials' }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token) throw new Error(`вход в Microsoft: ${res.status} ${data.error_description || data.error || ''}`.trim());
    token = data.access_token; expires = Date.now() + (Number(data.expires_in) || 3600) * 1000;
    return token;
  }
  return async function send({ to, subject, text, replyTo }) {
    const recipients = String(to).split(/[;,]/).map(s => s.trim()).filter(Boolean).map(address => ({ emailAddress: { address } }));
    const res = await fetchImpl(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(from)}/sendMail`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${await getToken()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: { subject, body: { contentType: 'Text', content: text }, toRecipients: recipients, ...(replyTo ? { replyTo: [{ emailAddress: { address: replyTo } }] } : {}) }, saveToSentItems: true }),
    });
    if (!res.ok) { token = null; throw new Error(`Graph sendMail: ${res.status} ${(await res.text().catch(() => '')).slice(0, 300)}`); }
  };
}

function createSmtpSender(env) {
  if (!env.SMTP_HOST || !env.SMTP_USER) return null;
  try {
    const t = require('nodemailer').createTransport({
      host: env.SMTP_HOST, port: Number(env.SMTP_PORT) || 587, secure: false,
      auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
    });
    return ({ to, subject, text, replyTo }) => t.sendMail({ from: env.SMTP_USER, to, subject, text, ...(replyTo ? { replyTo } : {}) });
  } catch { console.warn('nodemailer липсва: SMTP известията са изключени.'); return null; }
}

/* notify(subject, lines): праща, ако има настроен начин, иначе само печата в конзолата. Никога не хвърля грешка. */
function createNotifier(env = process.env, fetchImpl = fetch) {
  const send = createGraphSender(env, fetchImpl) || createSmtpSender(env);
  const to = env.NOTIFY_TO || env.MAIL_FROM || env.SMTP_USER;
  const okMail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return async function notify(subject, lines, replyTo) {
    replyTo = okMail.test(replyTo || '') ? replyTo : undefined; // отговор директно към клиента
    const text = lines.filter(Boolean).join('\n');
    if (!send || !to) return console.log(`[известие] ${subject}\n${text}\n`);
    try { await send({ to, subject, text, replyTo }); }
    catch (e) { console.error('Имейлът не беше изпратен:', e.message); }
  };
}

module.exports = { createNotifier, createGraphSender };
