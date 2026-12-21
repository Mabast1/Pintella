// Demos in the owner's own browser, as the account object runs them: which colleague drives the
// tab, what the tab shows, and each step the colleague takes there, timed with its pointer on the
// Stage so people see it move to a button before the button is pressed.
import {
  allowedHosts,
  BrowserLink,
  describePage,
  hostAllowed,
  isRiskyLabel,
  NOT_CONNECTED,
  pageForStage,
  parseBrowserAction,
  type BrowserAction,
  type BrowserDemo,
  type BrowserPage,
  type BrowserShot
} from './browser-link'
import type { Kv } from './kv'
import type { StageBrowser, StageFrame } from './stage'
import type { StageCue } from './stage-cues'
import type { StageScene } from './stage-scenes'

/** How long the Stage pointer takes to reach a part before the tab acts on it. */
export const POINTER_LEAD_MS = 550
/** How long before a pointing cue the tab starts bringing its part into view. */
export const REVEAL_LEAD_MS = 350

/** What a browser step tells the colleague: words, and a screenshot of the tab when there is one. */
export type BrowseAnswer = { text: string; image?: string }

/** Where a pixel of a screenshot sits on the Stage (the view is fitted whole and centered). */
export function shotToStage(shot: Pick<BrowserShot, 'w' | 'h'>, x: number, y: number) {
  return {
    x: Math.min(1, Math.max(0, ((1280 - shot.w) / 2 + x) / 1280)),
    y: Math.min(1, Math.max(0, ((720 - shot.h) / 2 + y) / 720))
  }
}

export type BrowserDemosDeps = {
  link: BrowserLink
  store: Kv
  now: () => number
  /** To the Stage pages of this colleague in this call. */
  sendStage: (meetingId: string, botId: string, frame: StageFrame) => void
  /** The colleague's name and color, for the tab group in the owner's browser. */
  profile: (botId: string) => Promise<{ name: string; color?: string } | undefined>
  /** The scene on this colleague's Stage now. */
  scene: (meetingId: string, botId: string) => Promise<StageScene | undefined>
  sleep: (ms: number) => Promise<void>
  log: (message: string, detail?: unknown) => void
}

const DEMO_KEY = 'browser-demo'
const pageKey = (meetingId: string, botId: string) => `browser-page:${meetingId}:${botId}`

export class BrowserDemos {
  private demo: BrowserDemo | null | undefined
  private readonly pages = new Map<string, BrowserPage>()
  /** The size of the last screenshot each colleague saw, to read its click_at spots. */
  private readonly shots = new Map<string, Pick<BrowserShot, 'w' | 'h'>>()

  constructor(private readonly deps: BrowserDemosDeps) {}

  private async current(): Promise<BrowserDemo | null> {
    if (this.demo === undefined) {
      this.demo = (await this.deps.store.get<BrowserDemo>(DEMO_KEY)) ?? null
    }
    return this.demo
  }

  private async setCurrent(demo: BrowserDemo | null): Promise<void> {
    this.demo = demo
    if (demo) {
      await this.deps.store.put(DEMO_KEY, demo)
    } else {
      await this.deps.store.delete(DEMO_KEY)
    }
  }

  /** What the account's Stage needs to run browser scenes. */
  get stage(): StageBrowser {
    return {
      show: (meetingId, botId, scene) =>
        this.show(meetingId, botId, scene).catch((error) =>
          this.deps.log('show failed', String(error))
        ),
      hide: (meetingId, botId) =>
        this.hide(meetingId, botId).catch((error) => this.deps.log('hide failed', String(error))),
      describe: async (meetingId, botId) =>
        this.deps.link.connected() ? describePage(await this.page(meetingId, botId)) : NOT_CONNECTED
    }
  }

  private async show(
    meetingId: string,
    botId: string,
    scene: Extract<StageScene, { kind: 'browser' }>
  ): Promise<void> {
    const before = await this.current()
    const url = scene.url ?? before?.url ?? ''
    const profile = await this.deps.profile(botId)
    const demo: BrowserDemo = {
      meetingId,
      botId,
      url,
      allow: allowedHosts(url, scene.allow ?? []),
      name: profile?.name ?? 'Colleague',
      color: profile?.color ?? '#ff5c8a'
    }
    if (
      before &&
      before.meetingId === meetingId &&
      before.botId === botId &&
      before.url === demo.url &&
      before.allow.join() === demo.allow.join()
    ) {
      return
    }
    if (before && (before.meetingId !== meetingId || before.botId !== botId)) {
      this.deps.link.stop(before.meetingId, before.botId)
    }
    await this.setCurrent(demo)
    if (!this.deps.link.start(demo)) {
      this.deps.sendStage(meetingId, botId, {
        type: 'browser-state',
        live: false,
        text: 'Waiting for a browser with the Pintella™ demo extension'
      })
      return
    }
    this.deps.sendStage(meetingId, botId, {
      type: 'browser-state',
      live: false,
      text: 'Opening the browser tab'
    })
  }

