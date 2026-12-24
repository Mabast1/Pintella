import { describe, expect, it } from 'vitest'
import { createHash, createPublicKey, randomBytes, verify } from 'node:crypto'
import { createHandler } from '../src/handler'
import { config, fakeAuth, memoryArtifacts, memoryStore, user } from './fakes'

const BASE = 'https://login.example.test'

function relayRequest(token: string, body: unknown) {
  return new Request(`${BASE}/v1/desktop/auth/relay-token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify(body)
  })
}

describe('relay tokens', () => {
  it('mints an ES256 token for the caller own host that verifies against the JWKS', async () => {
    const auth = fakeAuth()
    const handle = createHandler({
      config,
      auth,
      store: memoryStore(),
      artifacts: memoryArtifacts(),
      now: () => 1_000_000
    })
    const { accessToken } = await auth.refresh('refresh-1')
    const hostKey = randomBytes(32)
    const relayHostId = createHash('sha256').update(hostKey).digest('base64url').slice(0, 16)

    const response = await handle(
      relayRequest(accessToken, { relayHostId, hostPublicKeyB64: hostKey.toString('base64') })
    )
    expect(response.status).toBe(200)
    const { relayToken, expiresAt } = (await response.json()) as {
      relayToken: string
      expiresAt: number
    }
    expect(expiresAt).toBe(1_000_000 + 15 * 60_000)

    const jwks = (await (await handle(new Request(`${BASE}/.well-known/jwks.json`))).json()) as {
      keys: Record<string, string>[]
    }
    const [h, p, s] = relayToken.split('.')
    const header = JSON.parse(Buffer.from(h, 'base64url').toString())
    const jwk = jwks.keys.find((k) => k.kid === header.kid)!
    const publicKey = createPublicKey({ key: jwk as never, format: 'jwk' })
    expect(
      verify(
        'sha256',
        Buffer.from(`${h}.${p}`),
        { key: publicKey, dsaEncoding: 'ieee-p1363' },
        Buffer.from(s, 'base64url')
      )
    ).toBe(true)
    expect(header.alg).toBe('ES256')
    const claims = JSON.parse(Buffer.from(p, 'base64url').toString())
    expect(claims).toMatchObject({
      iss: BASE,
      aud: 'orca-relay',
      sub: user.id,
      prof: user.id,
      org: user.id,
      relayHostId,
      purpose: 'host-control',
      exp: 1_900
    })
  })

  it('refuses a host id that does not come from the given host key', async () => {
    const auth = fakeAuth()
    const handle = createHandler({
      config,
      auth,
      store: memoryStore(),
      artifacts: memoryArtifacts(),
      now: () => 1_000_000
    })
    const { accessToken } = await auth.refresh('refresh-1')
    const response = await handle(
      relayRequest(accessToken, {
        relayHostId: 'AAAAAAAAAAAAAAAA',
        hostPublicKeyB64: randomBytes(32).toString('base64')
      })
    )
    expect(response.status).toBe(400)
  })
})
