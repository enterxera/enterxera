export interface LegalEmailEnv {
  RESEND_API_KEY?: string;
  LEGAL_EMAIL_FROM?: string;
}

export interface LegalEmailField {
  label: string;
  value: string;
}

export interface LegalEmailPayload {
  to: string;
  replyTo?: string;
  subject: string;
  badge: string;
  title: string;
  referenceId: string;
  submittedAt: string;
  fields: LegalEmailField[];
  bodyTitle: string;
  bodyText: string;
  plainText: string;
}

function escapeHtml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildHtmlEmail(p: LegalEmailPayload): string {
  const rows = p.fields
    .filter((f) => f.value)
    .map(
      (f) => `
      <tr>
        <td style="padding:10px 14px;border-bottom:1px solid #e2e8f0;color:#475569;font-size:13px;font-weight:600;width:34%;vertical-align:top;">${escapeHtml(f.label)}</td>
        <td style="padding:10px 14px;border-bottom:1px solid #e2e8f0;color:#0f172a;font-size:13px;word-break:break-word;vertical-align:top;">${escapeHtml(f.value).replace(/\n/g, '<br/>')}</td>
      </tr>`,
    )
    .join('');

  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:24px;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#0f172a;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:640px;margin:0 auto;background:#ffffff;border:1px solid #cbd5e1;border-radius:12px;overflow:hidden;">
    <tr>
      <td style="background:#081124;padding:22px 24px;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-bottom:12px;">
          <tr>
            <td style="vertical-align:middle;">
              <img src="https://anime.enterxera.xyz/assets/aistudio/enterxera_logo.png" alt="EnterXEra Anime" width="38" height="38" style="display:inline-block;vertical-align:middle;border:0;outline:none;text-decoration:none;margin-right:10px;" />
              <span style="display:inline-block;vertical-align:middle;color:#ffffff;font-size:15px;font-weight:800;letter-spacing:0.04em;">EnterXEra <span style="color:#38bdf8;">ANIME</span></span>
            </td>
            <td style="text-align:right;vertical-align:middle;">
              <span style="display:inline-block;background:#0284c7;color:#ffffff;font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;padding:4px 10px;border-radius:999px;">
                ${escapeHtml(p.badge)}
              </span>
            </td>
          </tr>
        </table>
        <h1 style="margin:0;color:#ffffff;font-size:20px;line-height:1.3;font-weight:700;">${escapeHtml(p.title)}</h1>
        <p style="margin:6px 0 0;color:#94a3b8;font-size:12px;">Reference: <strong style="color:#38bdf8;">${escapeHtml(p.referenceId)}</strong> &nbsp;•&nbsp; ${escapeHtml(p.submittedAt)}</p>
      </td>
    </tr>
    <tr>
      <td style="padding:20px 24px 8px;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;">
          ${rows}
        </table>
      </td>
    </tr>
    <tr>
      <td style="padding:14px 24px 24px;">
        <div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:#475569;margin-bottom:8px;">${escapeHtml(p.bodyTitle)}</div>
        <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:14px 16px;font-size:13px;line-height:1.65;color:#1e293b;white-space:pre-wrap;word-break:break-word;">${escapeHtml(p.bodyText)}</div>
      </td>
    </tr>
    <tr>
      <td style="background:#f8fafc;border-top:1px solid #e2e8f0;padding:14px 24px;font-size:11px;color:#64748b;">
        Sent automatically from <strong>EnterXEra Anime</strong> (anime.enterxera.xyz). Reply directly to this email to respond to the sender.
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export async function sendLegalNotificationEmail(
  env: LegalEmailEnv,
  payload: LegalEmailPayload,
): Promise<boolean> {
  const apiKey = (env.RESEND_API_KEY || '').trim();
  if (!apiKey) return false;

  const fromAddr =
    (env.LEGAL_EMAIL_FROM || '').trim() || 'EnterXEra Legal Desk <noreply@enterxera.xyz>';

  const html = buildHtmlEmail(payload);
  const body = {
    from: fromAddr,
    to: [payload.to],
    ...(payload.replyTo ? { reply_to: payload.replyTo } : {}),
    subject: payload.subject,
    html,
    text: payload.plainText,
  };

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    if (res.ok) return true;
  } catch {
    // ignore network failure so user submission still succeeds
  }
  return false;
}
