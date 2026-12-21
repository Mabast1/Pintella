// Browser demo behavior suite: each check drives the real extension through the meetings worker
process.on('uncaughtException', (e) => {
  if (/No dialog is showing/.test(String(e && e.message))) return
  console.error(e)
  process.exit(1)
})
process.on('unhandledRejection', (e) => {
  if (/No dialog is showing/.test(String(e && e.message))) return
  console.error(e)
  process.exit(1)
})
// (owner steering route) and checks the page itself, not just what the tool says.
const { chromium } = require('playwright')
const fs = require('fs')
// Always test the extension as it is now, never a stale copy.
require('child_process').execFileSync('sh', ['prepare.sh', 'ext'], {
  cwd: __dirname,
  stdio: 'inherit'
})
const J = fs.readFileSync('jwt.txt', 'utf8')
const B = 'http://127.0.0.1:8787/v1/meetings'
const api = (method, path, body) =>
  fetch(B + path, {
    method,
    headers: { authorization: 'Bearer ' + J, 'content-type': 'application/json' },
    body: body && JSON.stringify(body)
  }).then(async (r) => {
    const t = await r.text()
    try {
      return JSON.parse(t)
    } catch {
      return t
    }
  })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const S = 'http://127.0.0.1:8791'
const results = []
// Starts the worker and test sites itself when they aren't running yet, and stops what it started.
const kids = []
// Each runs in its own process group, so wrangler's workerd child stops with it.
process.on('exit', () =>
  kids.forEach((c) => {
    try {
      process.kill(-c.pid, 'SIGTERM')
    } catch {}
  })
)
const alive = async (url) => {
  try {
    return (await fetch(url)).status < 500
  } catch {
    return false
  }
}
async function servers() {
  const path = require('path')
  const { spawn } = require('child_process')
  const H = __dirname
  const run = (cmd, args, opts) =>
    kids.push(spawn(cmd, args, { stdio: 'ignore', detached: true, ...opts }))
  if (!(await alive('http://127.0.0.1:8790/demo-extension-e2e/jwks.json')))
    run('node', [
      path.join(H, 'static.cjs'),
      '8790',
      path.join(H, '..'),
      '/demo-extension-e2e/jwks.json',
      '/demo-extension-e2e/site/suite/inner.html'
    ])
  if (!(await alive(S + '/lesson-app.html')))
    run('node', [path.join(H, 'static.cjs'), '8791', path.join(H, 'site')])
  if (!(await alive('http://127.0.0.1:8792/'))) run('node', ['slow.cjs'], { cwd: H })
  if (!(await alive('http://127.0.0.1:8787/v1/health'))) {
    const state = fs.mkdtempSync('/tmp/suite-state-')
    run(
      'npx',
      [
        'wrangler',
        'dev',
        '-c',
        '../demo-extension-e2e/wrangler.dev.jsonc',
        '--port',
        '8787',
        '--persist-to',
        state
      ],
      { cwd: path.join(H, '..', 'meetings'), env: { ...process.env, CI: '1' } }
    )
  }
  for (const url of ['http://127.0.0.1:8787/v1/health', S + '/lesson-app.html']) {
    const until = Date.now() + 120000
    while (!(await alive(url))) {
      if (Date.now() > until) throw new Error('not up: ' + url)
      await sleep(500)
    }
  }
}
;(async () => {
  await servers()
  // HOST=app runs the Pintella™ app's own demo browser (the real module, in Electron) instead of the extension.
  const APP = process.env.HOST === 'app'
  let ctx
  if (APP) {
    await api('PUT', '/account', {
      ownerName: 'Demo Owner',
      ownerEmails: ['owner@example.com'],
      timeZone: 'UTC',
      handle: 'demo'
    })
    await api('PUT', '/colleagues/bot-nova', {
      name: 'Nova',
      role: 'Guide',
      color: '#f24e6e',
      invitePolicy: 'owner'
    })
    require('child_process').execFileSync(
      'node',
      ['app-host/build.mjs', '/tmp/pintella-app-host/main.cjs'],
      { cwd: __dirname, stdio: 'inherit' }
    )
    const electron = require('path').join(
      __dirname,
      '..',
      '..',
      'node_modules',
      'electron',
      'dist',
      'electron'
    )
    kids.push(
      require('child_process').spawn(
        electron,
        [
          '--no-sandbox',
          '--remote-debugging-port=9333',
          `--force-device-scale-factor=${process.env.DSF || 1}`,
          '/tmp/pintella-app-host/main.cjs'
        ],
        {
          stdio: process.env.V ? 'inherit' : 'ignore',
          detached: true,
          env: {
            ...process.env,
            NODE_OPTIONS: '',
            JWT_FILE: __dirname + '/jwt.txt',
            ORCA_BACKGROUND_LAUNCH: '1'
          }
        }
      )
    )
    const until = Date.now() + 30000
    while (
      !(await api('GET', '/browsers')).browsers?.some((b) => b.online && /Pintella/.test(b.name))
    ) {
      if (Date.now() > until) throw new Error('app browser never connected')
      await sleep(500)
    }
    const app = await chromium.connectOverCDP('http://127.0.0.1:9333')
    const viewer = await chromium.launch({
      ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {})
    })
    const stageCtx = await viewer.newContext()
    ctx = {
      pages: () => app.contexts().flatMap((c) => c.pages()),
      newPage: () => stageCtx.newPage(),
      close: async () => {
        await viewer.close()
        await app.close().catch(() => {})
      }
    }
  } else {
    const ext = __dirname + '/ext'
    ctx = await chromium.launchPersistentContext('/tmp/e2e-profile-' + Date.now(), {
      headless: false,
      channel: 'chromium',
      viewport: null,
      ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}),
      args: [
        `--disable-extensions-except=${ext}`,
        `--load-extension=${ext}`,
        `--force-device-scale-factor=${process.env.DSF || 1}`
      ]
    })
    const sw =
      ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker', { timeout: 10000 }))
    sw.on('console', (m) => {
      if (process.env.V) console.log('[ext]', m.text())
    })
    await api('PUT', '/account', {
      ownerName: 'Demo Owner',
      ownerEmails: ['owner@example.com'],
      timeZone: 'UTC',
      handle: 'demo'
    })
    await api('PUT', '/colleagues/bot-nova', {
      name: 'Nova',
      role: 'Guide',
      color: '#f24e6e',
      invitePolicy: 'owner'
    })
    const pair = await api('POST', '/browsers')
    const connect = await ctx.newPage()
    await connect.goto(pair.url)
    await sleep(2500)
  }
  const meeting = 'preview-demo-0001'
  const shown = await api('PUT', `/${meeting}/stage/bot-nova`, {
    scenes: [
      { kind: 'browser', title: 'Suite', url: S + '/suite/lesson.html', allow: ['127.0.0.1:8790'] }
    ]
  })
  const stage = await ctx.newPage()
  await stage.setViewportSize({ width: 1280, height: 720 })
  await stage.goto(shown.previewUrl)
  await sleep(4000)
  const step = async (action) => {
    const r = await api('POST', `/${meeting}/stage/bot-nova/browser`, action)
    return String(r.text || JSON.stringify(r))
  }
  const demo = () => ctx.pages().find((p) => p.url().startsWith(S) && !p.url().includes('connect'))
  const id = (look, re) => {
    const m = re.exec(look)
    return m && m[1]
  }
  const check = async (name, fn) => {
    const t0 = Date.now()
    try {
      const detail = await fn()
      results.push({ name, ok: true, ms: Date.now() - t0, detail: detail || '' })
    } catch (e) {
      results.push({
        name,
        ok: false,
        ms: Date.now() - t0,
        detail: String(e.message || e).slice(0, 300)
      })
    }
    await stage.screenshot({ path: `suite-${results.length}.png` })
  }
  const expect = (cond, msg) => {
    if (!cond) throw new Error(msg)
  }
  const open = async (path) => {
    await step({ action: 'open', url: S + path })
    await sleep(800)
  }
  // Fully visible: inside the window, below sticky bars, inside every clipping box.
  const comfy = (sel) =>
    demo().evaluate((sel) => {
      const el = document.querySelector(sel)
      const r = el.getBoundingClientRect()
      let top = 0,
        bottom = innerHeight,
        left = 0,
        right = innerWidth
      for (const bar of document.querySelectorAll('header,.top,.cookie')) {
        const q = bar.getBoundingClientRect()
        const pos = getComputedStyle(bar).position
        if (pos === 'sticky' || pos === 'fixed') {
          if (q.top <= 2 && q.bottom < innerHeight / 2 && q.right > r.left && q.left < r.right)
            top = Math.max(top, q.bottom)
          if (q.bottom >= innerHeight - 2 && q.top > innerHeight / 2)
            bottom = Math.min(bottom, q.top)
        }
      }
      for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
        const s = getComputedStyle(a)
        if (/(auto|scroll|hidden)/.test(s.overflowX + s.overflowY)) {
          const q = a.getBoundingClientRect()
          top = Math.max(top, q.top)
          bottom = Math.min(bottom, q.bottom)
          left = Math.max(left, q.left)
          right = Math.min(right, q.right)
        }
      }
      const tall = r.height > bottom - top
      return {
        ok:
          (tall
            ? r.top >= top - 1 && r.top <= top + 60
            : r.top >= top - 1 && r.bottom <= bottom + 1) &&
          r.left >= left - 1 &&
          r.right <= right + 1,
        tall,
        r: [r.left, r.top, r.right, r.bottom].map(Math.round),
        v: [left, top, right, bottom].map(Math.round)
      }
    }, sel)
  // Every open demo page is read: an earlier check can leave a second tab of the same site open.
  const text = async (sel) =>
    (
      await Promise.all(
        ctx
          .pages()
          .filter((p) => p.url().startsWith(S) && !p.url().includes('connect'))
          .map((p) =>
            p.evaluate((sel) => document.querySelector(sel)?.textContent || '', sel).catch(() => '')
          )
      )
    ).join(' | ')

  // 1. Cut-off at the bottom (Mabast's lesson page): showing the video brings all of it into view.
  await check('show cut-off video brings it fully into view', async () => {
    let look = await step({ action: 'look' })
    await demo().evaluate(() => scrollTo(0, 620))
    await sleep(600)
    look = await step({ action: 'look' })
    const v = id(look, /(e\d+) video "[^"]*"/)
    expect(v, 'video not listed: ' + look.slice(0, 400))
    expect(/video "video, paused/.test(look), 'video state missing')
    const before = await comfy('#v')
    expect(
      !before.ok,
      'video was already fully in view; test setup wrong ' + JSON.stringify(before)
    )
    const r = await step({ action: 'show', element: v })
    const after = await comfy('#v')
    expect(after.ok, 'still cut off: ' + JSON.stringify(after) + ' ' + r.slice(0, 120))
    return `before ${JSON.stringify(before.r)}, after ${JSON.stringify(after.r)} in ${JSON.stringify(after.v)}`
  })
  // 2. Below the fold + sticky header: clicking a button far down scrolls it into view clear of the header.
  await check('click far-down button clears the sticky header', async () => {
    await demo().evaluate(() => scrollTo(0, 0))
    await sleep(500)
    const look = await step({ action: 'look' })
    const b = id(look, /(e\d+) button "Play lesson video"/)
    expect(!b, 'button below the fold should not be listed yet')
    let look2 = '',
      b2 = null
    for (let i = 0; i < 5 && !b2; i++) {
      look2 = await step({ action: 'scroll', direction: 'down', amount: 'page' })
      b2 =
        id(look2, /(e\d+) button "Play lesson video"/) ||
        id(look2, /(e\d+) button "Concept Overview"/)
    }
    expect(b2, 'button not found after scroll')
    const r = await step({ action: 'click', element: b2 })
    expect(/Done/.test(r), r.slice(0, 200))
    const note = await text('#note')
    expect(/Playing|Concept/.test(note), 'click did not land: ' + note)
    const c = await comfy('#' + (/Play/.test(r) ? 'play' : 'concept'))
    expect(c.ok, 'button not fully in view ' + JSON.stringify(c))
    return note
  })
  // 3. Under a sticky header: a part scrolled just under the header is brought back below it.
  await check('part hidden under sticky header is brought out', async () => {
    await demo().evaluate(() => {
      const h = document.querySelector('h1')
      scrollTo(0, h.getBoundingClientRect().top + scrollY - 40)
    })
    await sleep(500)
    const look = await step({ action: 'look' })
    const h = id(look, /(e\d+) heading "How Penguins/)
    if (h) {
      await step({ action: 'show', element: h })
    } else {
      const all = await step({ action: 'scroll', direction: 'up', amount: 'little' })
    }
    const c = await comfy('h1')
    expect(c.ok, 'heading still under header ' + JSON.stringify(c) + ' listed=' + !!h)
    return h ? 'listed as cut, shown' : 'not listed (hidden), scroll up revealed it'
  })
  // 4. Sidebar link at the very bottom of a fixed sidebar (its own scroller).
  await check('sidebar item at the bottom of a scrolling sidebar', async () => {
    const look = await step({ action: 'look' })
    expect(!/link "Feedback"/.test(look), 'Feedback should be scrolled out of the sidebar')
    const s = id(look, /(e\d+) link "Section 3"/)
    await step({ action: 'scroll', direction: 'down', amount: 'page', element: s })
    await step({ action: 'scroll', direction: 'down', amount: 'page', element: s })
    const look2 = await step({ action: 'look' })
    const f = id(look2, /(e\d+) link "Feedback"/)
    expect(f, 'Feedback not reachable')
    await step({ action: 'show', element: f })
    const c = await comfy('#feedback')
    expect(c.ok, JSON.stringify(c))
  })
  // 5. Horizontal carousel: a card off to the right is scrolled sideways into view, then opened.
  await check('carousel card off to the right', async () => {
    await open('/suite/carousel.html')
    let look = await step({ action: 'look' })
    let card = id(look, /(e\d+) clickable "Scrappy the Dancing Robot"/)
    if (!card) {
      const first = id(look, /(e\d+) clickable "Pirate Ship"/)
      for (let i = 0; i < 5 && !card; i++) {
        await step({ action: 'scroll', direction: 'right', amount: 'page', element: first })
        look = await step({ action: 'look' })
        card = id(look, /(e\d+) clickable "Scrappy the Dancing Robot"/)
      }
    }
    expect(card, 'Scrappy never listed')
    const r = await step({ action: 'click', element: card })
    expect(/Opened Scrappy/.test(await text('#out')), 'not opened: ' + r.slice(0, 150))
    const cards = await demo().evaluate(
      () =>
        [...document.querySelectorAll('.card')]
          .find((c) => /Scrappy/.test(c.textContent))
          .getBoundingClientRect().right <= innerWidth
    )
    expect(cards, 'card not fully in view')
  })
  // 6. App shell (WAC-like): body doesn't scroll, inner main does; cookie banner covers the bottom.
  await check('cookie banner reported, then accepted', async () => {
    await open('/suite/portal.html')
    const look = await step({ action: 'look' })
    const accept = id(look, /(e\d+) button "Accept"/)
    expect(accept, 'Accept not listed')
    const r = await step({ action: 'click', element: accept })
    expect(!(await demo().$('#cookie')), 'banner still there: ' + r.slice(0, 120))
  })
  await check('table row far down inside inner scroller opens side panel', async () => {
    let look = await step({ action: 'look' })
    let row = id(look, /(e\d+) clickable "Member 25[^"]*"/)
    for (let i = 0; i < 4 && !row; i++) {
      await step({ action: 'scroll', direction: 'down', amount: 'page' })
      look = await step({ action: 'look' })
      row = id(look, /(e\d+) clickable "Member 25[^"]*"/)
    }
    expect(row, 'Member 25 never listed')
    const r = await step({ action: 'click', element: row })
    expect(/Member 25/.test(await text('#pn')), 'panel not opened: ' + r.slice(0, 160))
    expect(/page changed/.test(r), 'did not report change')
    const top = await demo().evaluate(
      () => getComputedStyle(document.body).overflow + ' ' + document.documentElement.scrollTop
    )
    expect(/hidden 0/.test(top), 'shell scrolled (layout broken): ' + top)
  })
  await check('infinite list loads more at the end', async () => {
    let r = ''
    for (let i = 0; i < 8 && !/Late member/.test(r); i++) {
      r = await step({ action: 'scroll', direction: 'down', amount: 'page' })
    }
    expect(/Late member/.test(r), 'new rows not seen: ' + r.slice(0, 200))
  })
  await check('hover menu then pick item', async () => {
    await demo().evaluate(() => document.getElementById('main').scrollTo(0, 0))
    await sleep(400)
    let look = await step({ action: 'look' })
    const rep = id(look, /(e\d+) clickable "Reports ▾"/) || id(look, /(e\d+) [a-z]+ "Reports ▾"/)
    expect(rep, 'Reports not listed')
    const h = await step({ action: 'hover', element: rep })
    expect(/rests on/.test(h), 'hover failed: ' + h.slice(0, 160))
    const item = id(h, /(e\d+) link "Orders report"/)
    expect(item, 'submenu item not listed after hover')
    if (process.env.DBG)
      await demo().evaluate(() => {
        window.__log = []
        for (const t of ['mousemove', 'mousedown', 'click', 'mouseleave'])
          document.addEventListener(
            t,
            (e) => {
              if (t !== 'mousemove' || window.__log.length < 400)
                window.__log.push(
                  t +
                    ' ' +
                    e.clientX +
                    ',' +
                    e.clientY +
                    ' ' +
                    (e.target.textContent || '').slice(0, 20) +
                    ' sub=' +
                    getComputedStyle(document.querySelector('.sub')).display
                )
            },
            true
          )
        const a = [...document.querySelectorAll('.sub a')][0].getBoundingClientRect()
        window.__log.push('rect ' + JSON.stringify(a))
      })
    const r = await step({ action: 'click', element: item })
    if (process.env.DBG)
      console.log(
        (
          await demo().evaluate(() =>
            window.__log
              .filter((l) => !l.startsWith('mousemove'))
              .concat(window.__log.filter((l) => l.startsWith('mousemove')).slice(-6))
          )
        ).join('\n')
      )
    const hh = await text('#h')
    expect(/Orders report/.test(hh), 'item not clicked: #h=' + hh + ' ' + r.slice(0, 120))
  })
  await check('list box choose', async () => {
    const look = await step({ action: 'look' })
    const sel = id(look, /(e\d+) select "/)
    expect(sel, 'select not listed')
    const r = await step({ action: 'choose', element: sel, text: 'expired' })
    expect(/Filter: Expired/.test(await text('#h')), r.slice(0, 160))
  })
  await check('disabled button is reported, not pressed', async () => {
    const look = await step({ action: 'look' })
    const off = id(look, /(e\d+) button "Export"/)
    expect(off, 'Export not listed')
    const r = await step({ action: 'click', element: off })
    expect(/turned off/.test(r), r.slice(0, 160))
  })
  await check('confirm box does not freeze the page', async () => {
    const look = await step({ action: 'look' })
    const b = id(look, /(e\d+) button "Show prompt"/)
    const r = await step({ action: 'click', element: b })
    expect(/Cancel/.test(r) && /Asked and cancelled/.test(await text('#h')), r.slice(0, 200))
  })
  await check('slow server answer is waited for', async () => {
    const look = await step({ action: 'look' })
    const b = id(look, /(e\d+) button "Refresh stats"/)
    const r = await step({ action: 'click', element: b })
    expect(
      /page changed/.test(r) && /Loaded ok/.test(r),
      'answer not waited for: ' + r.slice(0, 200)
    )
  })
  await check('dialog over the page is named and must be closed first', async () => {
    await demo().evaluate(() => document.getElementById('main').scrollTo(0, 0))
    await sleep(300)
    let look = await step({ action: 'look' })
    const row = id(look, /(e\d+) clickable "Member 2 [^"]*"/)
    await step({ action: 'click', element: id(look, /(e\d+) button "Open help"/) })
    const r = await step({ action: 'click', element: row })
    expect(
      /Help center/.test(r) && /Did not work/.test(r),
      'cover not reported: ' + r.slice(0, 220)
    )
    console.log(
      'DLG',
      r
        .split('\n')
        .filter((l) => /Close|dialog/.test(l))
        .join(' | ')
    )
    expect(/dialog is open over the page/.test(r), 'dialog not described')
    look = await step({ action: 'click', element: id(r, /(e\d+) button "Close help"/) })
    expect(!/dialog is open/.test(look), 'dialog still open')
  })
  await check('a click that does nothing is reported honestly', async () => {
    const look = await step({ action: 'look' })
    const r = await step({ action: 'click', element: id(look, /(e\d+) heading "[^"]*"/) })
    expect(/nothing on the page changed/.test(r), r.slice(0, 200))
  })
  // 7. Embedded frame (other origin): clicked by sight.
  await check('button inside a cross-origin frame via click_at', async () => {
    await open('/suite/frame.html')
    const look = await step({ action: 'look' })
    expect(/embedded frame/.test(look), 'frame not mentioned')
    const dims = /\((\d+)x(\d+) pixels/.exec(look)
    expect(dims, 'no screenshot dims')
    const frame = demo()
      .frames()
      .find((f) => f.url().includes('inner.html'))
    const box = await (await frame.$('#b')).boundingBox()
    const vw = await demo().evaluate(() => innerWidth)
    const k = Number(dims[1]) / vw
    const r = await step({
      action: 'click_at',
      x: Math.round((box.x + box.width / 2) * k),
      y: Math.round((box.y + box.height / 2) * k)
    })
    expect(/Started inside frame/.test(await frame.textContent('#b')), r.slice(0, 200))
  })
  // 8. Regression: STEAM library and WAC members pages.
  await check('STEAM: search icon, typed search, card opens', async () => {
    await open('/steam.html')
    let look = await step({ action: 'look' })
    const icon = id(look, /(e\d+) clickable \(search icon/)
    expect(icon, 'search icon not listed')
    await step({ action: 'click', element: icon })
    look = await step({ action: 'look' })
    const q = id(look, /(e\d+) field "Search Lessons/)
    look = await step({ action: 'type', element: q, text: 'robot', submit: true })
    const card = id(look, /(e\d+) clickable "Scrappy[^"]*"/)
    expect(card, 'Scrappy not in results')
    const r = await step({ action: 'click', element: card })
    expect(/Scrappy/.test(await text('#dt')), r.slice(0, 150))
  })
  await check('STEAM: Sign In new tab followed and returned', async () => {
    const look = await step({ action: 'look' })
    const r = await step({ action: 'click', element: id(look, /(e\d+) link "SIGN IN"/) })
    expect(/new tab/.test(r) && /Sign in to STEAM/.test(r), r.slice(0, 160))
    const p = ctx.pages().find((p) => p.url().includes('signin'))
    await p.close()
    await sleep(2500)
    const back = await step({ action: 'look' })
    expect(/Lessons -/.test(back), 'not back on lessons')
  })
  await check('WAC members: row opens record panel', async () => {
    await open('/members.html')
    const look = await step({ action: 'look' })
    const row = id(look, /(e\d+) clickable "Mabast Ahmad[^"]*"/)
    expect(row, 'row not listed')
    const r = await step({ action: 'click', element: row })
    expect(/page changed/.test(r), r.slice(0, 150))
  })
  // 9. A lesson page with a custom video player (live-call failures): the see-through layer over
  // the video and the floating corner buttons are not covers; play/pause go through the media;
  // controls faded out while it plays are not listed as if people could see them.
  const vid = () =>
    demo().evaluate(() => {
      const v = document.getElementById('v')
      return { paused: v.paused, t: v.currentTime }
    })
  await check('lesson app: no false covers on tabs, buttons, video', async () => {
    await open('/lesson-app.html')
    let look = await step({ action: 'look' })
    const share = id(look, /(e\d+) button "\+ Create Student link"/)
    expect(share, 'share button not listed')
    let r = await step({ action: 'click', element: share })
    expect(!/covered/.test(r) && /Student link created/.test(await text('#out')), r.slice(0, 200))
    const v = id(look, /(e\d+) video "video/)
    expect(v, 'video not listed')
    r = await step({ action: 'click', element: v })
    expect(!/covered/.test(r), 'video reported covered: ' + r.slice(0, 200))
    expect(!(await vid()).paused, 'click on video did not play it')
    await demo().evaluate(() => document.getElementById('v').pause())
    for (let i = 0; i < 3; i++) await step({ action: 'scroll', direction: 'down', amount: 'page' })
    look = await step({ action: 'look' })
    const pdf = id(look, /(e\d+) button "PDF"/)
    const fb = id(look, /(e\d+) clickable "Feedback/) || id(look, /(e\d+) [a-z]+ "Feedback/)
    expect(fb, 'Feedback section not listed: ' + look.slice(0, 300))
    r = await step({ action: 'click', element: fb })
    expect(
      !/covered/.test(r),
      'accordion row near floating buttons reported covered: ' + r.slice(0, 200)
    )
    return pdf ? 'pdf listed' : ''
  })
  await check('lesson app: media play, pause, seek through the player', async () => {
    await open('/lesson-app.html')
    let r = await step({ action: 'media', control: 'play' })
    expect(/playing/.test(r) && !(await vid()).paused, 'not playing: ' + r.slice(0, 160))
    await sleep(1200)
    r = await step({ action: 'media', control: 'pause' })
    expect(/paused/.test(r) && (await vid()).paused, 'not paused: ' + r.slice(0, 160))
    r = await step({ action: 'media', control: 'seek', seconds: 12 })
    const t = (await vid()).t
    expect(Math.abs(t - 12) < 1, 'seek landed at ' + t + ': ' + r.slice(0, 120))
    return r.split('\n')[0]
  })
  await check('lesson app: faded player controls are not listed while playing', async () => {
    await step({ action: 'media', control: 'play' })
    await demo().mouse.move(5, 5)
    await sleep(700)
    const look = await step({ action: 'look' })
    await step({ action: 'media', control: 'pause' })
    expect(!/Chapter: Meet Scrappy/.test(look), 'hidden chapter dots listed as visible')
  })
  await check(
    'players: a form frame is never a player; the most visible player is played',
    async () => {
      await open('/suite/players.html')
      const r = await step({ action: 'media', control: 'play' })
      const st = await demo().evaluate(() => ({
        small: !document.getElementById('small').paused,
        big: !document.getElementById('big').paused,
        form: document.activeElement && document.activeElement.id === 'form'
      }))
      await step({ action: 'media', control: 'pause' })
      const after = await demo().evaluate(
        () => document.activeElement && document.activeElement.id === 'form'
      )
      expect(!st.form && !after, 'clicked into the form frame: ' + r.slice(0, 160))
      expect(
        st.small && !st.big,
        'played the wrong player: ' + JSON.stringify(st) + ' ' + r.slice(0, 160)
      )
      return r.split('\n')[0]
    }
  )
  await check(
    'covers: a same-size panel over a button in the same section is a cover',
    async () => {
      await open('/suite/covered.html')
      const look = await step({ action: 'look' })
      const go = id(look, /(e\d+) button "Go now/)
      let r = 'button not listed (hidden under the panel)'
      if (go) r = await step({ action: 'click', element: go })
      const st = await demo().evaluate(() => ({
        panel: window.panelHits || 0,
        title: document.title
      }))
      expect(st.panel === 0, 'click landed on the covering panel: ' + r.slice(0, 160))
      expect(st.title !== 'go' || !go, 'pressed a button that was hidden')
      return r.split('\n')[0]
    }
  )
  await check('players: with no media, play and pause never click into a form frame', async () => {
    await open('/suite/form-only.html')
    const focused = () =>
      demo().evaluate(() => document.activeElement && document.activeElement.id === 'form')
    const r1 = await step({ action: 'media', control: 'play' })
    expect(!(await focused()), 'play clicked into the form: ' + r1.slice(0, 160))
    const r2 = await step({ action: 'media', control: 'pause' })
    expect(!(await focused()), 'pause clicked into the form: ' + r2.slice(0, 160))
    return r1.split('\n')[0]
  })
  await ctx.close()
  const pad = (s, n) => (s + ' '.repeat(n)).slice(0, n)
  console.log('\nRESULTS')
  for (const r of results)
    console.log(
      `${r.ok ? 'PASS' : 'FAIL'}  ${pad(r.name, 62)} ${String(r.ms).padStart(6)}ms  ${r.detail}`
    )
  console.log(`\n${results.filter((r) => r.ok).length}/${results.length} passed`)
  process.exit(results.every((r) => r.ok) ? 0 : 1)
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
