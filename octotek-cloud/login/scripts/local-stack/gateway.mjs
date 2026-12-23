// One address that looks like a Supabase project: /rest/v1 is the real PostgREST, /auth/v1 the
// auth stand-in. Like Supabase's own gateway it wants an API key on every call and, when a call
// has no Authorization header, uses the key as the token.
import http from 'node:http'
import { ANON_KEY, SERVICE_KEY } from './keys.mjs'

const MAX_BODY = 2 * 1024 * 1024
const HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'transfer-encoding',
  'host',
  'content-length'
])

function readBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    request.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY) {
        reject(new Error('body too large'))
        request.destroy()
      } else {
        chunks.push(chunk)
      }
    })
    request.on('end', () => resolve(Buffer.concat(chunks)))
    request.on('error', reject)
  })
}

export function listen(server, port) {
  return new Promise((resolve, reject) => {
    server.once('error', (error) =>
      reject(
        error.code === 'EADDRINUSE'
          ? Object.assign(
              new Error(
                `Port ${port} is already in use. Stop what is using it or pick another port.`
              ),
              { stack: '' }
            )
          : error
      )
    )
    server.listen(port, '127.0.0.1', () => resolve(server.address().port))
  })
}

export const close = (server) =>
  new Promise((resolve) => {
    server.close(() => resolve())
    server.closeAllConnections?.()
  })

export function createGateway({ auth, postgrestPort }) {
  return http.createServer(async (request, response) => {
    const url = new URL(request.url, 'http://gateway.local')
    const json = (status, value) => {
      response.writeHead(status, { 'content-type': 'application/json' })
      response.end(JSON.stringify(value))
    }
    try {
      if (url.pathname === '/__dev/last-code') {
        const sent = auth.lastCode(url.searchParams.get('email'))
        return sent
          ? json(200, sent)
          : json(404, { error: 'no code was sent to that address since the stack started' })
      }
      const apikey = request.headers.apikey
      if (apikey !== ANON_KEY && apikey !== SERVICE_KEY) {
        return json(401, { message: apikey ? 'Invalid API key' : 'No API key found in request' })
      }
      if (!request.headers.authorization) {
        request.headers.authorization = `Bearer ${apikey}`
      }
      const body = await readBody(request)
      if (url.pathname.startsWith('/auth/v1/')) {
        url.pathname = url.pathname.slice('/auth/v1'.length)
        return await auth.handle(request, response, url, body)
      }
      if (url.pathname.startsWith('/rest/v1/') || url.pathname === '/rest/v1') {
        const headers = {}
        for (const [name, value] of Object.entries(request.headers)) {
          if (!HOP_HEADERS.has(name) && name !== 'apikey') headers[name] = value
        }
        const path = url.pathname.slice('/rest/v1'.length) || '/'
        const upstream = await fetch(`http://127.0.0.1:${postgrestPort}${path}${url.search}`, {
          method: request.method,
          headers,
          body: ['GET', 'HEAD'].includes(request.method) ? undefined : body
        })
        const answer = {}
        upstream.headers.forEach((value, name) => {
          if (!HOP_HEADERS.has(name) && name !== 'content-encoding') answer[name] = value
        })
        response.writeHead(upstream.status, answer)
        return response.end(Buffer.from(await upstream.arrayBuffer()))
      }
      json(404, { message: 'The local stack serves /rest/v1 and /auth/v1 only' })
    } catch (error) {
      console.error('local gateway:', error.message)
      if (!response.headersSent) json(502, { message: 'local gateway failure' })
    }
  })
}
