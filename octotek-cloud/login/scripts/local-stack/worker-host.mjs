// Runs the worker (src/worker.ts) in Node: the same fetch handler Cloudflare calls, given a real
// Request and an env that points at the local stack.
import http from 'node:http'
import { mkdirSync, rmSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const CACHE = fileURLToPath(new URL('./.cache/', import.meta.url))
const ENTRY = fileURLToPath(new URL('../../src/worker.ts', import.meta.url))
const MAX_BODY = 8 * 1024 * 1024

/** Bundles the worker once per start, so the stack always runs the source as it is now. */
async function loadWorker() {
  mkdirSync(CACHE, { recursive: true })
  const outfile = `${CACHE}worker-${process.pid}-${Date.now()}.mjs`
  await build({
    entryPoints: [ENTRY],
    outfile,
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node20',
    logLevel: 'error'
  })
  try {
    return (await import(pathToFileURL(outfile).href)).default
  } finally {
    rmSync(outfile, { force: true })
  }
}

export async function createWorkerServer({ env, publicUrl }) {
  const worker = await loadWorker()
  return http.createServer(async (incoming, outgoing) => {
    try {
      const chunks = []
      let size = 0
      for await (const chunk of incoming) {
        size += chunk.length
        if (size > MAX_BODY) {
          outgoing.writeHead(413).end()
          return
        }
        chunks.push(chunk)
      }
      const headers = new Headers()
      for (const [name, value] of Object.entries(incoming.headers)) {
        for (const one of Array.isArray(value) ? value : [value]) {
          if (one !== undefined) headers.append(name, one)
        }
      }
      // What Cloudflare adds in front of a worker.
      headers.set('cf-connecting-ip', incoming.socket.remoteAddress ?? '127.0.0.1')
      const hasBody = !['GET', 'HEAD'].includes(incoming.method)
      const request = new Request(new URL(incoming.url, publicUrl), {
        method: incoming.method,
        headers,
        body: hasBody ? Buffer.concat(chunks) : undefined,
        redirect: 'manual'
      })
      const pending = []
      const response = await worker.fetch(request, env, { waitUntil: (work) => pending.push(work) })
      outgoing.statusCode = response.status
      const cookies = response.headers.getSetCookie()
      response.headers.forEach((value, name) => {
        if (name !== 'set-cookie') outgoing.setHeader(name, value)
      })
      if (cookies.length > 0) outgoing.setHeader('set-cookie', cookies)
      outgoing.end(Buffer.from(await response.arrayBuffer()))
      await Promise.allSettled(pending)
    } catch (error) {
      console.error('local worker host:', error)
      if (!outgoing.headersSent) outgoing.writeHead(500)
      outgoing.end()
    }
  })
}
