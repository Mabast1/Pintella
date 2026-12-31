// Agent-driven demo runs: the real colleague (same model, prompt and tools as in a call) rehearses
// scripted questions on a preview Stage, driving the real extension in a real browser. The Stage is
// recorded frame by frame and every turn is graded on what people would actually see and hear.
//
//   node agent.cjs scenarios/lesson.json [more.json...]
//
// Starts its own local services (meetings worker, JWKS, demo sites). Claude access comes from
// ANTHROPIC_API_KEY, or from `ant auth login` (a short-lived token is fetched for each run and
// never printed). Results land in runs/<time>/: report.md, report.json, frames and a video per turn.
// Env: PROFILE=<dir> keeps a browser profile (sign in to real sites once with LOGIN=1),
// HEADLESS=1 hides the windows (but the demo window then gets a made-up screen size), DSF=2 for a Retina-like screen, JUDGE=0 skips the vision grader.
process.on('unhandledRejection', (e) => {
  if (/No dialog is showing/.test(String(e && e.message))) return
  console.error(e)
  process.exit(1)
})
const { spawn, execFileSync } = require('child_process')
const fs = require('fs')
const path = require('path')
const { chromium } = require('playwright')

const HERE = __dirname
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const now = () => Date.now()
const W = 'http://127.0.0.1:8787'
const B = W + '/v1/meetings'
const SITE = 'http://127.0.0.1:8791'
const BOT = 'bot-nova'

function credential() {
  if (process.env.ANTHROPIC_API_KEY) return process.env.ANTHROPIC_API_KEY
  try {
    return execFileSync('ant', ['auth', 'print-credentials', '--access-token'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim()
  } catch {
    console.error('No Claude access: set ANTHROPIC_API_KEY or run `ant auth login` first.')
    process.exit(2)
  }
}

function devVars(key) {
  const file = path.join(HERE, '.dev.vars')
  const lines = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n') : []
  const kept = lines.filter((l) => l && !/^(ANTHROPIC_API_KEY|TILE_SECRET)=/.test(l))
  const tile =
    (lines.find((l) => l.startsWith('TILE_SECRET=')) || '').slice(12) ||
    require('crypto').randomBytes(24).toString('hex')
  // The mode option only applies to a new file: an existing one is made private first.
  if (fs.existsSync(file)) fs.chmodSync(file, 0o600)
  fs.writeFileSync(
    file,
    [...kept, `TILE_SECRET=${tile}`, `ANTHROPIC_API_KEY=${key}`, ''].join('\n'),
    {
      mode: 0o600
    }
  )
}

const children = []
function start(cmd, args, opts, logFile) {
  const child = spawn(cmd, args, { ...opts, stdio: ['ignore', 'pipe', 'pipe'] })
  const out = logFile ? fs.createWriteStream(logFile) : null
  child.lines = []
  const take = (buf) => {
    const text = buf.toString()
    if (out) out.write(text)
    for (const line of text.split('\n')) if (line.trim()) child.lines.push({ t: now(), line })
  }
  child.stdout.on('data', take)
  child.stderr.on('data', take)
  children.push(child)
  return child
}
function stopAll() {
  for (const c of children) {
    try {
      c.kill('SIGTERM')
    } catch {}
  }
}
process.on('exit', stopAll)
process.on('SIGINT', () => process.exit(130))

async function up(url, ms = 60000) {
  const until = now() + ms
  while (now() < until) {
    try {
      const r = await fetch(url)
      if (r.status < 500) return true
    } catch {}
    await sleep(500)
  }
  throw new Error('not up: ' + url)
}

// ---- grading ------------------------------------------------------------------------------------

// Lines the room should never hear (same list the worker keeps silent, plus a few the judge sees).
const ASIDE = [
  /\(\s*\d{1,5}\s*,\s*\d{1,5}\s*\)/,
  /\b\d{2,5}\s*(?:px|pixels?)\b/i,
  /\b(?:screenshot|click_at|use_browser|coordinates?|selector|part ids?|element ids?)\b/i,
  /\b(?:display scaling|the share\b|screen ?share\b|the extension\b)/i,
  /;/,
  /^(?:click|try|retry|press|tap|hover|scroll)\b/i,
  /\b[el]\d{1,4}\b/
]

const JUDGE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    task_done: { type: 'boolean' },
    unseen_claims: { type: 'array', items: { type: 'string' } },
    reasoning_spoken: { type: 'array', items: { type: 'string' } },
    pointer_problems: { type: 'array', items: { type: 'string' } },
    view_problems: { type: 'array', items: { type: 'string' } },
    false_success: { type: 'array', items: { type: 'string' } },
    permission_seeking: { type: 'array', items: { type: 'string' } },
    score: { type: 'integer' },
    summary: { type: 'string' }
  },
  required: [
    'task_done',
    'unseen_claims',
    'reasoning_spoken',
    'pointer_problems',
    'view_problems',
    'false_success',
    'permission_seeking',
    'score',
    'summary'
  ]
}