  private async hide(meetingId: string, botId: string): Promise<void> {
    const demo = await this.current()
    if (demo?.meetingId === meetingId && demo.botId === botId) {
      this.deps.link.stop(meetingId, botId)
      await this.setCurrent(null)
    }
  }

  /** A browser that just connected picks up the demo that is running, if any. */
  async connected(): Promise<void> {
    const demo = await this.current()
    if (demo) {
      this.deps.link.start(demo)
    }
  }

  private async page(meetingId: string, botId: string): Promise<BrowserPage | undefined> {
    const id = `${meetingId}:${botId}`
    const cached = this.pages.get(id)
    if (cached) {
      return cached
    }
    const stored = await this.deps.store.get<BrowserPage>(pageKey(meetingId, botId))
    if (stored) {
      this.pages.set(id, stored)
    }
    return stored
  }

  /** The tab reported what it shows. Only the demo that is running may report. */
  async reported(meetingId: string, botId: string, page: BrowserPage): Promise<void> {
    const demo = await this.current()
    if (demo?.meetingId !== meetingId || demo.botId !== botId) {
      return
    }
    this.pages.set(`${meetingId}:${botId}`, page)
    await this.deps.store.put(pageKey(meetingId, botId), page)
    this.deps.sendStage(meetingId, botId, pageForStage(page))
    this.deps.sendStage(meetingId, botId, { type: 'browser-state', live: true, text: '' })
  }

  /** Whether frames for this colleague may reach its Stage. */
  async streaming(meetingId: string, botId: string): Promise<boolean> {
    const demo = await this.current()
    return demo?.meetingId === meetingId && demo.botId === botId
  }

  async ended(meetingId: string, botId: string, reason: string): Promise<void> {
    this.deps.link.release(meetingId, botId)
    if (!(await this.streaming(meetingId, botId))) {
      return
    }
    await this.setCurrent(null)
    this.deps.sendStage(meetingId, botId, {
      type: 'browser-state',
      live: false,
      text: reason || 'The browser tab was closed'
    })
  }

  /**
   * One step the colleague takes in the tab, from its use_browser tool. The pointer goes first,
   * then the tab acts; it resolves with what the tab shows after, for the colleague to go on.
   */
  async act(meetingId: string, botId: string, raw: unknown): Promise<BrowseAnswer> {
    const parsed = parseBrowserAction(raw)
    if (typeof parsed === 'string') {
      return { text: parsed }
    }
    let action: BrowserAction = parsed
    if (parsed.action === 'click_at') {
      const shot = this.shots.get(`${meetingId}:${botId}`)
      if (!shot) {
        return { text: 'There is no screenshot yet to click in. Use look first.' }
      }
      const x = Math.min(parsed.x, shot.w)
      const y = Math.min(parsed.y, shot.h)
      action = { action: 'spot', fx: x / shot.w, fy: y / shot.h }
      if (await this.streaming(meetingId, botId)) {
        this.deps.sendStage(meetingId, botId, {
          type: 'cue',
          cue: { action: 'click', target: shotToStage(shot, x, y) },
          at: 0
        })
        await this.deps.sleep(POINTER_LEAD_MS)
      }
    }
    return this.step(meetingId, botId, action)
  }

