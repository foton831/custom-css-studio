import { once } from 'node:events'
import { createServer } from 'node:http'

/** Separate loopback ports share one Chrome host grant but never one CSS record. */
async function site(label: 'a' | 'b') {
  const server = createServer((request, response) => {
    const path = request.url?.split('?')[0]
    response.setHeader('Cache-Control', 'no-store')
    if (path === '/favicon.ico') {
      response.writeHead(204).end()
      return
    }
    if (path === '/site.css' || path === '/cross.css') {
      response.setHeader('Content-Type', 'text/css')
      response.end(path === '/cross.css'
        ? '.private { --unreadable: red }'
        : ':root { --primary-color: #036; } body { background: white; color: black; outline: 0 none; }')
      return
    }
    if (path === '/fixture.js') {
      response.setHeader('Content-Type', 'text/javascript')
      response.end(`
        document.querySelector('#mutate').addEventListener('click', () => {
          const item = document.createElement('section')
          item.className = 'inserted-by-spa'
          document.body.append(item)
        })
        if (location.search === '?large') {
          const content = document.createDocumentFragment()
          for (let i = 0; i < 12000; i++) {
            const item = document.createElement('div')
            item.className = 'large-' + i
            content.append(item)
          }
          document.body.append(content)
        }
      `)
      return
    }
    response.setHeader('Content-Type', 'text/html; charset=utf-8')
    if (path === '/frame') {
      response.end('<!doctype html><link rel="stylesheet" href="/site.css"><body class="frame-only">Embedded page</body>')
      return
    }
    response.setHeader('Content-Security-Policy',
      "default-src 'self'; style-src 'self' http://127.0.0.1:*; script-src 'self'")
    response.end(`<!doctype html>
      <meta charset="utf-8">
      <title>CSS Studio fixture ${label}</title>
      <link rel="stylesheet" href="/site.css">
      <link rel="stylesheet" href="${ip}/cross.css">
      <script src="/fixture.js" defer></script>
      <body class="site-${label}">
        <nav class="navbar nav-item">
          <a id="2xl" href="/clicked">Do not navigate while picking</a>
        </nav>
        <article id="hero">
          <strong class="md:hover">Responsive</strong>
          <p id="repeated">First</p>
          <p id="repeated">Second</p>
          <span class="сайт has.dot">Unicode</span>
        </article>
        <label>Privacy check <input value="private-value"></label>
        <button id="mutate">Change page</button>
        <iframe src="/frame" title="Subframe"></iframe>
      </body>`)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Loopback server unavailable')
  const ip = `http://127.0.0.1:${address.port}`
  return { origin: `http://localhost:${address.port}`, ip, server }
}

export async function serveSites() {
  const [a, b] = await Promise.all([site('a'), site('b')])
  return {
    a: a.origin,
    b: b.origin,
    otherHost: a.ip,
    close() {
      for (const { server } of [a, b]) {
        server.close()
        server.closeAllConnections()
      }
    },
  }
}

if (import.meta.main) {
  const { a, b, otherHost } = await serveSites()
  console.log([a, b, otherHost, `${a}/?large`].join('\n'))
}
