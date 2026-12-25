import { OCTOPUS_PATH } from '../../login/src/logo'

const esc = (value: string) => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)

const STYLE = `:root{color-scheme:light dark;--bg:#f6f5f7;--card:#fff;--text:#1c1a20;--soft:#5f5a68;--line:#dcd8e0}
@media(prefers-color-scheme:dark){:root{--bg:#141217;--card:#1e1b22;--text:#f3f0f5;--soft:#b3acbb;--line:#3a3540}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:16px/1.5 system-ui,sans-serif}
main{max-width:480px;margin:0 auto;padding:48px 20px}header{display:flex;align-items:center;gap:10px;font-weight:600;margin-bottom:24px}svg{width:28px;height:30px}
section{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:24px}h1{font-size:22px;line-height:1.3;margin:0 0 8px}p{margin:0;color:var(--soft)}`

const HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy':
    "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
}

/** The only kind of page here: signing in and saying yes happen in the portal. */
export function message(status: number, title: string, text: string): Response {
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title><style>${STYLE}</style></head><body><main><header><svg viewBox="0 0 770 811" aria-hidden="true"><path fill="#F24E6E" fill-rule="evenodd" d="${OCTOPUS_PATH}"/></svg>Pintella™</header><section><h1>${esc(title)}</h1><p>${esc(text)}</p></section></main></body></html>`,
    { status, headers: HEADERS }
  )
}