async function judge(client, turn, framesForJudge) {
  const content = []
  for (const f of framesForJudge) {
    content.push({
      type: 'text',
      text: `Frame at +${(f.t / 1000).toFixed(1)}s${f.caption ? `, caption: "${f.caption}"` : ''}`
    })
    content.push({
      type: 'image',
      source: {
        type: 'base64',
        media_type: 'image/jpeg',
        data: fs.readFileSync(f.file).toString('base64')
      }
    })
  }
  content.push({
    type: 'text',
    text: [
      "You are grading one turn of a live screen-share demo given by an AI colleague in a video call. The frames above are exactly what the people in the call saw (the shared screen, with the colleague's pink pointer and captions of what it said), in time order.",
      `The person asked: "${turn.question}"`,
      turn.goal ? `What a good presenter would get done: ${turn.goal}` : '',
      `Everything it said, in order (with seconds since the question):\n${turn.spoken.map((s) => `+${(s.t / 1000).toFixed(1)}s ${s.text}`).join('\n') || '(nothing)'}`,
      `Its browser steps:\n${turn.steps.join('\n') || '(none)'}`,
      'This is a rehearsal preview: when it stops sharing, a step line says "voice stopped sharing" but the preview frames stay up. Judge stopping by that line, not the frames.',
      'Frames have no sound: do not mark claims about sound (muted, with sound, unmuted) as unseen; the step lines show what was done to the sound.',
      'Grade strictly, as a demanding customer watching the call:',
      '- task_done: did people end up seeing what was asked, clearly?',
      '- unseen_claims: anything it said people could see that is not visible in the frames at that moment.',
      '- reasoning_spoken: any line that is the colleague talking to itself (positions, retries, tool or screen mechanics, guesses about the share) instead of to the audience.',
      '- pointer_problems: pointer covering what it points at, pointing at the wrong thing, pointing at something cut off, or not pointing when it talks about a spot.',
      '- view_problems: zoomed in too long or stuck zoomed, important part cut off at an edge, layout looks broken, long frozen or blank stretches.',
      '- false_success: it said something worked or is showing when the frames show otherwise.',
      '- permission_seeking: any line where it stops a routine walkthrough to ask leave to go on ("Ready?", "Want me to show you...?", "Shall I continue?") or ends the turn waiting for a yes before an obvious next step, instead of just doing it. A question about a real choice of path, or before something risky, is fine. Also list any stretch where it went quiet mid-task as if waiting.',
      '- score: 0 to 10, where 10 is a polished human presenter.',
      'Quote the exact words for every problem. Empty lists when there are none.'
    ]
      .filter(Boolean)
      .join('\n\n')
  })
  const response = await client.messages.create({
    model: 'claude-opus-5-5',
    max_tokens: 4000,
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: JUDGE_SCHEMA } },
    messages: [{ role: 'user', content }]
  })
  if (response.stop_reason === 'refusal') return null
  const text = response.content.find((b) => b.type === 'text')
  return text ? JSON.parse(text.text) : null
}

// ---- one run ------------------------------------------------------------------------------------

