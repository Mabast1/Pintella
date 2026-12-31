require('http')
  .createServer((q, s) => {
    const ms = Number(new URL(q.url, 'http://x').searchParams.get('ms')) || 1000
    setTimeout(() => {
      s.writeHead(200, { 'access-control-allow-origin': '*' })
      s.end('ok')
    }, ms)
  })
  .listen(8792)
