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
    new MutationObserver(() => {
      if (++mutations % 4 === 1) changed('mutation')
    }).observe(document.documentElement, { subtree: true, childList: true, characterData: true })

    const PARTS =
      'a[href],button,input:not([type=hidden]),select,textarea,summary,[contenteditable=""],[contenteditable=true],[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=switch],[role=option],[role=combobox],[role=textbox],h1,h2,h3,[data-pintella-point]'

    const roleOf = (el) => {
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
      for (const el of document.querySelectorAll(PARTS)) {
        if (elements.length >= 160) break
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
    const spot = (el) => {
      const r = el.getBoundingClientRect()
      const x = Math.round(r.left + Math.min(r.width / 2, 120))
      const y = Math.round(r.top + r.height / 2)
      const hit =
        x >= 0 && y >= 0 && x < innerWidth && y < innerHeight && document.elementFromPoint(x, y)
      return { x, y, shown: !!hit && (hit === el || el.contains(hit) || hit.contains(el)) }
    }

    W.__pintellaDemo = {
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
    case 'scroll':
      return agent.scroll(command.dy, command.id)
    default:
      return null
  }
}