  private async step(
    meetingId: string,
    botId: string,
    action: BrowserAction
  ): Promise<BrowseAnswer> {
    const scene = await this.deps.scene(meetingId, botId)
    if (scene?.kind !== 'browser' || !(await this.streaming(meetingId, botId))) {
      return {
        text: 'No browser tab is on your screen. Show one first with show_on_screen (a browser scene with the url to start at).'
      }
    }
    if (!this.deps.link.connected()) {
      return { text: NOT_CONNECTED }
    }
    const refused = await this.refuse(meetingId, botId, action)
    if (refused) {
      return { text: refused }
    }
    if (
      action.action === 'click' ||
      action.action === 'type' ||
      action.action === 'hover' ||
      action.action === 'choose'
    ) {
      // Into comfortable view first (scrolling whatever holds it), then the pointer, then the act.
      const shown = await this.deps.link.act(meetingId, botId, { action: 'reveal', el: action.el })
      if (shown.page) {
        await this.reported(meetingId, botId, shown.page)
      }
      if (!shown.ok) {
        return {
          text: `Did not work: ${shown.text || 'That part is not on the page any more.'}\n\n${describePage(shown.page ?? (await this.page(meetingId, botId)))}`
        }
      }
      this.deps.sendStage(meetingId, botId, {
        type: 'cue',
        cue: { action: action.action === 'click' ? 'click' : 'point', target: { el: action.el } },
        at: 0
      })
      await this.deps.sleep(POINTER_LEAD_MS)
    } else if (action.action === 'reveal') {
      // Show a part: scroll it fully into view, then point at it.
      const result = await this.deps.link.act(meetingId, botId, action)
      if (result.page) {
        await this.reported(meetingId, botId, result.page)
      }
      if (result.ok) {
        this.deps.sendStage(meetingId, botId, {
          type: 'cue',
          cue: { action: 'point', target: { el: action.el } },
          at: 0
        })
      }
      const shownPage = result.page ?? (await this.page(meetingId, botId))
      return {
        text: `${result.ok ? 'Done: it is in full view and your pointer is on it' : `Did not work: ${result.text || 'not found'}`}.\n\n${describePage(shownPage)}`
      }
    } else if (action.action === 'media') {
      // The pointer goes to the player being played or paused, so people look at it.
      // With no part named, the biggest player on screen: the one the extension plays.
      const player =
        action.el ??
        (await this.page(meetingId, botId))?.elements
          .filter((entry) => entry.role === 'video')
          // The player people can see most of: its area really in sight (window, panels and bars
          // cut away). Older extensions don't report that: clip to the 1280x720 Stage instead.
          .map((entry) => ({
            entry,
            area:
              entry.seen ??
              Math.max(0, Math.min(1280, entry.x + entry.w) - Math.max(0, entry.x)) *
                Math.max(0, Math.min(720, entry.y + entry.h) - Math.max(0, entry.y))
          }))
          .sort((a, b) => b.area - a.area)[0]?.entry.id
      // The extension plays the same player the pointer goes to.
      if (player && !action.el) action = { ...action, el: player }
      if (player) {
        this.deps.sendStage(meetingId, botId, {
          type: 'cue',
          cue: { action: 'point', target: { el: player } },
          at: 0
        })
        await this.deps.sleep(POINTER_LEAD_MS)
      }
    } else if (action.action === 'scroll' && action.el) {
      this.deps.sendStage(meetingId, botId, {
        type: 'cue',
        cue: { action: 'point', target: { el: action.el } },
        at: 0
      })
      await this.deps.sleep(POINTER_LEAD_MS)
    }
    const result = await this.deps.link.act(meetingId, botId, action)
    if (result.page) {
      await this.reported(meetingId, botId, result.page)
    }
    const page = result.page ?? (await this.page(meetingId, botId))
    const text = `${result.ok ? 'Done' : 'Did not work'}${result.text ? `: ${result.text}` : '.'}\n\n${describePage(page)}`
    if (!result.shot) {
      return { text }
    }
    this.shots.set(`${meetingId}:${botId}`, { w: result.shot.w, h: result.shot.h })
    return {
      text: `${text}\n\nThe screenshot shows the tab as people see it (${result.shot.w}x${result.shot.h} pixels; click_at takes x and y in these pixels).`,
      image: result.shot.data
    }
  }

  /**
   * A click, type or scroll cue written inside a sentence, on a browser scene: the pointer is
   * already on its way (the Stage got the cue), so the tab acts once it arrives.
   */
  async cued(meetingId: string, botId: string, cue: StageCue, at: number): Promise<void> {
    const looks =
      cue.action === 'point' ||
      cue.action === 'highlight' ||
      cue.action === 'underline' ||
      cue.action === 'zoom'
    if (cue.action !== 'click' && cue.action !== 'type' && cue.action !== 'scroll' && !looks) {
      return
    }
    if (!('el' in cue.target) || !/^e\d{1,5}$/.test(cue.target.el)) {
      return
    }
    const scene = await this.deps.scene(meetingId, botId)
    if (scene?.kind !== 'browser' || !(await this.streaming(meetingId, botId))) {
      return
    }
    const el = cue.target.el
    if (looks) {
      // Pointing at something cut off by the edge or a panel: it is scrolled fully into view just
      // before the pointer sets off, and the pointer follows it as it moves.
      await this.deps.sleep(Math.max(0, at - this.deps.now() - REVEAL_LEAD_MS))
      const shown = await this.deps.link.act(meetingId, botId, { action: 'reveal', el })
      if (shown.page) {
        await this.reported(meetingId, botId, shown.page)
      }
      return
    }
    const action: BrowserAction =
      cue.action === 'click'
        ? { action: 'click', el }
        : cue.action === 'type'
          ? { action: 'type', el, text: cue.text }
          : { action: 'reveal', el }
    if (await this.refuse(meetingId, botId, action)) {
      return
    }
    await this.deps.sleep(
      Math.max(0, at - this.deps.now()) + (cue.action === 'scroll' ? 0 : POINTER_LEAD_MS)
    )
    const result = await this.deps.link.act(meetingId, botId, action)
    if (result.page) {
      await this.reported(meetingId, botId, result.page)
    }
  }

  /** Steps the colleague is never allowed to take for anyone: risky buttons and other sites. */
  private async refuse(
    meetingId: string,
    botId: string,
    action: BrowserAction
  ): Promise<string | null> {
    const demo = await this.current()
    if (action.action === 'open' && demo && !hostAllowed(action.url, demo.allow)) {
      return `That site is not part of this demo (allowed: ${demo.allow.join(', ') || 'none'}). Say you can't open it here.`
    }
    if (action.action === 'click') {
      const element = (await this.page(meetingId, botId))?.elements.find(
        (entry) => entry.id === action.el
      )
      if (element && isRiskyLabel(element.name)) {
        return `"${element.name}" would change something real, so you may point at it but not press it. Point at it and say what it would do.`
      }
    }
    return null
  }
}
