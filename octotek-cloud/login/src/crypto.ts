import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  timingSafeEqual
} from 'node:crypto'

export function base64Url(buffer: Buffer): string {
  return buffer.toString('base64').replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}

export function randomToken(bytes = 32): string {
  return base64Url(randomBytes(bytes))
}

export function sha256Base64Url(value: string): string {
  return base64Url(createHash('sha256').update(value).digest())
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

/** PKCE S256: the challenge sent to authorize must be the hash of the verifier sent to session. */
export function verifyPkce(challenge: string, verifier: string): boolean {
  return safeEqual(challenge, sha256Base64Url(verifier))
}

function keyFrom(secret: string): Buffer {
  return createHash('sha256').update(`octotek-login:${secret}`).digest()
}

/** AES-256-GCM; output is iv.tag.ciphertext in base64url. */
export function seal(plaintext: string, secret: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', keyFrom(secret), iv)
  const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  return [iv, cipher.getAuthTag(), body].map(base64Url).join('.')
}

export function unseal(sealed: string, secret: string): string {
  const [iv, tag, body] = sealed.split('.').map((part) => Buffer.from(part, 'base64url'))
  if (!iv || !tag || !body || iv.length !== 12 || tag.length !== 16) {
    throw new Error('sealed_value_malformed')
  }
  const decipher = createDecipheriv('aes-256-gcm', keyFrom(secret), iv, { authTagLength: 16 })
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8')
}
