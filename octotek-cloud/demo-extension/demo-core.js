// The heart of a Pintella™ demo, shared by the Chrome extension and the Pintella™ app's own
// browser: one connection to the meetings service and, when a colleague shows a browser scene in a
// call, one demo page that is streamed and driven through the Chrome DevTools Protocol. The host
// (the extension's background, or the app) only opens and closes pages, stores the link and passes
// protocol traffic; everything a colleague does on the page is here, so both behave the same.
import { pageAgent } from './page-agent.js'

export const WIDTH = 1280
export const HEIGHT = 720
const FRAME_GAP_MS = 62
const MAX_BUFFERED = 1_500_000
const STALL_MS = 1_200
/** The same words the service refuses; checked here too so a press never slips through. */
const RISKY =
  /\b(delete|remove|destroy|erase|wipe|send|pay|purchase|buy|checkout|check out|place order|order now|subscribe|unsubscribe|submit|publish|post|transfer|withdraw|confirm|approve|merge|deploy|deactivate|disable|archive|revoke|sign out|log out|logout|cancel (?:plan|subscription|account))\b/i
const KEYS = {
  Enter: { code: 'Enter', keyCode: 13, text: '\r' },
  Escape: { code: 'Escape', keyCode: 27 },
  Tab: { code: 'Tab', keyCode: 9 },
  ArrowDown: { code: 'ArrowDown', keyCode: 40 },
  ArrowUp: { code: 'ArrowUp', keyCode: 38 },
  ArrowLeft: { code: 'ArrowLeft', keyCode: 37 },
  ArrowRight: { code: 'ArrowRight', keyCode: 39 },
  PageDown: { code: 'PageDown', keyCode: 34 },
  PageUp: { code: 'PageUp', keyCode: 33 },
  Home: { code: 'Home', keyCode: 36 },
  End: { code: 'End', keyCode: 35 },
  Space: { code: 'Space', keyCode: 32, key: ' ', text: ' ' },
  Backspace: { code: 'Backspace', keyCode: 8 }
}

/**
 * host: {
 *   service, token(), forgetToken(), name(), mac,
 *   openDemo(demo) -> { tabId, ...extra }   a new page for a demo (kept on the demo object)
 *   prepare(demo)        after attaching: zoom, window size
 *   navigated(demo)      after the top page changed (the extension resets the tab's zoom)
 *   ended(demo)          the demo is over (mark or close its page)
 *   joined(demo, tabId)  the demo moved to a page it opened (a new tab, a sign-in popup)
 *   alive(tabId)         whether that page still exists
 *   attach(tabId), detach(tabId), send(tabId, method, params)   the DevTools Protocol
 *   fitPicture(base64, w, h)   a JPEG shrunk to that size (or as it is)
 *   status({ connected, demo })
 * }
 * The host passes the page events back with the returned onEvent, onDetach, onTabCreated and
 * onTabRemoved.
 */