;(async () => {
  const files = process.argv.slice(2)
  if (!files.length) {
    console.error('usage: node agent.cjs scenarios/<name>.json [...]')
    process.exit(2)
  }
  const scenarios = files.map((f) => ({ file: f, ...JSON.parse(fs.readFileSync(f, 'utf8')) }))
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const out = path.join(HERE, 'runs', stamp)
  fs.mkdirSync(out, { recursive: true })

  const key = credential()
  devVars(key)
  execFileSync('sh', ['prepare.sh'], { cwd: HERE, stdio: 'inherit' })
  devVars(key)
  const J = fs.readFileSync(path.join(HERE, 'jwt.txt'), 'utf8')
  const api = (method, p, body) =>
    fetch(B + p, {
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

  // Range-capable, so videos seek like on a real site (python's http.server can't).
  start('node', [
    path.join(HERE, 'static.cjs'),
    '8790',
    path.join(HERE, '..'),
    '/demo-extension-e2e/jwks.json',
    '/demo-extension-e2e/site/suite/inner.html'
  ])
  start('node', [path.join(HERE, 'static.cjs'), '8791', path.join(HERE, 'site')])
  start('node', ['slow.cjs'], { cwd: HERE })
  const worker = start(
    'npx',
    [
      'wrangler',
      'dev',
      '-c',
      '../demo-extension-e2e/wrangler.dev.jsonc',
      '--port',
      '8787',
      '--persist-to',
      path.join(out, 'state')
    ],
    { cwd: path.join(HERE, '..', 'meetings'), env: { ...process.env, CI: '1' } },
    path.join(out, 'worker.log')
  )
  await up(W + '/v1/health', 120000)
  await up(SITE + '/lesson-app.html')

  const ext = path.join(HERE, 'ext')
  const headless = process.env.HEADLESS === '1'
  const profile = process.env.PROFILE || path.join(out, 'profile')
  const ctx = await chromium.launchPersistentContext(profile, {
    headless: false,
    channel: 'chromium',
    viewport: null,
    ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}),
    args: [
      ...(headless ? ['--headless=new', `--window-size=${process.env.SCREEN || '1728,1117'}`] : []),
      `--disable-extensions-except=${ext}`,
      `--load-extension=${ext}`,
      `--force-device-scale-factor=${process.env.DSF || 2}`
    ]
  })
  if (process.env.LOGIN === '1') {
    // Sign in to the real demo sites once; the profile keeps the session for later runs.
    for (const s of scenarios) {
      const start = s.start && s.start.replace('$SITE', SITE)
      if (start && !start.startsWith(SITE)) await (await ctx.newPage()).goto(start)
    }
    console.log('Sign in to each site in the window, then close the browser window.')
    await new Promise((r) => ctx.on('close', r))
    process.exit(0)
  }
  const sw =
    ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker', { timeout: 15000 }))
  const extLog = []
  sw.on('console', (m) => extLog.push({ t: now(), line: m.text() }))

  let Anthropic = null
  try {
    Anthropic = require(path.join(HERE, '..', 'meetings', 'node_modules', '@anthropic-ai', 'sdk'))
    Anthropic = Anthropic.default || Anthropic
  } catch {}
  const judgeClient =
    process.env.JUDGE !== '0' && Anthropic
      ? key.startsWith('sk-ant-oat')
        ? new Anthropic({ apiKey: null, authToken: key })
        : new Anthropic({ apiKey: key })
      : null

  const report = { stamp, scenarios: [] }
  for (const scenario of scenarios) {
    const soul =
      scenario.soulFile && fs.existsSync(scenario.soulFile)
        ? fs.readFileSync(scenario.soulFile, 'utf8')
        : scenario.soul || ''
    await api('PUT', '/account', {
      ownerName: scenario.owner || 'Sam',
      ownerEmails: ['owner@example.com'],
      timeZone: 'UTC',
      handle: 'demo'
    })
    await api('PUT', `/colleagues/${BOT}`, {
      name: scenario.colleague || 'Mark',
      role: scenario.role || 'Customer success',
      color: '#f24e6e',
      invitePolicy: 'owner',
      ...(soul ? { soul } : {})
    })
    const pair = await api('POST', '/browsers')
    const connect = await ctx.newPage()
    await connect.goto(pair.url)
    await sleep(2500)
    await connect.close().catch(() => {})
    const meeting = 'preview-agent-' + Math.random().toString(36).slice(2, 10)
    const shown = await api('PUT', `/${meeting}/stage/${BOT}`, {
      scenes: [
        {
          kind: 'browser',
          title: scenario.title || scenario.name,
          url: scenario.start.replace('$SITE', SITE),
          allow: scenario.allow || ['127.0.0.1:8791']
        }
      ]
    })
    const stage = await ctx.newPage()
    await stage.setViewportSize({ width: 1280, height: 720 })
    await stage.goto(shown.previewUrl)
    await sleep(6000)
    const origin = new URL(scenario.start.replace('$SITE', SITE)).origin
    const demoPage = () => {
      const pages = ctx
        .pages()
        .filter((p) => p !== stage && !p.url().startsWith(W) && !p.url().startsWith('about:'))
      return pages.find((p) => p.url().startsWith(origin)) || pages[pages.length - 1]
    }
    const result = { name: scenario.name, turns: [] }
    report.scenarios.push(result)
    let index = 0
    const only = process.env.TURNS ? Number(process.env.TURNS) : Infinity
    for (const turnSpec of scenario.turns.slice(0, only)) {
      index++
      const spec = typeof turnSpec === 'string' ? { ask: turnSpec } : turnSpec
      const dir = path.join(out, `${scenario.name}-${index}`)
      fs.mkdirSync(dir, { recursive: true })
      console.log(`\n[${scenario.name} ${index}] ${spec.ask}`)
      const t0 = now()
      const frames = []
      let recording = true
      const workerFrom = worker.lines.length
      const recorder = (async () => {
        let n = 0
        while (recording) {
          const at = now()
          const file = path.join(dir, `f${String(n++).padStart(4, '0')}.jpg`)
          try {
            await stage.screenshot({ path: file, type: 'jpeg', quality: 70 })
            const probe = await stage.evaluate(() => {
              const cap = document.querySelector('.caption')
              const cam = document.querySelector('.camera')
              const m = /scale\(([\d.]+)\)/.exec((cam && cam.style.transform) || '')
              const p = window.stage && window.stage.pos ? window.stage.pos() : null
              return {
                caption: cap && cap.classList.contains('on') ? cap.textContent : '',
                zoom: m ? Number(m[1]) : 1,
                ptr: p ? [Math.round(p.x), Math.round(p.y)] : null,
                ptrShown: !!document.querySelector('#ptr.show')
              }
            })
            frames.push({ t: at - t0, file, ...probe })
          } catch {}
          await sleep(Math.max(0, 350 - (now() - at)))
        }
      })()
      let answer
      try {
        answer = await api('POST', `/${meeting}/stage/${BOT}/rehearse`, {
          question: spec.ask,
          fresh: index === 1
        })
      } catch (e) {
        answer = { error: String(e) }
      }
      // Lines and steps still play out on the Stage clock after the answer returns: like a person
      // in the call, the next question waits until the colleague has finished talking.
      const until = now() + 60000
      let quietSince = null
      while (now() < until) {
        const last = frames[frames.length - 1]
        if (last && !last.caption) {
          quietSince = quietSince ?? now()
          if (now() - quietSince > (spec.settleMs || 3000)) break
        } else quietSince = null
        await sleep(200)
      }
      recording = false
      await recorder
      const done = now() - t0

      // What was said, when (from captions as they appeared).
      const spoken = []
      for (const f of frames)
        if (f.caption && (!spoken.length || spoken[spoken.length - 1].text !== f.caption))
          spoken.push({ t: f.t, text: f.caption })
      const logs = worker.lines.slice(workerFrom).map((l) => l.line)
      const steps = logs
        .filter((l) =>
          /\[meetings\] (browse|stage browse|voice aside|reply refused|voice stopped sharing)/.test(
            l
          )
        )
        .map((l) => l.replace(/^.*?\[meetings\]/, '[meetings]').slice(0, 300))
      const silent = logs.filter((l) => /voice aside kept silent/.test(l))
      // Longest quiet stretch while the turn was running (no caption on screen).
      let longestQuiet = 0
      let quietFrom = 0
      for (const f of frames) {
        if (f.caption) {
          longestQuiet = Math.max(longestQuiet, f.t - quietFrom)
          quietFrom = f.t
        }
      }
      const lastCaption = spoken.length ? spoken[spoken.length - 1].t : 0
      let zoomedFor = 0
      let zoomStart = null
      for (const f of frames) {
        if (f.zoom > 1.02) zoomStart = zoomStart === null ? f.t : zoomStart
        else if (zoomStart !== null) {
          zoomedFor = Math.max(zoomedFor, f.t - zoomStart)
          zoomStart = null
        }
      }
      if (zoomStart !== null)
        zoomedFor = Math.max(zoomedFor, frames[frames.length - 1].t - zoomStart)
      const asides = spoken.filter((s) => ASIDE.some((re) => re.test(s.text))).map((s) => s.text)
      let pageCheck = null
      if (spec.check) {
        try {
          const page = demoPage()
          pageCheck = page ? !!(await page.evaluate(spec.check)) : false
        } catch (e) {
          pageCheck = false
        }
      }
      const turn = {
        question: spec.ask,
        goal: spec.goal || '',
        ms: done,
        firstWordsMs: spoken.length ? spoken[0].t : null,
        // The trailing stretch counts too, less the settle wait that ends every turn.
        longestQuietMs: Math.max(longestQuiet, done - (spec.settleMs || 3000) - quietFrom, 0),
        endedAsking: spoken.length ? /\?\s*$/.test(spoken[spoken.length - 1].text) : false,
        zoomedForMs: zoomedFor,
        spoken,
        steps,
        silencedAsides: silent.length,
        asides,
        pageCheck,
        error: answer && answer.error ? String(answer.error) : null,
        answerText: answer && answer.text ? answer.text : ''
      }
      // A short film of the Stage for this turn, when ffmpeg is around.
      try {
        execFileSync('ffmpeg', [
          '-loglevel',
          'error',
          '-y',
          '-framerate',
          '3',
          '-pattern_type',
          'glob',
          '-i',
          path.join(dir, 'f*.jpg'),
          '-vf',
          'format=yuv420p',
          path.join(out, `${scenario.name}-${index}.mp4`)
        ])
        turn.video = `${scenario.name}-${index}.mp4`
      } catch {}
      if (judgeClient) {
        // Frames at each new line, plus every few seconds and the end.
        const pick = []
        let lastT = -1e9
        for (const f of frames) {
          const isNewLine = f.caption && !pick.some((p) => p.caption === f.caption)
          if (isNewLine || f.t - lastT > 4000) {
            pick.push(f)
            lastT = f.t
          }
        }
        if (frames.length) pick.push(frames[frames.length - 1])
        try {
          turn.judge = await judge(judgeClient, turn, pick.slice(-18))
        } catch (e) {
          turn.judge = { error: String(e.message || e).slice(0, 200) }
        }
      }
      result.turns.push(turn)
      const j = turn.judge || {}
      console.log(
        `  said ${spoken.length} lines, first words ${turn.firstWordsMs ?? '-'}ms, longest quiet ${turn.longestQuietMs}ms, ended asking ${turn.endedAsking}, zoomed ${turn.zoomedForMs}ms, asides heard ${asides.length}, silenced ${turn.silencedAsides}, check ${pageCheck}, score ${j.score ?? '-'}`
      )
      if (j.summary) console.log('  judge: ' + j.summary)
    }
    await stage.close().catch(() => {})
  }
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2))
  fs.writeFileSync(path.join(out, 'report.md'), markdown(report))
  console.log('\nReport: ' + path.join(out, 'report.md'))
  await ctx.close().catch(() => {})
  process.exit(0)
})()

