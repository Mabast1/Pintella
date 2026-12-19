// The Pintella™ demo extension: keeps one connection to the meetings service and, when a colleague
// shows a browser scene in a call, opens one tab in its own window and tab group, streams only that
// tab, and does the steps the colleague asks for there. Nothing else in the browser is read.
import { pageAgent } from './page-agent.js'

const SERVICE = 'wss://meet.pintella.ai/v1/browser/live'
const WIDTH = 1280
const HEIGHT = 720
// The demo window shows the page at 1280x720 on screen, zoomed 125% (this tab only), so text reads
// clearly once a call compresses the shared screen; the layout stays 1024 px wide, so sites
// keep their desktop design. The stream is that window as it is: no emulated screen, which made
// real windows on high-density displays draw the page small and flicker.
const ZOOM = 1.25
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
  ArrowUp: { code: 'ArrowUp', keyCode: 38 }
}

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

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// ---- the connection --------------------------------------------------------------------------

function browserName() {
  const brands = navigator.userAgentData?.brands?.map((brand) => brand.brand) ?? []
  const brand =
    ['Microsoft Edge', 'Brave', 'Opera', 'Arc', 'Google Chrome', 'Chromium'].find((name) =>
      brands.includes(name)
    ) ?? 'Browser'
  const platform = navigator.userAgentData?.platform || ''
  const os = /mac/i.test(platform) ? 'Mac' : /win/i.test(platform) ? 'Windows' : platform || ''
  return `${brand.replace('Google ', '')}${os ? ` on ${os}` : ''}`
}

