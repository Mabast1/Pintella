import { PRODUCT_NAME } from '../product-name'
import type { InviteMailer, OrgRole } from './types'

export type InviteMessage = Parameters<InviteMailer['sendInvite']>[0]

const RESEND_URL = 'https://api.resend.com/emails'
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Helvetica,Arial,sans-serif"

const ROLE_WORDS: Record<OrgRole, string> = {
  owner: 'an owner, with full control of the organization workspace',
  admin: 'an admin, who can invite people and manage the workspace',
  member: 'a member',
  guest: 'a guest, with limited access'
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

// One line, no control characters: these values also go into the subject.
function oneLine(value: string, max: number): string {
  return value
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ')
    .replace(/[\u00ad\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
}

function expiryDate(expiresAt: number): string {
  return new Date(expiresAt).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC'
  })
}

/** Only our own http(s) links go in the button; anything else is dropped. */
function safeLink(link: string): string {
  try {
    const url = new URL(link)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : ''
  } catch {
    return ''
  }
}

export function inviteEmail(message: InviteMessage): {
  subject: string
  html: string
  text: string
} {
  const org = oneLine(message.orgName, 80) || 'your organization'
  const inviter = oneLine(message.invitedBy ?? '', 120) || 'OctoTEK'
  const to = oneLine(message.to, 254)
  const link = safeLink(message.link)
  const until = expiryDate(message.expiresAt)
  const role = ROLE_WORDS[message.role] ?? ROLE_WORDS.member
  const subject = `Join ${org} on ${PRODUCT_NAME}`
  const lead = `${inviter} invited you to join ${org} on ${PRODUCT_NAME} as ${role}.`
  const terms = `This link works once, only for ${to}, and until ${until}. If you were not expecting it, you can ignore this email.`
  const text = [
    subject,
    '',
    lead,
    '',
    `Accept invite: ${link}`,
    '',
    terms,
    '',
    `${PRODUCT_NAME} by OctoTEK`
  ].join('\n')
  const e = escapeHtml
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${e(subject)}</title>
</head>
<body style="margin:0;padding:0;background:#F6EDE6;">
<div style="display:none;max-height:0;overflow:hidden;">${e(inviter)} invited you to ${e(org)}. The link works until ${e(until)}.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#F6EDE6;">
<tr><td align="center" style="padding:40px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:480px;">
<tr><td align="center" style="padding-bottom:24px;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td style="padding-right:12px;"><img src="https://portal.octotek.io/v1/brand/octotek-icon.png" width="44" height="44" alt="" style="display:block;border:0;border-radius:11px;"></td>
<td style="font-family:${FONT};font-size:22px;font-weight:700;letter-spacing:-0.02em;color:#2A2530;">${e(PRODUCT_NAME)}</td>
</tr></table>
</td></tr>
<tr><td style="background:#FFFFFF;border-radius:20px;padding:40px 36px;border:1px solid #EADFD8;font-family:${FONT};color:#2A2530;">
<h1 style="margin:0 0 10px;font-size:24px;line-height:1.25;letter-spacing:-0.02em;font-weight:700;color:#2A2530;">Join ${e(org)} on ${e(PRODUCT_NAME)}</h1>
<p style="margin:0 0 28px;font-size:15px;line-height:1.6;color:#6B6470;">${e(lead)}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" style="border-radius:12px;background:#F24E6E;">
<a href="${e(link)}" style="display:block;padding:14px 24px;font-size:16px;font-weight:600;color:#FFFFFF;text-decoration:none;border-radius:12px;">Accept invite</a>
</td></tr></table>
<p style="margin:28px 0 8px;font-size:13px;line-height:1.5;color:#6B6470;">Or copy this link into your browser:</p>
<div style="font-family:'SF Mono',Menlo,Consolas,monospace;font-size:13px;line-height:1.5;color:#2A2530;background:#FBF6F2;border:1px solid #EADFD8;border-radius:12px;padding:12px 14px;word-break:break-all;">${e(link)}</div>
<p style="margin:28px 0 0;font-size:13px;line-height:1.5;color:#8C8590;">${e(terms)}</p>
</td></tr>
<tr><td align="center" style="padding-top:24px;font-family:${FONT};font-size:12px;line-height:1.5;color:#8C8590;">
Sent by ${e(PRODUCT_NAME)} by OctoTEK to ${e(to)}
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>
`
  return { subject, html, text }
}

export function createResendMailer(options: {
  apiKey: string
  from: string
  fetchImpl?: typeof fetch
}): InviteMailer {
  const send = options.fetchImpl ?? fetch
  return {
    async sendInvite(message) {
      const { subject, html, text } = inviteEmail(message)
      const response = await send(RESEND_URL, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${options.apiKey}`,
          'content-type': 'application/json'
        },
        body: JSON.stringify({ from: options.from, to: [message.to], subject, html, text }),
        signal: AbortSignal.timeout(8000)
      })
      if (!response.ok) {
        // Status only: the answer body can echo the message, which holds the invite link.
        throw new Error(`resend_${response.status}`)
      }
    }
  }
}