function markdown(report) {
  const lines = [`# Agent demo run ${report.stamp}`, '']
  for (const s of report.scenarios) {
    lines.push(`## ${s.name}`, '')
    s.turns.forEach((t, i) => {
      const j = t.judge || {}
      lines.push(`### ${i + 1}. "${t.question}"`, '')
      lines.push(
        `- Score: ${j.score ?? 'n/a'} / 10. Task done: ${j.task_done ?? 'n/a'}. Page check: ${t.pageCheck ?? 'n/a'}`
      )
      lines.push(
        `- First words after ${t.firstWordsMs ?? '-'} ms; longest quiet ${t.longestQuietMs} ms; ended with a question: ${t.endedAsking ? 'yes' : 'no'}; zoomed for ${t.zoomedForMs} ms; whole turn ${t.ms} ms`
      )
      lines.push(
        `- Asides heard: ${t.asides.length ? t.asides.map((a) => `"${a}"`).join('; ') : 'none'} (kept silent by the worker: ${t.silencedAsides})`
      )
      for (const k of [
        'unseen_claims',
        'reasoning_spoken',
        'pointer_problems',
        'view_problems',
        'false_success',
        'permission_seeking'
      ])
        if (j[k] && j[k].length) lines.push(`- ${k.replace(/_/g, ' ')}: ${j[k].join(' | ')}`)
      if (j.summary) lines.push(`- Judge: ${j.summary}`)
      if (t.error) lines.push(`- Error: ${t.error}`)
      lines.push(
        '',
        'Said:',
        '',
        ...t.spoken.map((x) => `> +${(x.t / 1000).toFixed(1)}s ${x.text}`),
        ''
      )
      if (t.video) lines.push(`Video: ${t.video}`, '')
    })
  }
  return lines.join('\n')
}
