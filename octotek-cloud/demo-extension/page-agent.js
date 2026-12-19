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
      return r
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
              parent.closest('script,style,noscript,template')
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
      'a[href],button,input:not([type=hidden]),select,textarea,summary,[contenteditable=""],[contenteditable=true],[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=switch],[role=option],[role=combobox],[role=textbox],h1,h2,h3,[data-pintella-point]'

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
      const step = Math.max(18, Math.round(Math.sqrt((innerWidth * innerHeight) / 2200)))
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
      if (el.isContentEditable) return 'field'
      return 'item'
    }

    const nameOf = (el) => {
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

    const snapshot = () => {
      const s = Math.min(1280 / innerWidth, 720 / innerHeight)
      const fit = { s, x: (1280 - innerWidth * s) / 2, y: (720 - innerHeight * s) / 2 }
      const elements = []
      for (const el of [...document.querySelectorAll(PARTS), ...clickables()]) {
        if (elements.length >= 240) break
        const r = visible(el)
        if (!r) continue
        elements.push({
          id: idOf(el),
          role: roleOf(el),
          name: nameOf(el),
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
      return {
        url: location.href,
        title: hide(document.title || '').slice(0, 160),
        elements,
        text: hide(words.join(' ')).slice(0, 4000)
      }
    }

    const fullyInView = (r) =>
      r.top >= 8 && r.bottom <= innerHeight - 8 && r.left >= 0 && r.right <= innerWidth

    // Only boxes a person could scroll move: never one with overflow hidden or clip, which scripts
    // can still scroll but which leaves app layouts broken (headers pushed off, blank space).
    const page = () => document.scrollingElement || document.documentElement
    const pageScrolls = () => {
      const blocked = (el) => /hidden|clip/.test(getComputedStyle(el).overflowY)
      return (
        !blocked(document.documentElement) &&
        !(document.body && blocked(document.body)) &&
        page().scrollHeight > innerHeight + 1
      )
    }
    const scrollable = (el) => {
      if (el === page()) return pageScrolls()
      if (el.scrollHeight <= el.clientHeight + 1) return false
      return /auto|scroll|overlay/.test(getComputedStyle(el).overflowY)
    }
    const room = (el, dy) =>
      dy > 0 ? el.scrollHeight - el.clientHeight - el.scrollTop > 1 : el.scrollTop > 1
    // The boxes that scroll an element into view, nearest first, ending with the page.
    const scrollParents = (el) => {
      const out = []
      for (let at = el.parentElement; at; at = at.parentElement) {
        if (at === document.body || at === document.documentElement) break
        if (scrollable(at)) out.push(at)
      }
      if (pageScrolls()) out.push(page())
      return out
    }

    // What a scroll moves: the panel holding a named part (like the sidebar), else the page, else
    // the biggest panel in view that scrolls that way (apps often scroll an inner panel).
    const scroller = (dy, id) => {
      if (id) {
        const el = find(id)
        if (el) return scrollParents(el).find((box) => room(box, dy)) || null
      }
      if (pageScrolls() && room(page(), dy)) return page()
      let best = null
      let area = 0
      for (const el of document.querySelectorAll('body *')) {
        if (!scrollable(el) || !room(el, dy)) continue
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
    const spot = (el) => {
      const r = el.getBoundingClientRect()
      const words = r.width > 240 ? firstWords(el) : null
      const x = Math.round(
        words ? words.left + Math.min(words.width / 2, 60) : r.left + r.width / 2
      )
      const y = Math.round(words ? words.top + words.height / 2 : r.top + r.height / 2)
      const hit =
        x >= 0 && y >= 0 && x < innerWidth && y < innerHeight && document.elementFromPoint(x, y)
      return { x, y, shown: !!hit && (hit === el || el.contains(hit) || hit.contains(el)) }
    }

    W.__pintellaDemo = {
      size() {
        return { w: innerWidth, h: innerHeight }
      },
      // What is under a spot (fractions of the view): the part that owns a click there, by name.
      at(fx, fy) {
        const x = Math.round(fx * innerWidth)
        const y = Math.round(fy * innerHeight)
        const hit = document.elementFromPoint(x, y)
        if (!hit) return { ok: false, text: 'Nothing is there.' }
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
        return { ok: true, x, y, name: whole ? 'that spot' : nameOf(owner), role: roleOf(owner) }
      },
      mark() {
        return {
          url: location.href,
          mutations,
          open: document.querySelectorAll('[role=dialog],[aria-modal=true],dialog[open]').length
        }
      },
      async scroll(dy, id) {
        const el = scroller(dy, id)
        if (!el)
          return { ok: false, text: dy > 0 ? 'Already at the bottom.' : 'Already at the top.' }
        el.scrollBy({ top: dy, behavior: 'smooth' })
        await new Promise((resolve) => setTimeout(resolve, 450))
        return { ok: true }
      },
      snapshot,
      changed,
      async reveal(id) {
        const el = find(id)
        if (!el) return { ok: false, text: `${id} is not on the page any more.` }
        if (spot(el).shown && fullyInView(el.getBoundingClientRect())) return { ok: true }
        // Center it in each box that scrolls it, nearest first, and never touch boxes that don't.
        for (const box of scrollParents(el)) {
          const r = el.getBoundingClientRect()
          const view =
            box === page()
              ? { top: 0, height: innerHeight }
              : (({ top, height }) => ({ top, height }))(box.getBoundingClientRect())
          const delta = r.top + r.height / 2 - (view.top + view.height / 2)
          if (Math.abs(delta) > 4) box.scrollTo({ top: box.scrollTop + delta, behavior: 'smooth' })
          await new Promise((resolve) => setTimeout(resolve, 420))
        }
        return { ok: true }
      },
      target(id) {
        const el = find(id)
        if (!el) return { ok: false, text: `${id} is not on the page any more.` }
        const at = spot(el)
        const role = roleOf(el)
        return {
          ok: true,
          x: at.x,
          y: at.y,
          inView: at.shown,
          name: nameOf(el),
          role,
          typable:
            role === 'field' || role === 'textbox' || role === 'combobox' || el.isContentEditable,
          secret:
            role === 'password field' ||
            el.matches('[autocomplete^="cc-"],[data-private],[data-sensitive]')
        }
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
      return agent.scroll(command.dy, command.id)
    default:
      return null
  }
}