export function createDemoCore(host) {
  let socket = null
  let tries = 0
  let ping = null
  /** The demo running now: { meetingId, botId, url, allow, name, color, tabId, windowId, groupId } */
  let demo = null
  let attached = false
  let mainFrame = null
  let lastFrameAt = 0
  let lastSentAt = 0
  let loading = false
  let stallTimer = null
  let pageTimer = null
  /** The last navigation kept off the demo's sites, so the colleague hears about it. */
  let blocked = null
  // A new page is not shown in the call until the page agent has blurred its secrets: frames wait
  // until a snapshot has run on it, and a moment more for that blur to be painted.
  let veiledFrom = Infinity
  let pageTurn = 0
  /** Something the colleague should hear about with its next step's result (a page's alert box). */
  let note = ''

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

  // ---- the connection --------------------------------------------------------------------------

  // Bumped by pause and disconnect, so a token that arrives after them opens nothing.
  let generation = 0

  async function connect() {
    const attempt = generation
    const token = await host.token()
    if (!token || attempt !== generation || (socket && socket.readyState <= 1)) {
      return
    }
    const ws = new WebSocket(`${host.service}?token=${encodeURIComponent(token)}`)
    ws.binaryType = 'arraybuffer'
    socket = ws
    ws.onopen = () => {
      tries = 0
      ws.send(
        JSON.stringify({ type: 'hello', name: host.name(), ...(host.app ? { app: true } : {}) })
      )
      clearInterval(ping)
      // Traffic every 20 s keeps the connection and this worker alive.
      ping = setInterval(() => ws.readyState === 1 && ws.send('ping'), 20_000)
      setStatus()
    }
    ws.onmessage = (event) => {
      if (typeof event.data !== 'string' || event.data === 'pong') return
      let message
      try {
        message = JSON.parse(event.data)
      } catch {
        return
      }
      void handle(message)
    }
    ws.onclose = (event) => {
      clearInterval(ping)
      if (socket === ws) socket = null
      setStatus()
      if (event.code === 4001 || event.code === 1008) {
        // Removed from the app, or the link expired: forget it until connected again.
        void host.forgetToken()
        void stopDemo('This browser was disconnected')
        return
      }
      setTimeout(connect, Math.min(30_000, 1000 * 2 ** tries++))
    }
  }

  function send(message) {
    if (socket?.readyState === 1) socket.send(JSON.stringify(message))
  }

  async function handle(message) {
    if (message.type === 'demo-start') await startDemo(message)
    else if (message.type === 'demo-stop') {
      if (demo && demo.meetingId === message.meetingId && demo.botId === message.botId) {
        await stopDemo(null)
      }
    } else if (message.type === 'act') await act(message)
  }

  // ---- the demo tab ----------------------------------------------------------------------------

  async function startDemo(next) {
    const same = demo && demo.meetingId === next.meetingId && demo.botId === next.botId
    if (same && demo.tabId !== undefined) {
      demo.allow = next.allow
      if (next.url && next.url !== demo.url) {
        demo.url = next.url
        await command('Page.navigate', { url: next.url }).catch(() => undefined)
      }
      if (!attached) await attach()
      return
    }
    if (demo) await stopDemo(null)
    demo = { ...next }
    const opening = demo
    try {
      const opened = await host.openDemo(opening)
      Object.assign(opening, opened)
      // Stopped or paused while the page was opening: close it instead of keeping it around.
      if (demo !== opening) {
        await Promise.resolve(host.ended(opening)).catch(() => undefined)
        return
      }
      await attach()
    } catch (error) {
      send({
        type: 'demo-ended',
        meetingId: next.meetingId,
        botId: next.botId,
        reason: 'The browser could not open the tab'
      })
      demo = null
      console.error('demo start failed', error)
      if (opening.tabId !== undefined)
        await Promise.resolve(host.ended(opening)).catch(() => undefined)
    }
    setStatus()
  }

  async function stopDemo(reason) {
    const ending = demo
    if (!ending) return
    demo = null
    clearTimeout(stallTimer)
    clearTimeout(pageTimer)
    clearTimeout(heldTimer)
    if (attached) {
      attached = false
      await Promise.resolve(host.detach(ending.tabId)).catch(() => undefined)
    }
    await Promise.resolve(host.ended(ending)).catch(() => undefined)
    if (reason)
      send({ type: 'demo-ended', meetingId: ending.meetingId, botId: ending.botId, reason })
    setStatus()
  }

  function command(method, params = {}) {
    if (!demo || !attached) return Promise.reject(new Error('not attached'))
    return host.send(demo.tabId, method, params)
  }

  async function attach() {
    const tabId = demo.tabId
    await host.attach(tabId)
    attached = true
    await command('Page.enable')
    await command('Runtime.enable')
    await command('Runtime.addBinding', { name: '__pintellaPing' })
    inflight.clear()
    await command('Network.enable', { maxTotalBufferSize: 0, maxResourceBufferSize: 0 }).catch(
      () => undefined
    )
    await host.prepare(demo)
    await command('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => undefined)
    await command('Emulation.setScrollbarsHidden', { hidden: true }).catch(() => undefined)
    // Only the top page's navigations are checked: the demo stays on its sites.
    await command('Fetch.enable', {
      patterns: [{ resourceType: 'Document', requestStage: 'Request' }]
    })
    const tree = await command('Page.getFrameTree')
    mainFrame = tree.frameTree.frame.id
    await command('Page.startScreencast', {
      format: 'jpeg',
      quality: 92,
      maxWidth: WIDTH,
      maxHeight: HEIGHT,
      everyNthFrame: 1
    })
    watchStall()
    void snapshot()
    schedulePage(300)
    // A host that opened a blank page loads the demo's own page now that its sites are enforced.
    await Promise.resolve(host.attached?.(tabId)).catch(() => undefined)
  }

  function allowed(url) {
    if (!demo) return false
    if (url === 'about:blank') return true
    try {
      const parsed = new URL(url)
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false
      const host = parsed.host.toLowerCase().replace(/^www\./, '')
      return demo.allow.some((entry) => host === entry || host.endsWith(`.${entry}`))
    } catch {
      return false
    }
  }

  function onEvent(tabId, method, params) {
    if (!demo || tabId !== demo.tabId) return
    if (method === 'Network.requestWillBeSent') {
      if (params.type !== 'EventSource' && params.type !== 'WebSocket' && params.type !== 'Ping') {
        inflight.set(params.requestId, Date.now())
      }
    } else if (method === 'Network.loadingFinished' || method === 'Network.loadingFailed') {
      inflight.delete(params.requestId)
    } else if (method === 'Page.javascriptDialogOpening') {
      // A page that pops an alert or confirm would freeze until someone answers it. Alerts are
      // closed; a confirm is answered "Cancel" so nothing real is changed; the colleague is told.
      const yes = params.type === 'alert' || params.type === 'beforeunload'
      void command('Page.handleJavaScriptDialog', { accept: yes }).catch(() => undefined)
      note = `The page showed a ${params.type} box ("${String(params.message || '').slice(0, 120)}"); it was ${yes ? 'closed' : 'answered Cancel, so nothing was changed'}.`
    } else if (method === 'Page.screencastFrame') {
      void command('Page.screencastFrameAck', { sessionId: params.sessionId }).catch(
        () => undefined
      )
      sendFrame(params.data)
    } else if (method === 'Fetch.requestPaused') {
      const top = !params.frameId || params.frameId === mainFrame
      if (top && !allowed(params.request.url)) {
        let host = params.request.url
        try {
          host = new URL(params.request.url).host
        } catch {}
        // A 204 answer cancels the navigation and leaves the page as it was, with no error page.
        void command('Fetch.fulfillRequest', { requestId: params.requestId, responseCode: 204 })
        blocked = {
          text: `${host} is not one of this demo's sites, so it was not opened`,
          at: Date.now()
        }
        void reportPage(blocked.text)
      } else {
        void command('Fetch.continueRequest', { requestId: params.requestId })
      }
    } else if (method === 'Page.frameStartedLoading' && params.frameId === mainFrame) {
      loading = true
      veiledFrom = Infinity
      pageTurn++
    } else if (method === 'Page.frameStoppedLoading' && params.frameId === mainFrame) {
      loading = false
      schedulePage(150)
    } else if (method === 'Page.frameNavigated' && !params.frame.parentId) {
      mainFrame = params.frame.id
      veiledFrom = Infinity
      pageTurn++
      // A tab's own zoom resets when it moves to another page; the frames stay held until it is back.
      void Promise.resolve(host.navigated(demo))
        .catch(() => undefined)
        .then(snapshot)
      schedulePage(250)
    } else if (method === 'Runtime.bindingCalled' && params.name === '__pintellaPing') {
      schedulePage(params.payload === 'scroll' ? 160 : 400)
    }
  }

  function onDetach(tabId, reason) {
    // A closed tab is handled where tabs close (the colleague may go back to the tab before it).
    if (demo && tabId === demo.tabId && !switching && reason !== 'target_closed') {
      attached = false
      void stopDemo('The demo tab was stopped in the browser')
    }
  }

  // A link or button in the demo tab that opens a new tab or a sign-in popup: the colleague follows
  // it there (it is what a person would see next), and comes back when that tab closes.
  let switching = false
  async function follow(tabId) {
    if (!demo || switching) return
    switching = true
    try {
      if (attached) {
        attached = false
        await Promise.resolve(host.detach(demo.tabId)).catch(() => undefined)
      }
      demo.tabId = tabId
      await Promise.resolve(host.joined(demo, tabId)).catch(() => undefined)
      await attach()
    } catch (error) {
      console.error('follow tab failed', error)
    } finally {
      switching = false
    }
  }

  function onTabCreated(tabId, openerTabId) {
    if (!demo || demo.tabId === undefined || openerTabId === undefined) return
    if (openerTabId !== demo.tabId) return
    demo.earlier = [...(demo.earlier || []), demo.tabId].slice(-5)
    void follow(tabId)
  }

  async function onTabRemoved(tabId) {
    if (!demo) return
    if (demo.earlier) demo.earlier = demo.earlier.filter((id) => id !== tabId)
    if (tabId !== demo.tabId) return
    attached = false
    const back = demo.earlier && demo.earlier.pop()
    const alive = back !== undefined && (await Promise.resolve(host.alive(back)).catch(() => false))
    if (alive) await follow(back)
    else void stopDemo('The demo tab was closed')
  }

  // ---- pictures and page reports ---------------------------------------------------------------

  function frameBytes(base64) {
    const header = new TextEncoder().encode(
      JSON.stringify({
        type: 'frame',
        m: demo.meetingId,
        b: demo.botId,
        w: WIDTH,
        h: HEIGHT
      })
    )
    const binary = atob(base64)
    const out = new Uint8Array(4 + header.length + binary.length)
    new DataView(out.buffer).setUint32(0, header.length)
    out.set(header, 4)
    for (let i = 0; i < binary.length; i++) out[4 + header.length + i] = binary.charCodeAt(i)
    return out.buffer
  }

  function sendFrame(base64) {
    lastFrameAt = Date.now()
    if (lastFrameAt < veiledFrom) return
    if (!socket || socket.readyState !== 1 || !demo) return
    // At most about 16 a second, and never pile up behind a slow connection. A frame held back by
    // the gap is still sent once the gap ends if nothing newer came, so the last picture of a burst
    // is always the one left on the Stage (never a passing one).
    clearTimeout(heldTimer)
    const wait = FRAME_GAP_MS - (lastFrameAt - lastSentAt)
    if (wait > 0 || socket.bufferedAmount > MAX_BUFFERED) {
      const owner = demo
      const retry = () => {
        if (!socket || socket.readyState !== 1 || demo !== owner || Date.now() < veiledFrom) return
        // Still backed up: keep only this (newest) frame and try again shortly.
        if (socket.bufferedAmount > MAX_BUFFERED) {
          heldTimer = setTimeout(retry, 80)
          return
        }
        lastSentAt = Date.now()
        socket.send(frameBytes(base64))
      }
      heldTimer = setTimeout(retry, Math.max(wait, 40))
      return
    }
    lastSentAt = lastFrameAt
    socket.send(frameBytes(base64))
  }
  let heldTimer = null

  /** A covered window stops painting; then a still picture is taken now and then instead. */
  function watchStall() {
    clearTimeout(stallTimer)
    stallTimer = setTimeout(async () => {
      if (!demo || !attached) return
      if (Date.now() - lastFrameAt > STALL_MS) {
        try {
          const shot = await command('Page.captureScreenshot', {
            format: 'jpeg',
            quality: 92
          })
          sendFrame(shot.data)
        } catch {}
      }
      watchStall()
    }, STALL_MS)
  }

  async function evaluate(kind, extra = {}) {
    const result = await command('Runtime.evaluate', {
      // A bundler can wrap named functions in a __name helper that the page lacks.
      expression: `((__name) => (${pageAgent.toString()}))((f) => f)(${JSON.stringify({ kind, ...extra })})`,
      returnByValue: true,
      awaitPromise: true,
      // Starting a video counts as the person's own press, as it would from the player's button.
      userGesture: kind === 'media'
    })
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text || 'page error')
    return result.result.value
  }

  async function snapshot() {
    const turn = pageTurn
    try {
      const page = await evaluate('snapshot')
      if (page && turn === pageTurn && veiledFrom === Infinity) veiledFrom = Date.now() + 150
      return page
    } catch {
      return null
    }
  }

  function schedulePage(delay) {
    clearTimeout(pageTimer)
    pageTimer = setTimeout(() => void reportPage(), delay)
  }

  async function reportPage(blocked) {
    if (!demo || !attached) return
    const page = await snapshot()
    if (page && demo) {
      send({
        type: 'page',
        meetingId: demo.meetingId,
        botId: demo.botId,
        page: { ...page, ...(blocked ? { blocked } : {}) }
      })
    }
  }

  // ---- steps the colleague takes ---------------------------------------------------------------

  // Select-all before typing, so typing replaces what a field held: Cmd on Mac, Ctrl elsewhere.
  const MOD_SELECT_ALL = host.mac ? 4 : 2

  function differs(before, after) {
    return (
      !before ||
      !after ||
      // A new address counts; a new #part alone (a bare in-page link) counts only with a visible
      // change below, since many links change the hash and nothing else.
      before.url.split('#')[0] !== after.url.split('#')[0] ||
      before.open !== after.open ||
      Math.abs((after.scroll || 0) - (before.scroll || 0)) > 2 ||
      (after.shown ?? 0) !== (before.shown ?? 0) ||
      after.mutations > before.mutations
    )
  }

  // Requests the page is waiting on (not long-lived streams, and none older than a few seconds),
  // so "done" means the page has its answer, not just that the click landed.
  const inflight = new Map()
  function busy(since = 0) {
    const now = Date.now()
    for (const [id, at] of inflight) {
      if (now - at > 5000) inflight.delete(id)
    }
    for (const at of inflight.values()) {
      if (at >= since) return true
    }
    return false
  }

  /**
   * Waits until the page has reacted and gone still: returns as soon as a change has settled (no new
   * changes for a moment), or after `limit` ms. Resolves with whether anything changed.
   */
  async function quiet(before, limit) {
    const started = Date.now()
    let end = started + limit
    let last = before
    let changedAt = 0
    while (Date.now() < end) {
      await sleep(110)
      const now = await evaluate('mark').catch(() => null)
      if (!now) return true
      if (differs(last, now)) changedAt = Date.now()
      last = now
      // Waiting on the server because of this step: give its answer time to arrive (up to 4s more).
      if (!changedAt && busy(started - 50))
        end = Math.max(end, Math.min(started + limit + 4000, Date.now() + 400))
      if (changedAt && Date.now() - changedAt > 280 && !loading && !busy(started - 50)) return true
    }
    return differs(before, last) || !!changedAt
  }

  /** Presses a spot and reports, honestly, whether the page reacted. */
  async function pressAt(x, y, name) {
    const before = await evaluate('mark').catch(() => null)
    const tabsBefore = demo.tabId
    try {
      await click(x, y)
    } catch (error) {
      // The click opened a tab and the colleague followed it mid-click: that is a change.
      if (demo.tabId === tabsBefore && !switching) throw error
    }
    const changed = (await quiet(before, 1800)) || demo.tabId !== tabsBefore
    const until = Date.now() + 3000
    while (switching && Date.now() < until) await sleep(80)
    if (!changed) {
      return {
        ok: false,
        text: `Clicked "${name}", but nothing on the page changed (no new page, panel or content). Look at the screenshot and try the spot you can see, or another way.`
      }
    }
    return {
      ok: true,
      text:
        demo.tabId !== tabsBefore
          ? `Clicked "${name}"; it opened a new tab, which is now on screen.`
          : `Clicked "${name}" and the page changed.`
    }
  }

  async function settle() {
    await sleep(120)
    const until = Date.now() + 6000
    while (loading && Date.now() < until) await sleep(100)
    if (Date.now() < until) await sleep(120)
  }

  /** The tab as the colleague sees it: a JPEG of the view, at most 1280x720, secrets blurred. */
  async function screenshot() {
    try {
      const size = await evaluate('size')
      const scale = Math.min(1, WIDTH / size.w, HEIGHT / size.h)
      const shotW = Math.round(size.w * scale)
      const shotH = Math.round(size.h * scale)
      const shot = await command('Page.captureScreenshot', {
        format: 'jpeg',
        quality: 70,
        // The clip is in page coordinates: it starts where the view is scrolled to. At 0,0 a scrolled
        // page came back as its top pushed down under an empty band, and the capture's passing frame
        // reached the Stage the same way.
        clip: { x: size.x || 0, y: size.y || 0, width: size.w, height: size.h, scale }
      })
      // On a Retina screen the capture comes in device pixels (twice the size we state). Shrinking
      // it here (not with a smaller capture scale, which disturbs open hover menus) makes its pixels
      // match the stated size, so click_at lands where the colleague means.
      return { shot: await host.fitPicture(shot.data, shotW, shotH), shotW, shotH }
    } catch {
      return null
    }
  }

  async function mouse(type, x, y, extra = {}) {
    await command('Input.dispatchMouseEvent', { type, x, y, button: 'left', ...extra })
  }

  async function click(x, y) {
    await mouse('mouseMoved', x, y, { button: 'none' })
    await sleep(60)
    await mouse('mousePressed', x, y, { clickCount: 1 })
    await sleep(70)
    await mouse('mouseReleased', x, y, { clickCount: 1 })
  }

  async function key(name) {
    const info = KEYS[name]
    if (!info) return
    const base = { key: info.key || name, code: info.code, windowsVirtualKeyCode: info.keyCode }
    await command('Input.dispatchKeyEvent', {
      type: 'keyDown',
      ...base,
      ...(info.text ? { text: info.text } : {})
    })
    await command('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
  }

  /** Brings a part into comfortable view; says what covers it when something does. */
  async function show(id) {
    const shown = await evaluate('reveal', { id })
    if (!shown?.ok) return shown ?? { ok: false, text: 'Not found.' }
    if (shown.covered) {
      const buttons = shown.buttons?.length
        ? ` It has: ${shown.buttons.map((b) => `"${b}"`).join(', ')}.`
        : ''
      return {
        ok: false,
        covered: true,
        text: `It is covered by "${shown.covered}" (a dialog, banner or menu).${buttons} Close or answer that first.`
      }
    }
    return { ok: true }
  }

  // The part the pointer last rested on with hover (what opened a hover menu), until another page.
  let lastHover = null

  // Each step gets a number; a step that runs past its deadline stops once a newer one starts, so
  // late typing never lands in the next step.
  let stepSeq = 0

  async function step(message) {
    // Pointer moves (reveal) and looks run beside a step; only another action supersedes it.
    const seq = message.action === 'reveal' || message.action === 'look' ? stepSeq : ++stepSeq
    switch (message.action) {
      case 'look':
        return { ok: true, text: '' }
      case 'reveal': {
        const shown = await show(message.el)
        if (!shown.ok) return shown
        // The real mouse rests where the drawn pointer goes, like a person's: tooltips, hover-only
        // buttons and player controls then really appear, so what the colleague says can be seen.
        const target = await evaluate('target', { id: message.el }).catch(() => null)
        if (target?.ok && target.inView) {
          await mouse('mouseMoved', target.x, target.y, { button: 'none' }).catch(() => undefined)
        }
        return { ok: true }
      }
      case 'click':
      case 'hover': {
        const first = await evaluate('target', { id: message.el })
        if (!first?.ok) return first ?? { ok: false, text: 'Not found.' }
        if (message.action === 'click' && RISKY.test(first.label || first.name)) {
          return { ok: false, text: `"${first.name}" changes something real; it was not pressed.` }
        }
        if (first.disabled)
          return { ok: false, text: `"${first.name}" is turned off (disabled) right now.` }
        let shown = await show(message.el)
        let target = shown.ok ? await evaluate('target', { id: message.el }) : null
        // An item of a menu that opens on hover closes once the pointer leaves it: open it again
        // the way a person would (rest on what opened it), then reach for the item.
        if (lastHover && message.action === 'click' && !(target?.ok && target.inView)) {
          const opener = await evaluate('target', { id: lastHover }).catch(() => null)
          if (opener?.ok && opener.inView) {
            await mouse('mouseMoved', opener.x, opener.y, { button: 'none' })
            await sleep(350)
            shown = await show(message.el)
            target = shown.ok ? await evaluate('target', { id: message.el }) : null
          }
        }
        if (!shown.ok) return shown
        if (!target?.ok) return target ?? { ok: false, text: 'Not found.' }
        if (!target.inView) {
          return {
            ok: false,
            text: target.cover
              ? `"${target.name}" is covered by "${target.cover.name}". Close or answer that first.`
              : `"${target.name}" can't be reached on screen. Use the screenshot and click_at where you see it.`
          }
        }
        if (message.action === 'hover') {
          lastHover = message.el
          const before = await evaluate('mark').catch(() => null)
          await mouse('mouseMoved', target.x, target.y, { button: 'none' })
          const changed = await quiet(before, 1200)
          return {
            ok: true,
            text: changed
              ? `The pointer rests on "${target.name}" and something opened (see the screenshot).`
              : // It may already have been open (the pointer was resting there): say what is true.
                `The pointer rests on "${target.name}"; anything it shows is in the screenshot and the parts below.`
          }
        }
        const pressed = await pressAt(target.x, target.y, target.name)
        if (pressed.ok) return pressed
        // Nothing happened: try the way a person would next. Its middle, then the keyboard.
        if (target.alt) {
          const again = await pressAt(target.alt[0], target.alt[1], target.name)
          if (again.ok)
            return { ok: true, text: `${again.text} (on the second try, in its middle)` }
        }
        if (target.focusable) {
          const before = await evaluate('mark').catch(() => null)
          await key('Enter')
          if (await quiet(before, 1200)) {
            return {
              ok: true,
              text: `Clicked "${target.name}" (with the keyboard) and the page changed.`
            }
          }
        }
        return pressed
      }
      case 'spot': {
        // A spot in the colleague's screenshot, for what has no part id (an icon, a card, a canvas).
        const fx = Math.min(1, Math.max(0, Number(message.fx)))
        const fy = Math.min(1, Math.max(0, Number(message.fy)))
        const under = await evaluate('at', { fx, fy })
        if (!under?.ok) return under ?? { ok: false, text: 'Nothing is there.' }
        if (RISKY.test(under.label || under.name)) {
          return { ok: false, text: `"${under.name}" changes something real; it was not pressed.` }
        }
        return pressAt(under.x, under.y, under.name || 'that spot')
      }
      case 'type': {
        const target = await evaluate('target', { id: message.el })
        if (!target?.ok) return target ?? { ok: false, text: 'Not found.' }
        if (target.secret)
          return { ok: false, text: 'That field holds a secret; nothing was typed.' }
        if (!target.typable) return { ok: false, text: `"${target.name}" is not a text field.` }
        if (target.disabled)
          return { ok: false, text: `"${target.name}" is turned off (disabled).` }
        const shown = await show(message.el)
        if (!shown.ok) return shown
        const field = await evaluate('target', { id: message.el })
        await click(field.x, field.y)
        await sleep(120)
        await command('Input.dispatchKeyEvent', {
          type: 'rawKeyDown',
          key: 'a',
          code: 'KeyA',
          windowsVirtualKeyCode: 65,
          modifiers: MOD_SELECT_ALL,
          commands: ['selectAll']
        }).catch(() => undefined)
        await command('Input.dispatchKeyEvent', {
          type: 'keyUp',
          key: 'a',
          code: 'KeyA',
          windowsVirtualKeyCode: 65,
          modifiers: MOD_SELECT_ALL
        }).catch(() => undefined)
        const text = String(message.text).slice(0, 300)
        // A watchable pace: people in the call see the words appear, like someone typing. Long
        // text types faster so the whole step stays well inside the 15 second step deadline.
        const pace = Math.min(100, Math.max(15, 9000 / Math.max(1, text.length)))
        // A slow page never lets typing run past the step: after 10 seconds the rest goes in at once.
        const typingFrom = Date.now()
        const chars = [...text]
        for (let i = 0; i < chars.length; i++) {
          if (seq !== stepSeq) return { ok: false, text: 'Typing was stopped by a newer step.' }
          if (Date.now() - typingFrom > 10_000) {
            await command('Input.insertText', { text: chars.slice(i).join('') })
            break
          }
          await command('Input.insertText', { text: chars[i] })
          await sleep(pace * (0.7 + Math.random() * 0.6))
        }
        const value = await evaluate('value', { id: message.el }).catch(() => null)
        const landed = value === null || value.includes(text)
        const before = await evaluate('mark').catch(() => null)
        // A newer step took over while the last letters went in: never press Enter for this one.
        if (seq !== stepSeq) return { ok: false, text: 'Typing was stopped by a newer step.' }
        if (message.submit) {
          await sleep(150)
          if (seq !== stepSeq) return { ok: false, text: 'Typing was stopped by a newer step.' }
          await key('Enter')
        }
        // Search boxes filter as you type or after Enter, often after a pause: wait for the results.
        await quiet(before, 2500)
        if (!landed) {
          return {
            ok: false,
            text: `Typed into "${target.name}", but the field shows "${String(value).slice(0, 60)}". Check the screenshot.`
          }
        }
        return {
          ok: true,
          text: `Typed into "${target.name}"${message.submit ? ' and pressed Enter' : ''}.`
        }
      }
      case 'choose': {
        const shown = await show(message.el)
        if (!shown.ok) return shown
        const before = await evaluate('mark').catch(() => null)
        const chosen = await evaluate('choose', { id: message.el, text: message.text })
        if (chosen?.ok) await quiet(before, 2000)
        return chosen ?? { ok: false, text: 'Not found.' }
      }
      case 'scroll': {
        const axis = message.axis === 'x' ? 'x' : 'y'
        const d = Math.max(-1600, Math.min(1600, Number(message.d ?? message.dy) || 0))
        const before = await evaluate('mark').catch(() => null)
        const moved = await evaluate('scroll', { d, axis, id: message.el })
        if (moved && !moved.ok) return moved
        // Lists that load more as you reach the end: wait for the new rows.
        await quiet(before, moved?.edge ? 2200 : 900)
        const way = axis === 'y' ? (d < 0 ? 'up' : 'down') : d < 0 ? 'left' : 'right'
        return { ok: true, text: `Scrolled ${way}${moved?.edge ? ' to the end' : ''}.` }
      }
      case 'open':
        lastHover = null
        if (!allowed(message.url))
          return { ok: false, text: "That site is not one of this demo's sites." }
        await command('Page.navigate', { url: message.url })
        return { ok: true, text: 'Opened.' }
      case 'back': {
        const history = await command('Page.getNavigationHistory')
        const previous = history.entries[history.currentIndex - 1]
        if (!previous) return { ok: false, text: 'There is no page to go back to.' }
        await command('Page.navigateToHistoryEntry', { entryId: previous.id })
        return { ok: true, text: 'Went back.' }
      }
      case 'press': {
        if (!KEYS[message.key]) return { ok: false, text: 'Unknown key.' }
        const before = await evaluate('mark').catch(() => null)
        await key(message.key)
        const changed = await quiet(before, 1200)
        return {
          ok: true,
          text: `Pressed ${message.key}${changed ? '' : '; nothing visible changed'}.`
        }
      }
      case 'media': {
        const control = String(message.control)
        const done = await evaluate('media', {
          id: message.el,
          control,
          seconds: message.seconds
        }).catch(() => null)
        if (done?.ok || !done?.frame)
          return done ?? { ok: false, text: 'The player did not answer.' }
        // A player embedded from another site: a click on it plays or pauses, like for a person.
        if (control !== 'play' && control !== 'pause') {
          return {
            ok: false,
            text: 'That player is embedded from another site; only play and pause work on it (or click_at its own controls in the screenshot).'
          }
        }
        const before = await evaluate('mark').catch(() => null)
        await click(done.frame.x, done.frame.y)
        await quiet(before, 900)
        return {
          ok: true,
          text: `Clicked the embedded player to ${control} it; check the screenshot to see whether it is ${control === 'play' ? 'playing' : 'paused'}.`
        }
      }
      default:
        return { ok: false, text: 'Unknown step.' }
    }
  }

  async function act(message) {
    const reply = (result, page, picture) =>
      send({
        type: 'act-result',
        id: message.id,
        ok: !!result.ok,
        text: result.text || '',
        ...(page ? { page } : {}),
        ...(picture || {})
      })
    if (
      !demo ||
      !attached ||
      demo.meetingId !== message.meetingId ||
      demo.botId !== message.botId
    ) {
      reply({ ok: false, text: 'No demo tab is open for this colleague.' })
      return
    }
    try {
      const started = Date.now()
      const result = await step(message)
      if (message.action !== 'reveal' && message.action !== 'look') await settle()
      const page = await snapshot()
      const stopped = blocked && blocked.at >= started ? blocked.text : null
      const picture = message.action === 'reveal' ? null : await screenshot()
      const said = note
      note = ''
      const outcome = stopped
        ? { ok: false, text: stopped }
        : (result ?? { ok: false, text: 'Nothing happened.' })
      reply(
        said ? { ...outcome, text: `${outcome.text || ''} ${said}`.trim() } : outcome,
        page && stopped ? { ...page, blocked: stopped } : page,
        picture
      )
    } catch (error) {
      reply({ ok: false, text: error?.message || 'The step failed.' }, await snapshot())
    }
  }

  // ---- the host's side ----------------------------------------------------------------------------

  function setStatus() {
    host.status({
      connected: socket?.readyState === 1,
      demo: demo ? { name: demo.name, url: demo.url } : null
    })
  }

  /** Connects again now (after a new link, or a check that it is still up). */
  function reconnect(fresh = false) {
    if (fresh) {
      socket?.close()
      socket = null
      tries = 0
    }
    void connect()
  }

  /** Ends the demo and closes the connection but keeps the link; host.token() decides when it opens again. */
  async function pause() {
    generation++
    await stopDemo('This browser went offline')
    const open = socket
    socket = null
    open?.close()
    setStatus()
  }

  /** Stops the demo and drops the connection; the host forgets the link. */
  async function disconnect() {
    generation++
    await stopDemo('This browser was disconnected')
    await host.forgetToken()
    socket?.close()
    socket = null
    setStatus()
  }

  return {
    reconnect,
    pause,
    disconnect,
    stopDemo,
    demo: () => demo,
    allows: (url) => allowed(url),
    connected: () => socket?.readyState === 1,
    onEvent,
    onDetach,
    onTabCreated,
    onTabRemoved
  }
}