async function connect() {
  const { token } = await chrome.storage.local.get('token')
  if (!token || (socket && socket.readyState <= 1)) {
    return
  }
  const ws = new WebSocket(`${SERVICE}?token=${encodeURIComponent(token)}`)
  ws.binaryType = 'arraybuffer'
  socket = ws
  ws.onopen = () => {
    tries = 0
    ws.send(JSON.stringify({ type: 'hello', name: browserName() }))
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
      void chrome.storage.local.remove('token')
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
  try {
    // Its own window, so the tab stays painted (and streaming) while the user works elsewhere.
    const window = await chrome.windows.create({
      url: next.url || 'about:blank',
      focused: false,
      type: 'normal',
      width: WIDTH + 16,
      height: HEIGHT + 120
    })
    const tab = window.tabs[0]
    demo.tabId = tab.id
    demo.windowId = window.id
    try {
      demo.groupId = await chrome.tabs.group({
        tabIds: tab.id,
        createProperties: { windowId: window.id }
      })
      await chrome.tabGroups.update(demo.groupId, {
        title: `${next.name} is presenting`,
        color: 'pink',
        collapsed: false
      })
    } catch {
      // Some browsers have no tab groups; the window alone marks it.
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
  }
  setStatus()
}

/** Chrome captures the tab as the window shows it, so the window's view is made the laid-out size. */
async function rezoom() {
  if (!demo) return
  try {
    await chrome.tabs.setZoomSettings(demo.tabId, { mode: 'automatic', scope: 'per-tab' })
    if (Math.abs((await chrome.tabs.getZoom(demo.tabId)) - ZOOM) > 0.01)
      await chrome.tabs.setZoom(demo.tabId, ZOOM)
  } catch {
    // Zoom is a nicety; the demo works at 100%.
  }
}

async function fitWindow() {
  try {
    // Window sizes are in screen points; the page's are in its own (zoomed) pixels.
    const { result } = await command('Runtime.evaluate', {
      expression: '[innerWidth, innerHeight]',
      returnByValue: true
    })
    const [innerW, innerH] = result.value
    const zoom = await chrome.tabs.getZoom(demo.tabId)
    const viewW = Math.round(innerW * zoom)
    const viewH = Math.round(innerH * zoom)
    if (Math.abs(viewW - WIDTH) < 3 && Math.abs(viewH - HEIGHT) < 3) return
    const win = await chrome.windows.get(demo.windowId)
    await chrome.windows.update(demo.windowId, {
      state: 'normal',
      width: WIDTH + (win.width - viewW),
      height: HEIGHT + (win.height - viewH)
    })
    await sleep(150)
  } catch {
    // A window that cannot be resized (a small screen) still streams: the Stage fits its picture.
  }
}

async function stopDemo(reason) {
  const ending = demo
  if (!ending) return
  demo = null
  clearTimeout(stallTimer)
  clearTimeout(pageTimer)
  if (attached) {
    attached = false
    await chrome.debugger.detach({ tabId: ending.tabId }).catch(() => undefined)
  }
  if (ending.groupId !== undefined) {
    await chrome.tabGroups
      .update(ending.groupId, { title: 'Demo ended', color: 'grey' })
      .catch(() => undefined)
  }
  if (reason) send({ type: 'demo-ended', meetingId: ending.meetingId, botId: ending.botId, reason })
  setStatus()
}

function command(method, params = {}) {
  if (!demo || !attached) return Promise.reject(new Error('not attached'))
  return chrome.debugger.sendCommand({ tabId: demo.tabId }, method, params)
}

async function attach() {
  const tabId = demo.tabId
  await chrome.debugger.attach({ tabId }, '1.3')
  attached = true
  await command('Page.enable')
  await command('Runtime.enable')
  await command('Runtime.addBinding', { name: '__pintellaPing' })
  await rezoom()
  await sleep(100)
  await fitWindow()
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

chrome.debugger.onEvent.addListener((source, method, params) => {
  if (!demo || source.tabId !== demo.tabId) return
  if (method === 'Page.screencastFrame') {
    void command('Page.screencastFrameAck', { sessionId: params.sessionId }).catch(() => undefined)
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
    void rezoom().then(snapshot)
    schedulePage(250)
  } else if (method === 'Runtime.bindingCalled' && params.name === '__pintellaPing') {
    schedulePage(params.payload === 'scroll' ? 160 : 400)
  }
})

chrome.debugger.onDetach.addListener((source) => {
  if (demo && source.tabId === demo.tabId) {
    attached = false
    void stopDemo('The demo tab was stopped in the browser')
  }
})

chrome.tabs.onRemoved.addListener((tabId) => {
  if (demo && tabId === demo.tabId) {
    attached = false
    void stopDemo('The demo tab was closed')
  }
})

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
  // At most about 16 a second, and never pile up behind a slow connection.
  if (lastFrameAt - lastSentAt < FRAME_GAP_MS || socket.bufferedAmount > MAX_BUFFERED) return
  lastSentAt = lastFrameAt
  socket.send(frameBytes(base64))
}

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
    expression: `(${pageAgent.toString()})(${JSON.stringify({ kind, ...extra })})`,
    returnByValue: true,
    awaitPromise: true,
    userGesture: false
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

async function settle() {
  await sleep(350)
  const until = Date.now() + 6000
  while (loading && Date.now() < until) await sleep(100)
  await sleep(250)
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
  const base = { key: name, code: info.code, windowsVirtualKeyCode: info.keyCode }
  await command('Input.dispatchKeyEvent', {
    type: 'keyDown',
    ...base,
    ...(info.text ? { text: info.text } : {})
  })
  await command('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
}

async function step(message) {
  switch (message.action) {
    case 'look':
      return { ok: true, text: '' }
    case 'reveal':
      return evaluate('reveal', { id: message.el })
    case 'click': {
      const target = await evaluate('target', { id: message.el })
      if (!target?.ok) return target ?? { ok: false, text: 'Not found.' }
      if (RISKY.test(target.name)) {
        return { ok: false, text: `"${target.name}" changes something real; it was not pressed.` }
      }
      if (!target.inView) await evaluate('reveal', { id: message.el })
      const again = target.inView ? target : await evaluate('target', { id: message.el })
      if (!again?.ok || !again.inView) {
        return {
          ok: false,
          text: `"${target.name}" is out of sight (in a panel that has to scroll, or under something). Scroll that panel first: scroll with element ${message.el}.`
        }
      }
      await click(again.x, again.y)
      return { ok: true, text: `Clicked "${target.name}".` }
    }
    case 'type': {
      const target = await evaluate('target', { id: message.el })
      if (!target?.ok) return target ?? { ok: false, text: 'Not found.' }
      if (target.secret) return { ok: false, text: 'That field holds a secret; nothing was typed.' }
      if (!target.typable) return { ok: false, text: `"${target.name}" is not a text field.` }
      await click(target.x, target.y)
      await sleep(120)
      for (const char of String(message.text).slice(0, 300)) {
        await command('Input.insertText', { text: char })
        await sleep(28 + Math.random() * 42)
      }
      if (message.submit) {
        await sleep(200)
        await key('Enter')
      }
      return { ok: true, text: `Typed into "${target.name}".` }
    }
    case 'scroll': {
      const dy = Math.max(-1200, Math.min(1200, Number(message.dy) || 0))
      const moved = await evaluate('scroll', { dy, id: message.el })
      if (moved && !moved.ok) return moved
      return { ok: true, text: dy < 0 ? 'Scrolled up.' : 'Scrolled down.' }
    }
    case 'open':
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
    case 'press':
      await key(message.key)
      return { ok: true, text: `Pressed ${message.key}.` }
    default:
      return { ok: false, text: 'Unknown step.' }
  }
}

async function act(message) {
  const reply = (result, page) =>
    send({
      type: 'act-result',
      id: message.id,
      ok: !!result.ok,
      text: result.text || '',
      ...(page ? { page } : {})
    })
  if (!demo || !attached || demo.meetingId !== message.meetingId || demo.botId !== message.botId) {
    reply({ ok: false, text: 'No demo tab is open for this colleague.' })
    return
  }
  try {
    const started = Date.now()
    const result = await step(message)
    if (message.action !== 'reveal' && message.action !== 'look') await settle()
    const page = await snapshot()
    const stopped = blocked && blocked.at >= started ? blocked.text : null
    reply(
      stopped ? { ok: false, text: stopped } : (result ?? { ok: false, text: 'Nothing happened.' }),
      page && stopped ? { ...page, blocked: stopped } : page
    )
  } catch (error) {
    reply({ ok: false, text: error?.message || 'The step failed.' }, await snapshot())
  }
}

// ---- pairing and the popup ---------------------------------------------------------------------

function setStatus() {
  const connected = socket?.readyState === 1
  void chrome.action.setBadgeText({ text: demo ? 'LIVE' : '' })
  void chrome.action.setBadgeBackgroundColor({ color: '#e5484d' })
  void chrome.storage.session
    .set({ status: { connected, demo: demo ? { name: demo.name, url: demo.url } : null } })
    .catch(() => undefined)
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message?.type === 'pair' && sender.url?.startsWith('https://meet.pintella.ai/connect')) {
    if (!/^[\w-]+\.[\w-]+$/.test(message.token || '')) {
      respond({ ok: false })
      return false
    }
    void chrome.storage.local.set({ token: message.token }).then(() => {
      socket?.close()
      socket = null
      tries = 0
      void connect()
      respond({ ok: true })
    })
    return true
  }
  if (message?.type === 'stop-demo' && !sender.tab) {
    void stopDemo('Stopped from the browser').then(() => respond({ ok: true }))
    return true
  }
  if (message?.type === 'disconnect' && !sender.tab) {
    void stopDemo('This browser was disconnected').then(async () => {
      await chrome.storage.local.remove('token')
      socket?.close()
      socket = null
      setStatus()
      respond({ ok: true })
    })
    return true
  }
  return false
})

chrome.alarms.create('keep-connected', { periodInMinutes: 1 })
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'keep-connected') void connect()
})
chrome.runtime.onStartup.addListener(() => void connect())
chrome.runtime.onInstalled.addListener(() => void connect())
void connect()
setStatus()
