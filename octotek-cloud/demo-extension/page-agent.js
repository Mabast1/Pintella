// Runs inside the demo tab (through the debugger, never as a content script on other tabs). It
// names the parts of the page a colleague can point at, keeps secrets blurred in the picture and
// out of the words it reports, and answers a few small questions about the page.
// It must stay self-contained: it is sent to the page as source text.
export function pageAgent(command) {
  const W = window
  if (!W.__pintellaDemo) {
    const ids = new WeakMap()
    const byId = new Map()
    let next = 1
    const SECRET = new RegExp(
      [
        '\\b(?:sk|pk|rk)[-_](?:live|test|proj)?[-_]?[A-Za-z0-9]{16,}\\b',
        '\\bgh[pousr]_[A-Za-z0-9]{30,}\\b',
        '\\bgithub_pat_[A-Za-z0-9_]{30,}\\b',
        '\\bAKIA[0-9A-Z]{16}\\b',
        '\\bxox[abposr]-[A-Za-z0-9-]{10,}\\b',
        '\\beyJ[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}\\b',
        '\\bAIza[0-9A-Za-z_-]{35}\\b',
        '-----BEGIN [A-Z ]*PRIVATE KEY-----',
        '\\b(?:\\d[ -]?){13,19}\\b'
      ].join('|'),
      'g'
    )
    const luhn = (text) => {
      const digits = text.replace(/\D/g, '')
      if (digits.length < 13 || digits.length > 19) return false
      let sum = 0
      for (let i = 0; i < digits.length; i++) {
        let d = Number(digits[digits.length - 1 - i])
        if (i % 2) {
          d *= 2
          if (d > 9) d -= 9
        }
        sum += d
      }
      return sum % 10 === 0
    }
    const isSecret = (match) => (/^[\d -]+$/.test(match) ? luhn(match) : true)
    const hide = (text) => text.replace(SECRET, (match) => (isSecret(match) ? '[hidden]' : match))

    // Fields that hold secrets are blurred by a style sheet; secrets in text get a blurred box drawn
    // over them, so the page's own nodes are never changed.
    const style = document.createElement('style')
    style.textContent =
      'input[type=password],input[autocomplete^="cc-"],input[autocomplete="one-time-code"],input[name*="card" i],input[name*="cvc" i],input[name*="cvv" i],input[name*="ssn" i],input[name*="secret" i],input[name*="token" i],[data-private],[data-sensitive],[data-pintella-private]{filter:blur(7px)!important}'
    ;(document.head || document.documentElement).appendChild(style)
    const veil = document.createElement('div')
    veil.setAttribute('aria-hidden', 'true')
    veil.style.cssText =
      'position:fixed;inset:0;pointer-events:none;z-index:2147483647;contain:strict'
    document.documentElement.appendChild(veil)

    const visible = (el) => {
      const r = el.getBoundingClientRect()
      if (r.width < 2 || r.height < 2) return null
      if (r.bottom < 0 || r.right < 0 || r.top > innerHeight || r.left > innerWidth) return null
      const s = getComputedStyle(el)
      if (s.visibility === 'hidden' || s.display === 'none' || Number(s.opacity) === 0) return null
      // Faded out with a parent (a video player's controls that only show on hover): not seen.
      if (!seen(el)) return null
      return r
    }
    /** Whether text in this element can be seen. A display: contents element has no box, so its
     * own visibility counts (it can override a hidden parent) with the drawn parent's opacity. */
    function textSeen(el) {
      if (getComputedStyle(el).display !== 'contents') return seen(el)
      if (getComputedStyle(el).visibility !== 'visible') return false
      const box = boxed(el)
      if (box.checkVisibility) return box.checkVisibility({ opacityProperty: true })
      return seen(box)
    }
    /** The nearest element that draws a box (display: contents elements have none). */
    function boxed(el) {
      let at = el
      while (at && at.parentElement && getComputedStyle(at).display === 'contents')
        at = at.parentElement
      return at || el
    }

    function seen(el) {
      if (el.checkVisibility)
        return el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
      for (let at = el; at && at !== document.documentElement; at = at.parentElement) {
        if (Number(getComputedStyle(at).opacity) < 0.05) return false
      }
      return true
    }

    const textNodes = () => {
      const walker = document.createTreeWalker(
        document.body || document.documentElement,
        NodeFilter.SHOW_TEXT,
        {
          acceptNode: (node) => {
            const parent = node.parentElement
            if (
              !parent ||
              !node.nodeValue.trim() ||
              parent.closest('script,style,noscript,template') ||
              !textSeen(parent)
            ) {
              return NodeFilter.FILTER_REJECT
            }
            return NodeFilter.FILTER_ACCEPT
          }
        }
      )
      const nodes = []
      for (let node = walker.nextNode(); node && nodes.length < 4000; node = walker.nextNode()) {
        nodes.push(node)
      }
      return nodes
    }

    const drawVeil = () => {
      const boxes = []
      for (const node of textNodes()) {
        const value = node.nodeValue
        SECRET.lastIndex = 0
        for (let m = SECRET.exec(value); m; m = SECRET.exec(value)) {
          if (!isSecret(m[0])) continue
          const range = document.createRange()
          range.setStart(node, m.index)
          range.setEnd(node, m.index + m[0].length)
          for (const r of range.getClientRects()) {
            if (r.bottom > 0 && r.top < innerHeight && boxes.length < 200) boxes.push(r)
          }
        }
      }
      veil.replaceChildren(
        ...boxes.map((r) => {
          const box = document.createElement('div')
          box.style.cssText = `position:absolute;left:${r.left - 3}px;top:${r.top - 2}px;width:${r.width + 6}px;height:${r.height + 4}px;border-radius:5px;backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);background:rgba(127,127,127,.25)`
          return box
        })
      )
    }

    let queued = false
    const changed = (why) => {
      if (queued) return
      queued = true
      requestAnimationFrame(() => {
        queued = false
        drawVeil()
        if (typeof W.__pintellaPing === 'function') W.__pintellaPing(why)
      })
    }
    addEventListener('scroll', () => changed('scroll'), { capture: true, passive: true })
    addEventListener('resize', () => changed('resize'))
    let mutations = 0
    // Changes to the page itself (not our own veil): new content, or panels shown and hidden.
    new MutationObserver((records) => {
      const real = records.filter((record) => !veil.contains(record.target)).length
      if (!real) return
      const was = mutations
      mutations += real
      if (Math.floor(was / 4) !== Math.floor(mutations / 4) || was === 0) changed('mutation')
    }).observe(document.documentElement, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: [
        'class',
        'style',
        'hidden',
        'open',
        'aria-expanded',
        'aria-hidden',
        'data-state'
      ]
    })

    const PARTS =
      'a[href],button,input:not([type=hidden]),select,textarea,summary,[contenteditable=""],[contenteditable=true],[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=switch],[role=option],[role=combobox],[role=textbox],h1,h2,h3,video,[data-pintella-point]'

    // Things that open something when clicked but aren't links or buttons: table rows, names in a
    // list, cards, bare icons that slide out a panel. Apps wire these up in script, so they are found
    // the way a person finds them: by looking at what is on screen. The view is hit-tested on a grid
    // (so only what is really visible and on top counts), and each hit climbs to the element that
    // owns the click: the outermost one the pointer turns into a hand over, or one with a click
    // handler (plain, React or Vue), or one that takes keyboard focus.
    const marked = new WeakSet()
    const KNOWN =
      'a[href],button,[role=button],[role=link],[role=tab],[role=menuitem],label,summary,input,select,textarea'
    const handler = (el) => {
      if (el.hasAttribute('onclick') || typeof el.onclick === 'function') return true
      for (const key in el) {
        if (key.startsWith('__reactProps$')) {
          const props = el[key]
          return !!(props && (props.onClick || props.onMouseDown || props.onPointerDown))
        }
        if (key === '_vei') return !!(el._vei && (el._vei.onClick || el._vei.onMousedown))
      }
      return false
    }
    const clickables = () => {
      const out = []
      const seen = new Set()
      const owners = new Set()
      const pointer = new Map()
      const hand = (el) => {
        let value = pointer.get(el)
        if (value === undefined) {
          value = getComputedStyle(el).cursor === 'pointer'
          pointer.set(el, value)
        }
        return value
      }
      const big = innerWidth * innerHeight * 0.5
      // Things that take keyboard focus or have a click attribute are found directly too, so a
      // small one between grid points is never missed.
      for (const el of document.querySelectorAll('[tabindex]:not([tabindex="-1"]),[onclick]')) {
        if (out.length >= 150 || owners.has(el) || el.matches(KNOWN) || el.closest(KNOWN)) continue
        if (el === document.body || el === document.documentElement) continue
        const r = visible(el)
        if (!r || r.width * r.height > big) continue
        owners.add(el)
        marked.add(el)
        out.push(el)
      }
      const step = Math.max(14, Math.round(Math.sqrt((innerWidth * innerHeight) / 3200)))
      for (let y = step / 2; y < innerHeight; y += step) {
        for (let x = step / 2; x < innerWidth; x += step) {
          const hit = document.elementFromPoint(x, y)
          if (!hit || seen.has(hit) || veil.contains(hit)) continue
          seen.add(hit)
          if (hit.closest(KNOWN)) continue
          let owner = null
          for (let at = hit; at && at !== document.body && at !== document.documentElement;) {
            const parent = at.parentElement
            if (hand(at) && !(parent && hand(parent))) {
              owner = at
              break
            }
            if (handler(at) || (at.hasAttribute('tabindex') && at.tabIndex >= 0)) {
              owner = at
              break
            }
            at = parent
          }
          if (!owner || owners.has(owner)) continue
          owners.add(owner)
          const r = visible(owner)
          if (!r || r.width * r.height > big) continue
          marked.add(owner)
          out.push(owner)
          if (out.length >= 150) return out
        }
      }
      return out
    }

    // A bare icon has no words: its name comes from what the app calls it (label, title, test id,
    // class or icon name), like "search icon".
    const ICON_WORDS =
      /\b(search|close|menu|hamburger|notifications?|bell|settings|gear|profile|user|account|avatar|cart|filter|play|pause|mute|unmute|volume|sound|next|previous|prev|back|forward|add|plus|edit|delete|trash|share|more|help|home|expand|collapse|chevron|arrow|download|upload|calendar|info|favorite|heart|star|bookmark|sidebar|fullscreen|logout|login)\b/i
    const iconName = (el) => {
      const svgTitle = el.querySelector && el.querySelector('svg title')
      if (svgTitle && svgTitle.textContent.trim()) return svgTitle.textContent.trim()
      const named = el.querySelector && el.querySelector('[aria-label],[title]')
      if (named) return named.getAttribute('aria-label') || named.getAttribute('title')
      const bits = []
      for (const node of [el, ...(el.querySelectorAll ? el.querySelectorAll('*') : [])].slice(
        0,
        12
      )) {
        const cls =
          typeof node.className === 'string'
            ? node.className
            : node.className && node.className.baseVal
        bits.push(
          cls || '',
          node.id || '',
          node.getAttribute('data-testid') || '',
          node.getAttribute('data-icon') || '',
          node.getAttribute('data-name') || '',
          node.getAttribute('href') || node.getAttribute('xlink:href') || '',
          node.getAttribute('src') || ''
        )
      }
      const words = bits
        .join(' ')
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .replace(/[^A-Za-z]+/g, ' ')
      const match = ICON_WORDS.exec(words)
      return match
        ? `${match[1].toLowerCase()} icon`
        : el.querySelector && el.querySelector('img')
          ? 'picture'
          : 'icon'
    }

    const roleOf = (el) => {
      if (marked.has(el) && !el.getAttribute('role')) return 'clickable'
      const role = el.getAttribute('role')
      if (role) return role
      const tag = el.tagName
      if (tag === 'A') return 'link'
      if (tag === 'BUTTON' || tag === 'SUMMARY') return 'button'
      if (tag === 'SELECT') return 'select'
      if (tag === 'TEXTAREA') return 'field'
      if (tag === 'INPUT') {
        const type = (el.getAttribute('type') || 'text').toLowerCase()
        if (type === 'checkbox' || type === 'radio') return type
        if (type === 'submit' || type === 'button' || type === 'reset') return 'button'
        return type === 'password' ? 'password field' : 'field'
      }
      if (/^H[1-3]$/.test(tag)) return 'heading'
      if (tag === 'VIDEO') return 'video'
      if (el.isContentEditable) return 'field'
      return 'item'
    }

    // A name people can't read anywhere on screen: a label only screen readers or tooltips get.
    const unwritten = (el) => {
      if (el.tagName === 'VIDEO' || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')
        return false
      const label = el.getAttribute('aria-label') || el.getAttribute('title') || ''
      if (!label.trim()) return !(el.innerText || '').trim() && !el.querySelector('img[alt]')
      const shown = (el.innerText || '').replace(/\s+/g, ' ').trim().toLowerCase()
      return !shown.includes(label.replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 24))
    }
    const nameOf = (el) => {
      if (el.tagName === 'VIDEO') return videoState(el)
      const label =
        el.getAttribute('aria-label') ||
        (el.labels && el.labels[0] && el.labels[0].innerText) ||
        (el.tagName === 'INPUT' && /^(submit|button|reset)$/i.test(el.type) ? el.value : '') ||
        el.innerText ||
        el.getAttribute('placeholder') ||
        el.getAttribute('title') ||
        el.getAttribute('alt') ||
        (el.querySelector && el.querySelector('img[alt]') && el.querySelector('img[alt]').alt) ||
        (el.querySelector && (el.querySelector('svg,img') || el.tagName === 'svg')
          ? iconName(el)
          : '') ||
        ''
      return hide(label.replace(/\s+/g, ' ').trim()).slice(0, 90)
    }

    const idOf = (el) => {
      let id = ids.get(el)
      if (!id) {
        id = `e${next++}`
        ids.set(el, id)
        byId.set(id, new WeakRef(el))
      }
      return id
    }

    const find = (id) => {
      const ref = byId.get(id)
      const el = ref && ref.deref()
      return el && el.isConnected ? el : null
    }

    // A heading or line of text is as wide as its words, not as the block it sits in, so the
    // pointer lands on the title rather than in the empty space beside it.
    const inked = (el, r) => {
      if (!r || !/^(H[1-6]|P|LABEL|LI|TD|TH|DT|DD|LEGEND|CAPTION)$/.test(el.tagName)) return r
      try {
        const range = document.createRange()
        range.selectNodeContents(el)
        const q = range.getBoundingClientRect()
        if (q.width > 4 && q.height > 4 && q.width < r.width - 8) return q
      } catch {}
      return r
    }

    const snapshot = () => {
      const s = Math.min(1280 / innerWidth, 720 / innerHeight)
      const fit = { s, x: (1280 - innerWidth * s) / 2, y: (720 - innerHeight * s) / 2 }
      const elements = []
      for (const el of [...document.querySelectorAll(PARTS), ...clickables()]) {
        if (elements.length >= 240) break
        const r = inked(el, visible(el))
        if (!r) continue
        const v = viewOf(el)
        // Hidden by the panel around it (scrolled away inside a sidebar or list): not seen.
        if (r.bottom <= v.top || r.top >= v.bottom || r.right <= v.left || r.left >= v.right)
          continue
        elements.push({
          id: idOf(el),
          role: roleOf(el),
          name: nameOf(el),
          ...(cutOff(el) ? { cut: true } : {}),
          ...(unwritten(el) ? { unlabeled: true } : {}),
          // For players: how much of it is really in sight (window, panels and bars cut away), so
          // "the player on screen" means the one people can see most of.
          ...(/^(VIDEO|AUDIO|IFRAME)$/.test(el.tagName)
            ? {
                seen: Math.round(
                  Math.max(0, Math.min(r.right, v.right) - Math.max(r.left, v.left)) *
                    Math.max(0, Math.min(r.bottom, v.bottom) - Math.max(r.top, v.top)) *
                    fit.s *
                    fit.s
                )
              }
            : {}),
          // In the Stage's 1280x720 picture, where the view is fitted whole and centered.
          x: Math.round(fit.x + r.left * fit.s),
          y: Math.round(fit.y + r.top * fit.s),
          w: Math.round(r.width * fit.s),
          h: Math.round(r.height * fit.s)
        })
      }
      const words = []
      let length = 0
      for (const node of textNodes()) {
        const parent = node.parentElement
        if (!parent || !visible(parent)) continue
        const text = node.nodeValue.replace(/\s+/g, ' ').trim()
        if (!text) continue
        words.push(text)
        length += text.length + 1
        if (length > 4000) break
      }
      const frames = [...document.querySelectorAll('iframe')].filter((f) => visible(f)).length
      const dialog = [
        ...document.querySelectorAll(
          '[role=dialog],[aria-modal=true],dialog[open],[role=alertdialog]'
        )
      ].find((d) => visible(d))
      return {
        url: location.href,
        title: hide(document.title || '').slice(0, 160),
        elements,
        ...(frames ? { frames } : {}),
        ...(dialog ? { dialog: coverName(dialog).name } : {}),
        scroll: {
          up: pageScrolls('y') && room(page(), -1),
          down: pageScrolls('y') && room(page(), 1)
        },
        text: hide(words.join(' ')).slice(0, 4000)
      }
    }

    // ---- where things are, and bringing them into comfortable view ----------------------------
    //
    // A person presenting never points at something cut off by the edge of the window, a panel or
    // a sticky header: they scroll it fully into view first (up, down or sideways, in whichever
    // box holds it), wait for it to stop moving, and only then point or click. This is that.

    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
    const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()))
    const page = () => document.scrollingElement || document.documentElement

    // Only boxes a person could scroll move: never one with overflow hidden or clip, which scripts
    // can still scroll but which leaves app layouts broken (headers pushed off, blank space).
    const overflows = (el, axis) =>
      axis === 'y' ? el.scrollHeight > el.clientHeight + 1 : el.scrollWidth > el.clientWidth + 1
    const pageScrolls = (axis = 'y') => {
      const prop = axis === 'y' ? 'overflowY' : 'overflowX'
      const blocked = (el) => /hidden|clip/.test(getComputedStyle(el)[prop])
      const size =
        axis === 'y' ? page().scrollHeight > innerHeight + 1 : page().scrollWidth > innerWidth + 1
      return (
        !blocked(document.documentElement) && !(document.body && blocked(document.body)) && size
      )
    }
    const scrollable = (el, axis = 'y') => {
      if (el === page()) return pageScrolls(axis)
      if (!overflows(el, axis)) return false
      const style = getComputedStyle(el)
      return /auto|scroll|overlay/.test(axis === 'y' ? style.overflowY : style.overflowX)
    }
    const room = (el, d, axis = 'y') =>
      axis === 'y'
        ? d > 0
          ? el.scrollHeight - el.clientHeight - el.scrollTop > 1
          : el.scrollTop > 1
        : d > 0
          ? el.scrollWidth - el.clientWidth - el.scrollLeft > 1
          : el.scrollLeft > 1
    // The boxes that can scroll an element into view (either way), nearest first, then the page.
    const scrollParents = (el) => {
      const out = []
      for (let at = el.parentElement; at; at = at.parentElement) {
        if (at === document.body || at === document.documentElement) break
        if (scrollable(at, 'y') || scrollable(at, 'x')) out.push(at)
      }
      if (pageScrolls('y') || pageScrolls('x')) out.push(page())
      return out
    }

    const pinned = (el) => {
      for (let at = el; at && at !== document.documentElement; at = at.parentElement) {
        const position = getComputedStyle(at).position
        if (position === 'fixed' || position === 'sticky') return at
      }
      return null
    }
    // Bars that stay put over the page (a sticky header, a cookie bar, a bottom toolbar): the
    // window minus them is where things can be seen. Found by looking along the top and bottom.
    let insetMemo = { at: 0, value: null }
    const insets = (except) => {
      if (!except && insetMemo.value && performance.now() - insetMemo.at < 150)
        return insetMemo.value
      const value = measureInsets(except)
      if (!except) insetMemo = { at: performance.now(), value }
      return value
    }
    const measureInsets = (except) => {
      const bars = []
      const xs = [0.2, 0.5, 0.8].map((f) => Math.round(innerWidth * f))
      const seen = new Set()
      const look = (y, fromTop) => {
        for (const x of xs) {
          const hit = document.elementFromPoint(x, y)
          if (!hit || veil.contains(hit)) continue
          const bar = pinned(hit)
          if (!bar || seen.has(bar) || (except && (bar.contains(except) || except.contains(bar))))
            continue
          const r = bar.getBoundingClientRect()
          if (r.width < innerWidth * 0.3 || r.height > innerHeight * 0.4) continue
          if (fromTop && r.top <= 4) bars.push({ top: r.bottom, left: r.left, right: r.right })
          else if (!fromTop && r.bottom >= innerHeight - 4)
            bars.push({ bottom: r.top, left: r.left, right: r.right })
          else continue
          seen.add(bar)
        }
      }
      for (const y of [2, 24, 56, 96]) look(y, true)
      for (const y of [2, 24, 56, 96]) look(innerHeight - y, false)
      return bars
    }
    // The window less the bars that lie over this element's column.
    const windowFor = (el, bars) => {
      const r = el.getBoundingClientRect()
      const v = { top: 0, bottom: innerHeight, left: 0, right: innerWidth }
      for (const bar of bars) {
        if (bar.right <= r.left || bar.left >= r.right) continue
        if (bar.top !== undefined) v.top = Math.max(v.top, bar.top)
        if (bar.bottom !== undefined) v.bottom = Math.min(v.bottom, bar.bottom)
      }
      return v
    }
    // What part of a box can be seen: inside the window (less sticky bars) and every panel around it.
    const viewOf = (el) => {
      let v = windowFor(el, pinned(el) ? insets(el) : insets())
      for (let at = el.parentElement; at && at !== document.body; at = at.parentElement) {
        const style = getComputedStyle(at)
        if (!/(auto|scroll|overlay|hidden|clip)/.test(style.overflowX + style.overflowY)) continue
        const r = at.getBoundingClientRect()
        v = {
          top: Math.max(v.top, r.top + at.clientTop),
          bottom: Math.min(v.bottom, r.top + at.clientTop + at.clientHeight),
          left: Math.max(v.left, r.left + at.clientLeft),
          right: Math.min(v.right, r.left + at.clientLeft + at.clientWidth)
        }
      }
      return v
    }
    const MARGIN = 14
    // Comfortable: the whole thing in sight with a little room around it (or, for something bigger
    // than the view, its start in sight and as much of it as fits).
    const comfortable = (el) => {
      const r = el.getBoundingClientRect()
      const v = viewOf(el)
      const fitsY = r.height <= v.bottom - v.top - 2 * MARGIN
      const fitsX = r.width <= v.right - v.left - 2 * MARGIN
      const okY = fitsY
        ? r.top >= v.top + MARGIN - 1 && r.bottom <= v.bottom - MARGIN + 1
        : r.top >= v.top - 1 && r.top <= v.top + MARGIN * 3
      const okX = fitsX
        ? r.left >= v.left + MARGIN - 1 && r.right <= v.right - MARGIN + 1
        : r.left >= v.left - 1 && r.left <= v.left + MARGIN * 3
      return { ok: okY && okX, okY, okX, r, v }
    }
    const cutOff = (el) => {
      const r = el.getBoundingClientRect()
      const v = viewOf(el)
      return (
        r.top < v.top - 1 || r.bottom > v.bottom + 1 || r.left < v.left - 1 || r.right > v.right + 1
      )
    }
    // Waits until it stops moving: the same box two frames running (smooth scrolls, animations).
    const settled = async (el, limit = 900) => {
      const end = performance.now() + limit
      let last = el.getBoundingClientRect()
      let same = 0
      while (performance.now() < end) {
        await frame()
        const r = el.getBoundingClientRect()
        same = Math.abs(r.top - last.top) < 0.5 && Math.abs(r.left - last.left) < 0.5 ? same + 1 : 0
        last = r
        if (same >= 2) return
      }
    }
    const glide = (box, top, left) => {
      const smooth =
        Math.abs(top - box.scrollTop) + Math.abs(left - box.scrollLeft) < innerHeight * 3
      box.scrollTo({ top, left, behavior: smooth ? 'smooth' : 'auto' })
    }
    // Brings it into comfortable view: each box that holds it scrolls just enough (centering it,
    // or its start when it is bigger), nearest box first, never a box a person couldn't scroll.
    const bringIntoView = async (el) => {
      for (let pass = 0; pass < 3; pass++) {
        const now = comfortable(el)
        if (now.ok) break
        let moved = false
        for (const box of scrollParents(el)) {
          const c = comfortable(el)
          if (c.ok) break
          const r = c.r
          const isPage = box === page()
          const b = isPage
            ? c.v
            : (() => {
                const q = box.getBoundingClientRect()
                return {
                  top: Math.max(c.v.top, q.top + box.clientTop),
                  bottom: Math.min(c.v.bottom, q.top + box.clientTop + box.clientHeight),
                  left: Math.max(c.v.left, q.left + box.clientLeft),
                  right: Math.min(c.v.right, q.left + box.clientLeft + box.clientWidth)
                }
              })()
          let dy = 0
          let dx = 0
          if (!c.okY && scrollable(box, 'y')) {
            const room = b.bottom - b.top
            dy =
              r.height <= room - 2 * MARGIN
                ? r.top + r.height / 2 - (b.top + room / 2)
                : r.top - (b.top + MARGIN)
          }
          if (!c.okX && scrollable(box, 'x')) {
            const room = b.right - b.left
            dx =
              r.width <= room - 2 * MARGIN
                ? r.left + r.width / 2 - (b.left + room / 2)
                : r.left - (b.left + MARGIN)
          }
          if (Math.abs(dy) < 2 && Math.abs(dx) < 2) continue
          const top = Math.max(0, Math.min(box.scrollHeight - box.clientHeight, box.scrollTop + dy))
          const left = Math.max(0, Math.min(box.scrollWidth - box.clientWidth, box.scrollLeft + dx))
          if (Math.abs(top - box.scrollTop) < 1 && Math.abs(left - box.scrollLeft) < 1) continue
          glide(box, top, left)
          moved = true
          await settled(el)
        }
        if (!moved) break
      }
      await settled(el, 400)
      const c = comfortable(el)
      return { ok: true, comfortable: c.ok, cut: cutOff(el) }
    }

    // What covers a spot, if not the part itself: a dialog, a cookie banner, a menu left open.
    const coverName = (hit) => {
      const box =
        hit.closest(
          '[role=dialog],[aria-modal=true],dialog,[role=alertdialog],[role=menu],[role=listbox]'
        ) ||
        pinned(hit) ||
        hit
      const label =
        box.getAttribute('aria-label') ||
        (box.querySelector &&
          box.querySelector('h1,h2,h3,[role=heading]') &&
          box.querySelector('h1,h2,h3,[role=heading]').innerText) ||
        box.innerText ||
        ''
      const buttons = box.querySelectorAll
        ? [...box.querySelectorAll('button,[role=button],a[href]')]
            .map((b) => nameOf(b))
            .filter(Boolean)
            .slice(0, 6)
        : []
      const kind = () => {
        const role = box.getAttribute && box.getAttribute('role')
        if (/dialog/.test(role || '') || box.tagName === 'DIALOG' || box.getAttribute('aria-modal'))
          return 'a pop-up window'
        if (role === 'menu' || role === 'listbox') return 'an open menu'
        if (role === 'tooltip') return 'a tooltip'
        const r = box.getBoundingClientRect()
        if (r.top <= 4 && r.height < innerHeight * 0.3) return 'the bar along the top'
        if (r.bottom >= innerHeight - 4 && r.height < innerHeight * 0.4)
          return 'the bar along the bottom'
        return 'a floating panel'
      }
      return {
        name: hide(label.replace(/\s+/g, ' ').trim()).slice(0, 70) || kind(),
        buttons
      }
    }

    // What a scroll moves: the panel holding a named part (like the sidebar), else the page, else
    // the biggest panel in view that scrolls that way (apps often scroll an inner panel).
    const scroller = (d, axis, id) => {
      if (id) {
        const el = find(id)
        if (el)
          return (
            scrollParents(el).find((box) => scrollable(box, axis) && room(box, d, axis)) || null
          )
      }
      if (pageScrolls(axis) && room(page(), d, axis)) return page()
      let best = null
      let area = 0
      for (const el of document.querySelectorAll('body *')) {
        if (!scrollable(el, axis) || !room(el, d, axis)) continue
        const r = visible(el)
        if (!r) continue
        const seen =
          Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0)) *
          Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0))
        if (seen > area) {
          area = seen
          best = el
        }
      }
      return best
    }

    // Where a person would click on it, and whether that spot really shows it (not clipped by a
    // panel, not under a header or dialog).
    // Wide things (a table row, a card) are clicked on their first words, where a person would.
    const firstWords = (el) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.textContent.trim()) continue
        const range = document.createRange()
        range.selectNodeContents(node)
        const q = range.getBoundingClientRect()
        if (q.width > 2 && q.height > 2 && q.bottom > 0 && q.top < innerHeight) return q
      }
      return null
    }
    // Something over a part only counts as covering it when it is a real layer of its own: a
    // dialog, a menu, a banner or bar pinned over the page. A see-through layer inside the same
    // widget (a video player's control layer, a card's stretched link, a label over its input)
    // takes the click for the part, the way it does for a person.
    const LAYER =
      '[role=dialog],[aria-modal=true],dialog,[role=alertdialog],[role=menu],[role=listbox],[role=tooltip]'
    // A panel laid over the page with absolute position (a custom menu or popover with no role)
    // covers a part unless the two sit in the same small widget (a close shared parent).
    // A layer of the same small widget sits snugly over the part (a video's control layer, a
    // stretched link): it shares one of the part's close ancestors (never the page itself), is not
    // much bigger than the part, and lies over it rather than beside it.
    const sameWidget = (hit, el) => {
      let near = null
      for (let at = el.parentElement, i = 0; at && i < 3; at = at.parentElement, i++) {
        if (at === document.body || at === document.documentElement) break
        if (at.contains(hit)) {
          near = at
          break
        }
      }
      if (!near) return false
      // A control layer or stretched link is see-through: the part still shows under it. A panel
      // with its own fill or picture hides the part, so it is a cover even inside the widget.
      for (let at = hit; at && at !== near; at = at.parentElement) {
        const st = getComputedStyle(at)
        const fill = /rgba?\(([^)]+)\)/.exec(st.backgroundColor)
        const alpha = fill ? Number(fill[1].split(',')[3] ?? 1) : 0
        if (alpha > 0.4 || st.backgroundImage !== 'none' || Number(st.opacity) === 0) return false
      }
      const a = el.getBoundingClientRect()
      const b = hit.getBoundingClientRect()
      const area = (r) => Math.max(1, r.width * r.height)
      const ox = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left))
      const oy = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top))
      return area(b) <= 3 * area(a) && ox * oy >= 0.6 * Math.min(area(a), area(b))
    }
    const floating = (hit, el) => {
      if (sameWidget(hit, el)) return null
      for (let at = hit; at && at !== document.body; at = at.parentElement) {
        if (at.contains(el)) return null
        if (getComputedStyle(at).position === 'absolute') return at
      }
      return null
    }
    const covering = (hit, el) => {
      if (!hit || hit === el || el.contains(hit) || hit.contains(el) || veil.contains(hit))
        return null
      const layer = hit.closest(LAYER) || pinned(hit) || floating(hit, el)
      if (!layer || layer.contains(el)) return null
      // A pinned part of the same pinned bar (a sticky header's own buttons) is not a cover.
      const own = pinned(el)
      if (own && (own === layer || own.contains(layer) || layer.contains(own))) return null
      return layer
    }
    // What a press at x, y would reach: the part itself, a layer of the same small widget (a
    // video's control layer, a card's stretched link), a cover, or something unrelated.
    const hits = (el, x, y) => {
      const hit =
        x >= 0 && y >= 0 && x < innerWidth && y < innerHeight && document.elementFromPoint(x, y)
      if (!hit) return { hit: null, shown: false }
      if (hit === el || el.contains(hit) || hit.contains(el)) return { hit: null, shown: true }
      const cover = covering(hit, el)
      if (cover) return { hit: cover, shown: false }
      return { hit: null, shown: sameWidget(hit, el) }
    }
    const spot = (el) => {
      const r = el.getBoundingClientRect()
      // Gone from the screen (a hover menu that closed, a collapsed panel): nothing to press.
      if (r.width < 1 || r.height < 1)
        return { x: Math.round(r.left), y: Math.round(r.top), shown: false, cover: null }
      const v = viewOf(el)
      // The visible part of it, so a half-hidden thing is clicked where it can be seen.
      const box = {
        left: Math.max(r.left, v.left),
        right: Math.min(r.right, v.right),
        top: Math.max(r.top, v.top),
        bottom: Math.min(r.bottom, v.bottom)
      }
      const words = r.width > 240 ? firstWords(el) : null
      const candidates = []
      if (words)
        candidates.push([words.left + Math.min(words.width / 2, 60), words.top + words.height / 2])
      candidates.push([(box.left + box.right) / 2, (box.top + box.bottom) / 2])
      candidates.push(
        [box.left + 8, (box.top + box.bottom) / 2],
        [box.right - 8, (box.top + box.bottom) / 2]
      )
      let cover = null
      for (const [cx, cy] of candidates) {
        const x = Math.round(cx)
        const y = Math.round(cy)
        const at = hits(el, x, y)
        if (at.shown) {
          const center = [
            Math.round((box.left + box.right) / 2),
            Math.round((box.top + box.bottom) / 2)
          ]
          return { x, y, shown: true, alt: center[0] !== x || center[1] !== y ? center : null }
        }
        if (at.hit && !cover) cover = at.hit
      }
      const [x, y] = candidates[0].map(Math.round)
      return { x, y, shown: false, cover: cover ? coverName(cover) : null }
    }

    const videoState = (el) => {
      const time = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`
      const total = Number.isFinite(el.duration) ? ` of ${time(el.duration)}` : ''
      return `video, ${el.paused ? 'paused' : 'playing'} at ${time(el.currentTime || 0)}${total}${el.muted ? ', muted' : ''}`
    }

    W.__pintellaDemo = {
      size() {
        // Where the view sits in the page: a screenshot clip is in page coordinates, so a clip at
        // 0,0 on a scrolled page pictures the page's top pushed down under an empty band.
        const vv = window.visualViewport
        return {
          w: innerWidth,
          h: innerHeight,
          x: vv ? vv.pageLeft : scrollX,
          y: vv ? vv.pageTop : scrollY,
          dpr: devicePixelRatio || 1
        }
      },
      // What is under a spot (fractions of the view): the part that owns a click there, by name.
      at(fx, fy) {
        const x = Math.round(fx * innerWidth)
        const y = Math.round(fy * innerHeight)
        const hit = document.elementFromPoint(x, y)
        if (!hit) return { ok: false, text: 'Nothing is there.' }
        if (hit.tagName === 'IFRAME')
          return { ok: true, x, y, name: 'the embedded frame', role: 'frame' }
        const owner =
          hit.closest(KNOWN) ||
          (() => {
            for (let at = hit; at && at !== document.body; at = at.parentElement) {
              if (marked.has(at) || handler(at)) return at
            }
            return hit
          })()
        const r = owner.getBoundingClientRect()
        const whole = r.width * r.height > innerWidth * innerHeight * 0.5
        const label = whole ? 'that spot' : nameOf(owner)
        return {
          ok: true,
          x,
          y,
          // A hidden label (aria-label, title) is never handed back: nobody in the call can read it.
          name:
            !whole && unwritten(owner) && !/ icon$/i.test(label)
              ? 'that part (it has no words on screen)'
              : label,
          label,
          role: roleOf(owner)
        }
      },
      mark() {
        const field = document.activeElement
        return {
          url: location.href,
          mutations,
          open: document.querySelectorAll(
            '[role=dialog],[aria-modal=true],dialog[open],[aria-expanded=true]'
          ).length,
          focus: field ? idOf(field) : '',
          // Things a person can act on that are showing (menus opened by CSS alone change only this).
          shown: (() => {
            let n = 0
            const list = document.querySelectorAll(
              'a[href],button,[role=menuitem],[role=option],input,select'
            )
            for (let i = 0; i < list.length && i < 4000; i++)
              if (list[i].getClientRects().length) n++
            return n
          })(),
          scroll: Math.round(page().scrollTop)
        }
      },
      async scroll(d, axis, id) {
        const el = scroller(d, axis, id)
        if (!el) {
          const where = { y: d > 0 ? 'bottom' : 'top', x: d > 0 ? 'right edge' : 'left edge' }[axis]
          return { ok: false, text: `Already at the ${where}.` }
        }
        // Never more than most of what the box shows, so people keep their place.
        const size =
          axis === 'y'
            ? el === page()
              ? innerHeight
              : el.clientHeight
            : el === page()
              ? innerWidth
              : el.clientWidth
        const step = Math.sign(d) * Math.min(Math.abs(d), size * 0.8)
        el.scrollBy(
          axis === 'y' ? { top: step, behavior: 'smooth' } : { left: step, behavior: 'smooth' }
        )
        await wait(120)
        let last = -1
        for (let i = 0; i < 20; i++) {
          await frame()
          const now = axis === 'y' ? el.scrollTop : el.scrollLeft
          if (Math.abs(now - last) < 0.5) break
          last = now
        }
        return { ok: true, edge: !room(el, d, axis) }
      },
      snapshot,
      changed,
      async reveal(id) {
        const el = find(id)
        if (!el) return { ok: false, text: `${id} is not on the page any more.` }
        const done = await bringIntoView(el)
        const at = spot(el)
        if (!at.shown && at.cover) {
          return {
            ok: true,
            covered: at.cover.name,
            buttons: at.cover.buttons,
            cut: done.cut
          }
        }
        return { ok: true, cut: done.cut }
      },
      target(id) {
        const el = find(id)
        if (!el) return { ok: false, text: `${id} is not on the page any more.` }
        const at = spot(el)
        const role = roleOf(el)
        const disabled =
          el.disabled === true || !!el.closest('[aria-disabled=true],fieldset[disabled],[inert]')
        return {
          ok: true,
          x: at.x,
          y: at.y,
          alt: at.alt || null,
          inView: at.shown,
          cover: at.cover || null,
          disabled,
          // A hidden label (aria-label or title, a tooltip outside the page) is never handed back
          // as the name: nobody in the call can read it, so the colleague must not quote it.
          name:
            unwritten(el) && !/ icon$/i.test(nameOf(el))
              ? 'that part (it has no words on screen)'
              : nameOf(el),
          label: nameOf(el),
          role,
          focusable: el.tabIndex >= 0,
          typable:
            role === 'field' || role === 'textbox' || role === 'combobox' || el.isContentEditable,
          secret:
            role === 'password field' ||
            el.matches('[autocomplete^="cc-"],[data-private],[data-sensitive]')
        }
      },
      // A list box (select): picks the option whose words match best, the way a person would.
      choose(id, wanted) {
        const el = find(id)
        if (!el) return { ok: false, text: `${id} is not on the page any more.` }
        if (el.tagName !== 'SELECT')
          return { ok: false, text: 'Not a list box; click it to open it instead.' }
        const want = String(wanted).trim().toLowerCase()
        const options = [...el.options]
        const option =
          options.find((o) => o.text.trim().toLowerCase() === want) ||
          options.find((o) => o.text.trim().toLowerCase().startsWith(want)) ||
          options.find((o) => o.text.trim().toLowerCase().includes(want))
        if (!option) {
          return {
            ok: false,
            text: `No option like "${wanted}". Options: ${options
              .map((o) => o.text.trim())
              .slice(0, 15)
              .join(', ')}`
          }
        }
        el.focus()
        el.value = option.value
        el.dispatchEvent(new Event('input', { bubbles: true }))
        el.dispatchEvent(new Event('change', { bubbles: true }))
        return { ok: true, text: `Chose "${option.text.trim()}" in "${nameOf(el)}".` }
      },
      // A video or audio player, through the media element itself, the way its own buttons do it:
      // the one named (or inside what is named), else the one most in view, in frames we can reach.
      // A player in a frame from another site is only reachable by clicking it: say where it is.
      async media(id, control, seconds) {
        const found = []
        const collect = (doc, dx, dy, depth) => {
          for (const m of doc.querySelectorAll('video,audio')) found.push({ m, dx, dy })
          if (depth > 2) return
          for (const f of doc.querySelectorAll('iframe')) {
            const r = f.getBoundingClientRect()
            try {
              if (f.contentDocument) collect(f.contentDocument, dx + r.left, dy + r.top, depth + 1)
            } catch {}
          }
        }
        collect(document, 0, 0, 0)
        // Area on screen; a hidden or faded-out player counts as not in view.
        // A player cut away by a scrolling parent counts only for the part its parents show.
        const inView = ({ m, dx, dy }) => {
          if (
            m.checkVisibility &&
            !m.checkVisibility({ opacityProperty: true, visibilityProperty: true })
          )
            return 0
          if (m.ownerDocument === document && !seen(m)) return 0
          const r = m.getBoundingClientRect()
          const v =
            m.ownerDocument === document
              ? viewOf(m)
              : { left: -dx, top: -dy, right: innerWidth - dx, bottom: innerHeight - dy }
          const w = Math.max(0, Math.min(r.right, v.right) - Math.max(r.left, v.left))
          const h = Math.max(0, Math.min(r.bottom, v.bottom) - Math.max(r.top, v.top))
          return w * h
        }
        const named = id ? find(id) : null
        let pick = null
        if (named) {
          pick =
            found.find(({ m }) => m === named || named.contains(m) || m.contains(named)) ||
            // A control of the player (its play button, its timeline): the player within a few
            // levels up holds both.
            found.find(({ m }) => {
              let up = m.parentElement
              for (let i = 0; up && i < 4; i++, up = up.parentElement)
                if (up.contains(named)) return true
              return false
            })
        }
        if (!pick) {
          // The biggest player on screen; between equals, the one already playing.
          const eligible = found.filter((f) => inView(f) > 0)
          pick = eligible.sort(
            (a, b) => inView(b) - inView(a) || Number(!b.m.paused) - Number(!a.m.paused)
          )[0]
        }
        // A lone audio player (no picture to see) is still the one to play.
        if (!pick) {
          const audio = found.filter(({ m }) => m.tagName === 'AUDIO')
          if (audio.length === 1) pick = audio[0]
        }
        if (!pick) {
          // A player from another site (an embedded frame): the frame most in view, to click.
          // Only frames that look like players, never an ad or a sign-in box.
          // Known player hosts and paths, read from the parsed address (never a word in a query).
          const PLAYERS = [
            [/(^|\.)youtube(-nocookie)?\.com$/, /^\/embed\//],
            [/^player\.vimeo\.com$/, /^\/video\//],
            [/(^|\.)wistia\.(com|net)$/, /^\/embed\//],
            [/(^|\.)loom\.com$/, /^\/embed\//],
            [/^players\.brightcove\.net$/, /\//],
            [/(^|\.)vidyard\.com$/, /^\/embed\//],
            [/(^|\.)dailymotion\.com$/, /^\/embed\//],
            [/^player\.twitch\.tv$/, /\//],
            [/^w\.soundcloud\.com$/, /^\/player/],
            [/^open\.spotify\.com$/, /^\/embed\//]
          ]
          const PLAYER = {
            test(src) {
              try {
                const u = new URL(src, location.href)
                return PLAYERS.some(
                  ([host, path]) => host.test(u.hostname) && path.test(u.pathname)
                )
              } catch {
                return false
              }
            }
          }
          const frames = [...document.querySelectorAll('iframe')]
            .map((f) => ({ f, r: visible(f) }))
            .filter((x) => x.r && x.r.width > 160 && x.r.height > 90)
            .filter(({ f }) => PLAYER.test(f.src || ''))
            .sort((a, b) => b.r.width * b.r.height - a.r.width * a.r.height)
          if (frames.length) {
            const r = frames[0].r
            return {
              ok: false,
              frame: { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }
            }
          }
          return { ok: false, text: 'There is no video or audio on this page.' }
        }
        const m = pick.m
        try {
          if (control === 'play') await m.play()
          else if (control === 'pause') m.pause()
          else if (control === 'seek') {
            const to = Math.max(
              0,
              Math.min(Number(seconds) || 0, Number.isFinite(m.duration) ? m.duration - 0.5 : 1e9)
            )
            m.currentTime = to
            await new Promise((done) => {
              const end = () => done()
              m.addEventListener('seeked', end, { once: true })
              setTimeout(end, 2500)
            })
          } else if (control === 'mute') m.muted = true
          else if (control === 'unmute') m.muted = false
        } catch (error) {
          return {
            ok: false,
            text: `The player refused: ${String((error && error.message) || error).slice(0, 80)}.`
          }
        }
        await new Promise((done) => setTimeout(done, 250))
        return {
          ok: true,
          text: `The ${videoState(m).replace(/^video/, m.tagName === 'AUDIO' ? 'audio' : 'video')}.`
        }
      },
      value(id) {
        const el = find(id)
        if (!el) return null
        return el.isContentEditable ? el.innerText : 'value' in el ? String(el.value) : null
      }
    }
    drawVeil()
  }
  const agent = W.__pintellaDemo
  switch (command.kind) {
    case 'snapshot':
      return agent.snapshot()
    case 'reveal':
      return agent.reveal(command.id)
    case 'target':
      return agent.target(command.id)
    case 'mark':
      return agent.mark()
    case 'size':
      return agent.size()
    case 'at':
      return agent.at(command.fx, command.fy)
    case 'scroll':
      return agent.scroll(command.d, command.axis === 'x' ? 'x' : 'y', command.id)
    case 'choose':
      return agent.choose(command.id, command.text)
    case 'value':
      return agent.value(command.id)
    case 'media':
      return agent.media(command.id, command.control, command.seconds)
    default:
      return null
  }
}
