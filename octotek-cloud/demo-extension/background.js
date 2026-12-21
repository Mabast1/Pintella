// The Pintella™ demo extension: keeps one connection to the meetings service and, when a colleague
// shows a browser scene in a call, opens one tab in its own window and tab group, streams only that
// tab, and does the steps the colleague asks for there. Nothing else in the browser is read. What a
// colleague does on the page lives in demo-core.js, which the Pintella™ app's own browser shares.
import { createDemoCore } from './demo-core.js'

const SERVICE = 'wss://meet.pintella.ai/v1/browser/live'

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

/**
 * The usable area of the screen the user is working on (their last focused window's), in screen
 * points. A window opened unfocused can't be created maximized, so it is given this size instead.
 */
async function screenArea() {
  try {
    const displays = await chrome.system.display.getInfo()
    const last = await chrome.windows.getLastFocused().catch(() => null)
    const cx = last ? last.left + last.width / 2 : 0
    const cy = last ? last.top + last.height / 2 : 0
    const inside = (d) =>
      cx >= d.bounds.left &&
      cx < d.bounds.left + d.bounds.width &&
      cy >= d.bounds.top &&
      cy < d.bounds.top + d.bounds.height
    const display = displays.find(inside) || displays.find((d) => d.isPrimary) || displays[0]
    const area = display.workArea
    return { left: area.left, top: area.top, width: area.width, height: area.height }
  } catch {
    return { width: 1440, height: 900 }
  }
}

/** The tab shows pages at the user's own default zoom, whatever the site was last zoomed to. */
async function rezoom(demo) {
  try {
    await chrome.tabs.setZoomSettings(demo.tabId, { mode: 'automatic', scope: 'per-tab' })
    await chrome.tabs.setZoom(demo.tabId, 0)
  } catch {
    // The site's own zoom stays; the demo still works.
  }
}

/** The demo window takes the whole screen it is on (a maximized or full-screen one is left as is). */
async function fillScreen(demo) {
  try {
    const win = await chrome.windows.get(demo.windowId)
    if (win.state === 'maximized' || win.state === 'fullscreen') return
    const area = await screenArea()
    if (Math.abs(win.width - area.width) > 2 || Math.abs(win.height - area.height) > 2) {
      await chrome.windows.update(demo.windowId, area)
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
  } catch {
    // A window that cannot be resized still streams: the Stage fits its picture.
  }
}

/** On a Retina screen a capture comes in device pixels: shrink it to the size the colleague is told. */
async function fitPicture(data, w, h) {
  try {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }))
    if (bitmap.width <= w + 2) {
      bitmap.close()
      return data
    }
    const canvas = new OffscreenCanvas(w, h)
    canvas.getContext('2d').drawImage(bitmap, 0, 0, w, h)
    bitmap.close()
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.75 })
    const buffer = new Uint8Array(await blob.arrayBuffer())
    let text = ''
    for (let i = 0; i < buffer.length; i += 0x8000)
      text += String.fromCharCode(...buffer.subarray(i, i + 0x8000))
    return btoa(text)
  } catch {
    return data
  }
}

const core = createDemoCore({
  service: SERVICE,
  mac: /Mac/i.test(navigator.platform || navigator.userAgent),
  name: browserName,
  token: async () => (await chrome.storage.local.get('token')).token,
  forgetToken: () => chrome.storage.local.remove('token'),
  async openDemo(demo) {
    // Its own window, so the tab stays painted (and streaming) while the user works elsewhere.
    const window = await chrome.windows.create({
      url: demo.url || 'about:blank',
      focused: false,
      type: 'normal',
      ...(await screenArea())
    })
    const tab = window.tabs[0]
    const opened = { tabId: tab.id, windowId: window.id }
    try {
      opened.groupId = await chrome.tabs.group({
        tabIds: tab.id,
        createProperties: { windowId: window.id }
      })
      await chrome.tabGroups.update(opened.groupId, {
        title: `${demo.name} is presenting`,
        color: 'pink',
        collapsed: false
      })
    } catch {
      // Some browsers have no tab groups; the window alone marks it.
    }
    return opened
  },
  async prepare(demo) {
    await rezoom(demo)
    await new Promise((resolve) => setTimeout(resolve, 100))
    await fillScreen(demo)
  },
  navigated: rezoom,
  async ended(demo) {
    if (demo.groupId !== undefined) {
      await chrome.tabGroups
        .update(demo.groupId, { title: 'Demo ended', color: 'grey' })
        .catch(() => undefined)
    }
  },
  async joined(demo, tabId) {
    if (demo.groupId !== undefined) {
      await chrome.tabs.group({ tabIds: tabId, groupId: demo.groupId }).catch(() => undefined)
    }
  },
  alive: async (tabId) => !!(await chrome.tabs.get(tabId).catch(() => null)),
  attach: (tabId) => chrome.debugger.attach({ tabId }, '1.3'),
  detach: (tabId) => chrome.debugger.detach({ tabId }),
  send: (tabId, method, params) => chrome.debugger.sendCommand({ tabId }, method, params),
  fitPicture,
  status({ connected, demo }) {
    void chrome.action.setBadgeText({ text: demo ? 'LIVE' : '' })
    void chrome.action.setBadgeBackgroundColor({ color: '#e5484d' })
    void chrome.storage.session.set({ status: { connected, demo } }).catch(() => undefined)
  }
})

chrome.debugger.onEvent.addListener((source, method, params) =>
  core.onEvent(source.tabId, method, params)
)
chrome.debugger.onDetach.addListener((source, reason) => core.onDetach(source.tabId, reason))
chrome.tabs.onCreated.addListener((tab) => core.onTabCreated(tab.id, tab.openerTabId))
chrome.tabs.onRemoved.addListener((tabId) => void core.onTabRemoved(tabId))

// ---- pairing and the popup ---------------------------------------------------------------------

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message?.type === 'pair' && sender.url?.startsWith('https://meet.pintella.ai/connect')) {
    if (!/^[\w-]+\.[\w-]+$/.test(message.token || '')) {
      respond({ ok: false })
      return false
    }
    void chrome.storage.local.set({ token: message.token }).then(() => {
      core.reconnect(true)
      respond({ ok: true })
    })
    return true
  }
  if (message?.type === 'stop-demo' && !sender.tab) {
    void core.stopDemo('Stopped from the browser').then(() => respond({ ok: true }))
    return true
  }
  if (message?.type === 'disconnect' && !sender.tab) {
    void core.disconnect().then(() => respond({ ok: true }))
    return true
  }
  return false
})

chrome.alarms.create('keep-connected', { periodInMinutes: 1 })
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'keep-connected') core.reconnect()
})
chrome.runtime.onStartup.addListener(() => core.reconnect())
chrome.runtime.onInstalled.addListener(() => core.reconnect())
core.reconnect()
