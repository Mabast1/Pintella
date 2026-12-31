// A small static server for the demo sites that answers Range requests (206), so videos can seek
// the way they do on a real site. Usage: node static.cjs <port> <folder> [only these paths...]
const http = require('http')
const fs = require('fs')
const path = require('path')
const [port, folder] = [Number(process.argv[2]), path.resolve(process.argv[3] || '.')]
const only = process.argv.slice(4)
const TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.cjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.webm': 'video/webm',
  '.mp4': 'video/mp4',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml'
}
http
  .createServer((req, res) => {
    let pathname
    try {
      pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname)
    } catch {
      return res.writeHead(400).end()
    }
    if (only.length && !only.includes(pathname)) return res.writeHead(404).end('not found')
    let file = path.resolve(folder, '.' + pathname)
    const rel = path.relative(folder, file)
    // Stay inside the folder, and never serve dotfiles (.dev.vars holds a key) or recorded runs.
    if (rel.startsWith('..') || path.isAbsolute(rel)) return res.writeHead(403).end()
    if (
      rel
        .split(path.sep)
        .some((part) => part.startsWith('.') || part === 'runs' || part === 'node_modules')
    )
      return res.writeHead(403).end()
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html')
    if (!fs.existsSync(file)) return res.writeHead(404).end('not found')
    const size = fs.statSync(file).size
    const type = TYPES[path.extname(file)] || 'application/octet-stream'
    const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '')
    if (range) {
      const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]))
      const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1
      if ((!range[1] && !range[2]) || start >= size || start > end) {
        return res.writeHead(416, { 'Content-Range': `bytes */${size}` }).end()
      }
      res.writeHead(206, {
        'Content-Type': type,
        'Content-Range': `bytes ${start}-${end}/${size}`,
        'Content-Length': end - start + 1,
        'Accept-Ranges': 'bytes',
        'Access-Control-Allow-Origin': '*'
      })
      return fs.createReadStream(file, { start, end }).pipe(res)
    }
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': size,
      'Accept-Ranges': 'bytes',
      'Access-Control-Allow-Origin': '*'
    })
    fs.createReadStream(file).pipe(res)
  })
  .listen(port, '127.0.0.1')
