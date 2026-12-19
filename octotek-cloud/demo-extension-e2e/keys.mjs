import { webcrypto as c } from 'node:crypto'
import fs from 'node:fs'
const kp = await c.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
  'sign',
  'verify'
])
const pub = await c.subtle.exportKey('jwk', kp.publicKey)
const priv = await c.subtle.exportKey('jwk', kp.privateKey)
fs.writeFileSync(
  'jwks.json',
  JSON.stringify({ keys: [{ ...pub, kid: 'k1', alg: 'ES256', use: 'sig' }] })
)
const b64 = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url')
const head = b64({ alg: 'ES256', kid: 'k1', typ: 'JWT' })
const body = b64({
  iss: 'http://127.0.0.1:8790',
  aud: 'orca-connector',
  sub: 'acct-demo-1',
  exp: Math.floor(Date.now() / 1000) + 86400
})
const sig = Buffer.from(
  await c.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    kp.privateKey,
    Buffer.from(`${head}.${body}`)
  )
).toString('base64url')
fs.writeFileSync('jwt.txt', `${head}.${body}.${sig}`)
