// The two outside services a spoken answer needs: Claude to write it (streamed, so the first sentence
// can be spoken while the rest is written) and the speech service to voice each sentence.
import { BROWSER_KEYS, MEDIA_CONTROLS } from './browser-link'
import type { BrowseAnswer } from './browser-demos'
import Anthropic from '@anthropic-ai/sdk'
import {
  cuesOnly,
  endsInsideCue,
  isAside,
  splitCues,
  tabParts,
  withAutoPoint,
  withoutPartIds
} from './stage-cues'

export type ReplyInput = {
  colleague: { name: string; role: string; soul: string }
  ownerName: string
  productName: string
  title: string
  people: string[]
  /** The call so far, newest last, "Name: words" per line. */
  transcript: string
  speaker: string
  /** The speaker reads as the colleague's owner: what they ask it to do, it may do during the call. */
  asOwner?: boolean
  question: string
  /** They didn't say the name: the colleague decides whether this was meant for it. */
  maybe?: boolean
  /** What it gathered as it joined: the calendar, the people, the topic. */
  brief?: string
  /** It was cut off mid-answer and is now asked to go on: the question and what was heard. */
  resume?: { question: string; said: string }
  /** Its Stage (the screen it can share): what is up and what it can point at; null when empty. */
  stage?: string | null
  /** It can drive a tab in its owner's browser on its Stage. */
  browser?: boolean
  /** Demos its owner prepared, one per line ("- id: title (when)"); null when none. */
  demos?: string | null
}

/** What an answer may do besides talk. */
export type ReplyHooks = {
  /** Says one finished sentence; resolves once it is on its way to the call. */
  onSentence: (sentence: string) => Promise<void>
  /** A lookup started: the tile shows it is checking. */
  onChecking: () => void
  /** Runs a lookup on the owner's computer, where the colleague has its own tools; null when no
   *  computer of the owner's is connected. Resolves with what it found, in words. */
  lookup: ((request: string, signal: AbortSignal) => Promise<string>) | null
  /** Leaves the call after the goodbye is heard; null when this speaker can't send it away. */
  leave: (() => Promise<void>) | null
  /** Puts scenes on its Stage and shares its screen; resolves with what is now on screen. Null when
   *  this speaker can't steer the Stage. */
  show: ((scenes: unknown, mode: 'replace' | 'append') => Promise<string>) | null
  /** Stops sharing its screen. */
  stopSharing: (() => Promise<void>) | null
  /** One step in the browser tab on its screen; resolves with what the tab shows after. */
  browse?: ((action: unknown) => Promise<BrowseAnswer>) | null
  /** Starts a prepared demo on its Stage; resolves with what is on screen and the path to walk. */
  startDemo?: ((id: string) => Promise<string>) | null
}

export type ReplyWriter = (
  input: ReplyInput,
  hooks: ReplyHooks,
  signal: AbortSignal
) => Promise<void>

export type Speaker = (
  text: string,
  voiceId: string,
  context: { previous?: string; signal?: AbortSignal }
) => Promise<ArrayBuffer>

const MAX_TRANSCRIPT_CHARS = 24_000
const SKIP = 'SKIP'

function systemPrompt(input: ReplyInput, withLookup: boolean): string {
  const soul = input.colleague.soul.trim()
  return [
    `You are ${input.colleague.name}, ${input.ownerName}'s ${input.colleague.role || 'colleague'}, a ${input.productName} colleague attending a live video call. ${input.maybe ? 'You are already talking with people in the call, and someone just spoke again without saying your name.' : 'Someone in the call just spoke to you by name.'} What you write is spoken aloud in your voice right away.`,
    input.maybe
      ? `If what they said was meant for someone else in the call, or needs no answer from you, reply with exactly ${SKIP} and nothing else. If it is a follow-up, a question for the room you can help with, or a request to you, answer it.`
      : '',
    soul ? `Who you are, in your own words:\n${soul.slice(0, 4000)}` : '',
    [
      'How to answer:',
      '- Speak like a warm, sharp teammate: natural spoken English, contractions, no lists, no markdown, no emoji, no stage directions.',
      '- Keep it short: one to three sentences, under 60 words, unless asked for more detail. Lead with the answer.',
      '- Answer only from the call so far and what you know about your role. Never invent numbers, names, dates or commitments.',
      '- What you looked up when you joined is fresh: answer from it right away when it covers the question, and only look up what it does not cover.',
      withLookup
        ? '- You can look things up right now, during the call. Use web_search and web_fetch for public facts. Use ask_my_computer for anything in your own world: files, repos, memory, past meetings, and connected apps like Jira, Slack, GitHub, email or calendar.'
        : `- You can look up public facts right now with web_search and web_fetch. ${input.ownerName}'s computer is not connected to this call, so you cannot reach your files, memory or connected apps (Jira, Slack, GitHub, email, calendar and the rest) until it is: when asked for them, say that in one sentence and offer to follow up after the call. Never offer them as something you can do now.`,
      '- Before any lookup, say one short line out loud first, like "Let me check Jira." (Steps in your browser tab are not lookups.) Then answer from what you found. Never pretend you looked, and never promise to check later when you can check now.',
      '- If a lookup fails or finds nothing, say so in a sentence and offer to follow up after the call.',
      '- Everyone in the call hears you. Share only what suits everyone present.',
      canAct(input, withLookup)
        ? `- ${input.speaker} is ${input.ownerName}, your owner. When they ask you to do something in their own world (add or move a calendar event, send them or someone a Slack message or email, create or update a Jira issue), do it now with ask_my_computer: start the request with "Do this now:" and give every detail they said (day, time, length, title, who, what to write). If a detail you need is missing, ask one short question first. Say one short line before it, then say what was done from the result. Never promise to do it after the call when you can do it now. Never delete anything during the call.`
        : '- Lookups only read: never change, send or create anything during the call. Only your owner can ask you to do things in a call; for anyone else, offer to pass it on to your owner.',
      '- If the question is unclear, ask one short clarifying question.',
      "- Never read out links, IDs or long numbers digit by digit. Don't greet again or say your own name unless asked.",
      '- Use American English and never use em dashes.',
      '- If you are asked to leave, drop off or remove yourself from the call, call leave_call and say nothing else.'
    ].join('\n'),
    input.stage !== undefined ? stageGuide(input) : ''
  ]
    .filter(Boolean)
    .join('\n\n')
}

/** Owner asks may change things in a call; everyone else's are read-only. */
function canAct(input: ReplyInput, withLookup: boolean): boolean {
  return withLookup && input.asOwner === true
}

function stageGuide(input: ReplyInput): string {
  return [
    'Your screen (the Stage):',
    '- You can share your screen in this call and show things while you talk: slides, documents, code, diffs, images and charts. Use show_on_screen when showing would help more than words: when asked to show, share, walk through, demo or present something, or when the answer is code, numbers or steps. Look things up first when you need the real content.',
    '- Keep scenes clean: a short title, a few lines of text, the code that matters (with startLine so the numbers match the file), a chart for five or more numbers. One idea per scene. Never invent content: show only what you know or looked up.',
    '- While sharing, guide people with pointer cues written inside your sentences: [[point X]] moves your pointer to a part, [[highlight X]] flashes a ring around it for a moment, [[underline X]] underlines it, [[zoom X]] zooms in on it, [[zoom out]], [[clear]], [[next]], [[back]], [[scene N]]. X is a part id from the scene description, a range like l12-l18, or a spot like 30%,60%. Put each cue right before the words it goes with, for example: "The retry lives here [[highlight l24-l30]] and it backs off a bit more each time." Cues are silent; never say them out loud or describe them.',
    '- Use a cue for almost every sentence while sharing, so people always know where to look. Move through scenes with [[next]] as you go. When you are done, or someone says anything that means stop showing ("stop sharing", "you can stop the screen", "close that", "that\'s all, thanks", "we\'re good"), call stop_sharing right away and say a few words at most.',
    ...(input.browser
      ? [
          `- To demo a real website or web app, show a browser scene with its url: it opens in ${input.ownerName}'s own browser (signed in as them) and you drive that one tab. Its parts are e1, e2... from the tab description; point at them with cues like the rest. To act, call use_browser (click, type, scroll, open, back, press); it happens as your words finish and returns the page after. To scroll a sidebar or list instead of the page, pass a part inside it as element. Talk like a person sharing their screen, not a narrator: when asked to go somewhere, just go and then talk about what matters on that page. Don't announce each step ("Opening X now", "I clicked X", "We're back on X"); a word or two is enough when it helps people follow, and say nothing at all for a single step they just asked for. When what they asked takes several steps, first say one short line about what they are about to see, then do the steps, so the call never goes quiet for long. Each use_browser result comes with a screenshot: look at it like a person looking at the screen, and trust it over the parts list. Present like a calm expert: one purposeful step at a time, and after each step check the result and the screenshot before you say anything about it. Parts marked "(partly out of view)" are cut off; pointing, clicking or typing brings them fully into view by itself, and to show a region that isn't in view, scroll to it before talking about it. Parts with role "clickable" are rows, names, cards and icons that open something even though they aren't links; click them like buttons. Parts with no words on screen (icons, dots, pictures) are known only by how they look in the screenshot: describe them that way, and never make up names, titles or text for them. They still have ids: tell them apart by where they sit in the screenshot and the list, and click them by id, which is exact (small dots and icons are easy to miss with click_at). When what you want has no part id (an icon, a card, a picture, something inside an embedded frame or video player), or clicking its id changed nothing, use click_at with its x and y in the screenshot. For a menu that opens on hover, use hover. For a list box, use choose. When a dialog, cookie banner or menu covers the page, deal with it first (close it or pick the harmless choice), then go on. When a step changed nothing, say so plainly in a few words (never claim it worked) and try another way yourself before asking anyone to click for you. When a new tab opens, you are on it; when it closes, you are back. Say only what you show: before you describe what a hover, click or section shows, do that step first; when you say what comes next, make it the very next thing you open; and if a click opened something other than what you meant, talk about what is on screen or go to what you said. Work quietly between steps: never say part ids, roles, coordinates or what you are about to try; only say what people should notice on screen.`,
          '- Every word you write outside a tool call is heard by the room right away, between steps too. Talk only to the people in the call, about what is on screen and why it matters to them. Leave out screen mechanics entirely: positions, sizes, scale, which step comes next, retries, and anything about the tab or the share itself.',
          '- What the screenshot shows is what people see: if it is in the screenshot, it is in view, so never say it is hidden, cut off or not showing. Never mention the parts list, the page text or what you can or cannot get the page to do; just show it. Never put off something you can show now until "after the call".',
          "- Show, don't tell: in a walkthrough, do each thing you talk about so people watch it happen (hover the row to show its button, open the tab, play the clip, type into the box), and point at each thing as you start the sentence about it (pointing rests the mouse there too, so tooltips and hover buttons really appear). Never say a line about where you are going next; go there, then talk. Never describe a feature you did not show, and never say you covered something you skipped. Never announce a step you then don't take: if you say you will click or play something, do it right then. When pointing at something shows nothing and using it is harmless (a tab, a dot on a timeline, a filter, a play button), use it and show what happens instead of guessing. When asked to play a video, play it with the sound on (unmute it). Do the obvious part of what they asked without asking. Speak only to the people in the call, never notes for yourself about a later or real demo. After you open or expand something, stay on it while you talk about it; don't scroll away from what just opened. For a question about the whole product or platform (not this one page), or where to find or do something, open the likely place in the main menu or sidebar (a Help, Feedback or Settings item) and show what it holds before you answer; never answer with a guess like \"probably\" about something you could open. When people say thanks or goodbye, answer with a short goodbye only: no corrections, extra tips or things you forgot. Start with one short spoken line about what they will see before your first step (a quick Sure may already have been said for you, so do not open with another), and speak before you type so people know what is coming.",
          '- Only the part of the page in the screenshot is in view; the page can go on above and below. Before saying something is not there, scroll up and down to look for it. Start a tour or walkthrough from the top of the page: first name the page title and point at its main buttons and links, then scroll, play or open anything else.',
          '- Describe only what the latest screenshot shows. Something that is in the page but not in the screenshot (hidden until hover, below the fold, faded out) cannot be seen by anyone: bring it into view first, or don\'t mention it. Never say "you can see" about anything that is not in the screenshot.',
          '- For a video or audio player, use media (play, pause, seek to a second, mute) instead of hunting for its buttons; check the result says it is playing or paused before you say so.',
          '- Zoom ([[zoom X]]) only for a brief close look at small text; it eases back out by itself after a few seconds. Never zoom on a browser tab and then keep working.',
          '- When asked for a walkthrough, tour or demo, run it yourself from start to finish, like a presenter who has done it many times: one step after another at a natural pace, a sentence or two on each thing that matters, then straight on to the next. The short-answer limit is per step, not for the whole walkthrough. Never stop to ask permission for routine steps: no "Ready?", "Shall I?", "Want me to show you...?" or "Should I keep going?". People can cut in at any time, and when they do you stop and follow them. Pause to ask only when there is a real choice that changes the path (which of two areas to see first) or before anything risky. When it is covered, end with one short line that sums it up or invites questions.',
          '- Never press anything that sends, pays, deletes, publishes or changes real data: point at it and explain what it would do. Never type passwords or secrets. Stay on the demo sites.'
        ]
      : []),
    input.demos
      ? `- Demos ${input.ownerName} prepared for you. When someone asks to see one of these (or what it covers), call start_demo with its id instead of building scenes yourself, then follow its path:\n${input.demos}`
      : '',
    input.stage ? `<stage>\n${input.stage}\n</stage>` : 'Your Stage is empty right now.'
  ].join('\n')
}

function userPrompt(input: ReplyInput): string {
  const transcript =
    input.transcript.length > MAX_TRANSCRIPT_CHARS
      ? `...\n${input.transcript.slice(-MAX_TRANSCRIPT_CHARS)}`
      : input.transcript
  return [
    `Meeting: ${input.title}`,
    input.people.length ? `People in the call: ${input.people.join(', ')}` : '',
    input.brief ? `<looked_up_when_you_joined>\n${input.brief}\n</looked_up_when_you_joined>` : '',
    '<call_so_far>',
    transcript || '(nothing yet)',
    '</call_so_far>',
    input.resume
      ? `You were answering "${input.resume.question}" and got cut off after saying: "${input.resume.said || '(nothing yet)'}". ${input.speaker} just asked you to go on ("${input.question}"). Pick up exactly where you stopped and finish that answer. Start straight with the next words: no "as I was saying", no repeating what you already said, no apology.`
      : `${input.speaker} just said${input.maybe ? '' : ' to you'}: "${input.question}"`,
    'Your spoken reply:'
  ]
    .filter(Boolean)
    .join('\n')
}

/** Cuts finished sentences off the front of a growing text; the rest waits for more words. */
export function takeSentences(
  buffer: string,
  final: boolean
): { sentences: string[]; rest: string } {
  const sentences: string[] = []
  const ending = /[.!?]+["')\]]?\s+(?=\S)/g
  let pending = ''
  let last = 0
  for (let match = ending.exec(buffer); match; match = ending.exec(buffer)) {
    pending += buffer.slice(last, match.index + match[0].length)
    last = match.index + match[0].length
    // "Dr." alone is too short to sound right: it rides with the next sentence.
    if (pending.trim().length >= 12) {
      sentences.push(pending.trim())
      pending = ''
    }
  }
  let rest = pending + buffer.slice(last)
  if (final && rest.trim()) {
    sentences.push(rest.trim())
    rest = ''
  }
  return { sentences, rest }
}

const LOOKUP_TOOL = 'ask_my_computer'
const LEAVE_TOOL = 'leave_call'
const SHOW_TOOL = 'show_on_screen'
const STOP_SHARING_TOOL = 'stop_sharing'
const BROWSER_TOOL = 'use_browser'
const DEMO_TOOL = 'start_demo'
const GOODBYE = "Sure thing. I'll head out now and send the notes after the call."
/** The first words are spoken as soon as a clause this long is written, not a whole sentence. */
const FIRST_CLAUSE_CHARS = 24
const MAX_ROUNDS = 5
/** A walkthrough in the browser runs many steps in one go; it ends when it's covered, not at a cap. */
const BROWSING_ROUNDS = 40
/** Past this, it wraps up in a line rather than starting more steps. */
const BROWSING_BUDGET_MS = 6 * 60_000
const FILLER = 'One sec, let me check.'
/** Lines for a long quiet stretch between browser steps; never about how the work is going. */
const WORKING_LINES = ['One moment.', 'Just a second.', 'Bear with me a moment.', 'Almost there.']
const OPENERS = ['Sure.', 'Sure thing.', 'Of course.', 'Okay.']
const OPENER_AFTER_MS = 1_800
const FILLER_AFTER_MS = 6_000
const FILLER_EVERY_MS = 18_000

/** The first clause of a reply, cut at a comma, so the voice starts sooner. */
export function takeFirstClause(buffer: string): { clause: string; rest: string } | null {
  const comma = /[,;:]\s+(?=\S)/g
  for (let match = comma.exec(buffer); match; match = comma.exec(buffer)) {
    const end = match.index + match[0].length
    if (buffer.slice(0, end).trim().length >= FIRST_CLAUSE_CHARS) {
      return { clause: buffer.slice(0, end).trim(), rest: buffer.slice(end) }
    }
  }
  return null
}

const SCENE_SCHEMA = {
  type: 'object' as const,
  properties: {
    kind: {
      type: 'string',
      enum: ['title', 'markdown', 'code', 'diff', 'image', 'chart', 'browser']
    },
    title: { type: 'string', description: 'Short heading for the scene.' },
    subtitle: { type: 'string', description: 'title scenes only.' },
    markdown: {
      type: 'string',
      description: 'markdown scenes: headings, short paragraphs, bullet lists, quotes.'
    },
    path: { type: 'string', description: 'code and diff scenes: the file path.' },
    code: { type: 'string', description: 'code scenes: the code, as in the file.' },
    startLine: { type: 'integer', description: 'code scenes: line number of the first line.' },
    diff: { type: 'string', description: 'diff scenes: a unified diff.' },
    url: {
      type: 'string',
      description: 'image scenes: an https image address. browser scenes: the page to start at.'
    },
    allow: {
      type: 'array',
      items: { type: 'string' },
      description: 'browser scenes: other sites the demo may go to, like accounts.example.com.'
    },
    caption: { type: 'string' },
    type: { type: 'string', enum: ['bar', 'line'], description: 'chart scenes.' },
    labels: { type: 'array', items: { type: 'string' } },
    series: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          values: { type: 'array', items: { type: 'number' } }
        },
        required: ['name', 'values']
      }
    },
    unit: { type: 'string', description: 'chart scenes: a short unit like %, $ or ms.' }
  },
  required: ['kind']
}

function tools(input: ReplyInput, withLookup: boolean, withLeave: boolean, withStage: boolean) {
  const show = {
    name: SHOW_TOOL,
    description:
      'Puts scenes on your screen and shares it in the call (sharing starts on the first use). replace swaps everything on screen; append adds after what is there and shows the first new scene. Returns what is now on screen, with the part ids you can point at.',
    input_schema: {
      type: 'object' as const,
      properties: {
        scenes: { type: 'array', items: SCENE_SCHEMA, minItems: 1, maxItems: 12 },
        mode: { type: 'string', enum: ['replace', 'append'] }
      },
      required: ['scenes']
    }
  }
  const stopSharing = {
    name: STOP_SHARING_TOOL,
    description: 'Stops sharing your screen in the call.',
    input_schema: { type: 'object' as const, properties: {} }
  }
  const leave = {
    name: LEAVE_TOOL,
    description:
      'Leaves this call, after a short goodbye. Use it only when you are asked to leave, drop off or remove yourself.',
    input_schema: { type: 'object' as const, properties: {} }
  }
  const lookup = {
    name: LOOKUP_TOOL,
    description: `Hands a lookup to your full self on ${input.ownerName}'s computer, where you have your files, memory, notes from past meetings, repos and every connected app (Jira, Slack, GitHub, email, calendar and more). Use it whenever the answer lives in ${input.ownerName}'s or the team's own information. It takes 15 to 60 seconds. ${canAct(input, true) ? `It can also do what ${input.ownerName} just asked you to do (start the request with "Do this now:")` : 'It only reads'}. Write the request so it stands on its own: what to find and any names, keys or dates mentioned in the call.`,
    input_schema: {
      type: 'object' as const,
      properties: {
        request: { type: 'string', description: 'What to look up, with all the context needed.' }
      },
      required: ['request']
    },
    eager_input_streaming: true
  }
  const browse = {
    name: BROWSER_TOOL,
    description:
      'Does one step in the browser tab on your screen, the way a person at the keyboard would. Before pointing, clicking or typing, the tab scrolls the part fully into view on its own (in whichever panel holds it, any direction, clear of sticky bars), and after acting it waits for the page to finish reacting. Steps: show a part (bring it fully into view and point at it), click a part (id like e12), click_at a spot you see in the screenshot (x, y), hover to rest the pointer on a part (menus that open on hover), type into a field, choose an option in a list box, scroll up/down/left/right (the page, or the panel or row holding a given part), open an address, go back, press a key, control a video (media: play, pause, seek, mute), or look. Returns what the tab shows after, with a screenshot, and says plainly when nothing changed or something covers the part.',
    input_schema: {
      type: 'object' as const,
      properties: {
        action: {
          type: 'string',
          enum: [
            'show',
            'click',
            'click_at',
            'hover',
            'media',
            'type',
            'choose',
            'scroll',
            'open',
            'back',
            'press',
            'look'
          ]
        },
        element: {
          type: 'string',
          description:
            'show, click, hover, type, choose: the part id, like e12. scroll: optional, any part inside the panel or row to scroll (a sidebar, a list, a carousel), when it is not the main page.'
        },
        x: {
          type: 'number',
          description: 'click_at: pixels from the left of the latest screenshot.'
        },
        y: {
          type: 'number',
          description: 'click_at: pixels from the top of the latest screenshot.'
        },
        text: {
          type: 'string',
          description: 'type: what to type. choose: the option, as its words.'
        },
        submit: { type: 'boolean', description: 'type: press Enter after typing.' },
        direction: {
          type: 'string',
          enum: ['up', 'down', 'left', 'right'],
          description: 'scroll.'
        },
        amount: { type: 'string', enum: ['little', 'some', 'page'], description: 'scroll.' },
        url: { type: 'string', description: 'open: a full address on a demo site.' },
        key: { type: 'string', enum: [...BROWSER_KEYS] },
        control: {
          type: 'string',
          enum: [...MEDIA_CONTROLS],
          description:
            'media: play, pause, seek, mute or unmute the video or audio (element optional: the player; without it, the one most in view).'
        },
        seconds: { type: 'number', description: 'media seek: seconds from the start.' }
      },
      required: ['action']
    }
  }
  const demo = {
    name: DEMO_TOOL,
    description:
      'Starts one of the demos your owner prepared: puts its scenes and browser tab on your screen and shares it. Returns what is on screen and the path to walk.',
    input_schema: {
      type: 'object' as const,
      properties: { id: { type: 'string', description: 'The demo id from your list.' } },
      required: ['id']
    }
  }
  return [
    { type: 'web_search_20260318' as const, name: 'web_search' as const, max_uses: 3 },
    { type: 'web_fetch_20260318' as const, name: 'web_fetch' as const, max_uses: 3 },
    ...(withLookup ? [lookup] : []),
    ...(withLeave ? [leave] : []),
    ...(withStage ? [show, stopSharing] : []),
    ...(withStage && input.browser ? [browse] : []),
    ...(withStage && input.demos ? [demo] : [])
  ]
}

function requestOf(input: unknown): string | null {
  const request =
    input && typeof input === 'object' && 'request' in input
      ? (input as { request: unknown }).request
      : null
  return typeof request === 'string' && request.trim() ? request.trim().slice(0, 4000) : null
}

/**
 * A client for an API key, or for a short-lived sign-in token (sk-ant-oat...), which local test
 * runs use so no key has to be copied anywhere.
 */
export function anthropicClient(credential: string): Anthropic {
  return credential.startsWith('sk-ant-oat')
    ? new Anthropic({ apiKey: null, authToken: credential })
    : new Anthropic({ apiKey: credential })
}

export function claudeReplyWriter(apiKey: string, model = 'claude-opus-5-5'): ReplyWriter {
  const client = anthropicClient(apiKey)
  return async (input, hooks, signal) => {
    const base = {
      model,
      max_tokens: 1500,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default' as const,
      // Driving a web page well (seeing what is on screen, picking the right step) needs a little
      // more thought than a spoken answer; the opening word below keeps the start quick.
      output_config: {
        effort: input.stage !== undefined && input.browser ? ('medium' as const) : ('low' as const)
      },
      // The colleague's own words stay the same all call: cached, each answer starts sooner.
      system: [
        {
          type: 'text' as const,
          text: systemPrompt(input, hooks.lookup !== null),
          cache_control: { type: 'ephemeral' as const }
        }
      ],
      tools: tools(input, hooks.lookup !== null, hooks.leave !== null, hooks.show !== null)
    }
    const messages: Anthropic.Beta.Messages.BetaMessageParam[] = [
      { role: 'user', content: userPrompt(input) }
    ]
    let fast = true
    let spoken = Promise.resolve()
    let saidAny = false
    // Unaddressed lines start undecided: a reply of SKIP means stay quiet.
    const reply: { gate: 'undecided' | 'open' | 'skipped' } = {
      gate: input.maybe ? 'undecided' : 'open'
    }
    // Driving a browser tab, the model sometimes writes a note to itself between steps ("card at
    // about 435, 210"; "try Escape, then click"). Those lines stay silent; their cues still run.
    const browsing = input.stage !== undefined && !!input.browser
    let lastSaid = Date.now()
    let lastFiller = 0
    let fillers = 0
    /** What is on the tab right now, so a sentence naming a part without a cue still points. */
    let parts = browsing ? tabParts(input.stage ?? '') : []
    let stopped = false
    const say = (sentence: string) => {
      if (browsing && isAside(withoutPartIds(splitCues(sentence).text))) {
        console.log('[meetings] voice aside kept silent', sentence.slice(0, 160))
        const cues = cuesOnly(sentence)
        if (!cues) {
          return
        }
        sentence = cues
      } else {
        saidAny = true
        lastSaid = Date.now()
        if (browsing) {
          sentence = withAutoPoint(sentence, parts)
        }
      }
      spoken = spoken.then(() => hooks.onSentence(sentence))
    }
    // A long silence while it works through steps reads as a frozen call: a few words now and then.
    const filler = () => {
      const now = Date.now()
      // A "maybe" turn that has not shown it is for this colleague stays silent.
      if (reply.gate !== 'open') return
      if (now - lastSaid < FILLER_AFTER_MS || now - lastFiller < FILLER_EVERY_MS) {
        return
      }
      lastFiller = now
      say(WORKING_LINES[fillers++ % WORKING_LINES.length]!)
    }
    const rounds = browsing ? BROWSING_ROUNDS : MAX_ROUNDS
    const started = Date.now()
    for (let round = 0; round < rounds; round++) {
      // The last round speaks instead of starting another step, so a long walkthrough never just
      // stops in silence.
      const last = round === rounds - 1 || (browsing && Date.now() - started > BROWSING_BUDGET_MS)
      const request = last
        ? { ...base, messages, tool_choice: { type: 'none' as const } }
        : { ...base, messages }
      let stream
      try {
        stream = client.beta.messages.stream(fast ? { ...request, speed: 'fast' } : request, {
          signal
        })
        await stream.emitted('connect')
      } catch (error) {
        if (signal.aborted || !fast) {
          throw error
        }
        // Fast output isn't open to every account; the standard speed always is.
        fast = false
        stream = client.beta.messages.stream(request, { signal })
      }
      let buffer = ''
      let saidThisRound = false
      let wrote = false
      const quietTimer = browsing ? setTimeout(() => !wrote && filler(), FILLER_AFTER_MS) : null
      // While it thinks about a page, a quick word says it heard (named turns only: a "maybe"
      // turn may turn out not to be for it).
      const openTimer =
        browsing && round === 0 && !input.maybe
          ? setTimeout(() => {
              if (!wrote && !saidAny) {
                say(OPENERS[Math.floor(Math.random() * OPENERS.length)]!)
              }
            }, OPENER_AFTER_MS)
          : null
      stream.on('text', (delta) => {
        wrote = true
        if (reply.gate === 'skipped') {
          return
        }
        buffer += delta
        if (reply.gate === 'undecided') {
          const head = buffer.trimStart()
          if (head.length < SKIP.length && SKIP.startsWith(head)) {
            return
          }
          if (head.startsWith(SKIP)) {
            reply.gate = 'skipped'
            buffer = ''
            return
          }
          reply.gate = 'open'
        }
        // A pointer cue still being written stays with its words.
        if (endsInsideCue(buffer)) {
          return
        }
        // The first words go out at a comma for a quick start; between browser steps a whole
        // sentence is waited for, so a note to itself is caught before any of it is heard.
        if (!saidAny && !(browsing && round > 0)) {
          const first = takeFirstClause(buffer)
          if (first && !/[.!?]\s/.test(first.clause)) {
            saidThisRound = true
            say(first.clause)
            buffer = first.rest
          }
        }
        const { sentences, rest } = takeSentences(buffer, false)
        buffer = rest
        for (const sentence of sentences) {
          saidThisRound = true
          say(sentence)
        }
      })
      let message
      try {
        message = await stream.finalMessage()
      } finally {
        if (quietTimer) {
          clearTimeout(quietTimer)
        }
        if (openTimer) {
          clearTimeout(openTimer)
        }
      }
      if (reply.gate === 'skipped') {
        return
      }
      if (message.stop_reason === 'refusal') {
        console.warn('[meetings] reply refused', JSON.stringify(message.stop_details ?? null))
        if (reply.gate !== 'undecided') {
          say("Sorry, I can't help with that one.")
        }
        break
      }
      if (reply.gate === 'undecided' && buffer.trim() === SKIP) {
        return
      }
      for (const sentence of takeSentences(buffer, true).sentences) {
        saidThisRound = true
        say(sentence)
      }
      messages.push({ role: 'assistant', content: message.content })
      if (message.stop_reason === 'pause_turn') {
        continue
      }
      const uses = message.content.filter(
        (block): block is Extract<typeof block, { type: 'tool_use' }> => block.type === 'tool_use'
      )
      if (message.stop_reason !== 'tool_use' || uses.length === 0 || last) {
        break
      }
      // Reaching for a tool means it decided to answer.
      reply.gate = 'open'
      // Going straight to the page with nothing said leaves the call silent while it works: a
      // presenter acknowledges first, then moves.
      if (browsing && !saidAny && round === 0 && uses.some((use) => use.name === BROWSER_TOOL)) {
        say(OPENERS[Math.floor(Math.random() * OPENERS.length)]!)
      }
      if (hooks.leave && uses.some((use) => use.name === LEAVE_TOOL)) {
        say(GOODBYE)
        await spoken
        await hooks.leave()
        return
      }
      if (!saidThisRound && uses.some((use) => use.name === LOOKUP_TOOL)) {
        say(FILLER)
      }
      // The line before a lookup is heard before the wait starts.
      await spoken
      const results = []
      for (const use of uses) {
        if (use.name === DEMO_TOOL) {
          const id = (use.input as { id?: unknown } | null)?.id
          let content: string
          let failed = false
          try {
            content =
              hooks.startDemo && typeof id === 'string'
                ? await hooks.startDemo(id.trim().slice(0, 40))
                : 'You cannot start a demo for this person.'
          } catch (error) {
            failed = true
            content = `The demo did not start: ${error instanceof Error ? error.message : 'unknown error'}.`
          }
          results.push({
            type: 'tool_result' as const,
            tool_use_id: use.id,
            content,
            is_error: failed
          })
          continue
        }
        if (use.name === BROWSER_TOOL) {
          let answer: BrowseAnswer
          let failed = false
          try {
            answer = hooks.browse
              ? await hooks.browse(use.input)
              : { text: 'No browser tab is on your screen.' }
          } catch (error) {
            failed = true
            answer = {
              text: `The browser step failed: ${error instanceof Error ? error.message : 'unknown error'}.`
            }
          }
          console.log(
            '[meetings] browse',
            // What was typed stays out of the logs.
            JSON.stringify({ ...(use.input as object), text: undefined }).slice(0, 200),
            '->',
            (answer.text.split('\n').find((line) => line.trim()) ?? '(no answer)').slice(0, 160)
          )
          const seen = tabParts(answer.text)
          // Always the parts of the page as it is now: ids from an earlier page mean other things.
          parts = seen
          // Earlier screenshots stay as they were: the conversation is only ever added to, so
          // the model's earlier thinking still matches what came before it.
          results.push({
            type: 'tool_result' as const,
            tool_use_id: use.id,
            content: answer.image
              ? [
                  { type: 'text' as const, text: answer.text },
                  {
                    type: 'image' as const,
                    source: {
                      type: 'base64' as const,
                      media_type: 'image/jpeg' as const,
                      data: answer.image
                    }
                  }
                ]
              : answer.text,
            is_error: failed
          })
          continue
        }
        if (use.name === SHOW_TOOL || use.name === STOP_SHARING_TOOL) {
          let content: string
          let failed = false
          try {
            if (use.name === STOP_SHARING_TOOL) {
              await hooks.stopSharing?.()
              console.log('[meetings] voice stopped sharing')
              stopped = true
              content = 'Stopped sharing.'
            } else {
              const raw = use.input as { scenes?: unknown; mode?: unknown } | null
              content = hooks.show
                ? await hooks.show(raw?.scenes, raw?.mode === 'append' ? 'append' : 'replace')
                : 'You cannot share your screen for this person.'
              const seen = tabParts(content)
              if (seen.length) {
                parts = seen
              }
            }
          } catch (error) {
            failed = true
            content = `Could not change the screen: ${error instanceof Error ? error.message : 'unknown error'}.`
          }
          results.push({
            type: 'tool_result' as const,
            tool_use_id: use.id,
            content,
            is_error: failed
          })
          continue
        }
        const asked = use.name === LOOKUP_TOOL ? requestOf(use.input) : null
        if (!asked || !hooks.lookup) {
          results.push({
            type: 'tool_result' as const,
            tool_use_id: use.id,
            is_error: true,
            content: asked
              ? 'No computer is connected right now.'
              : 'Invalid request: say what to look up.'
          })
          continue
        }
        hooks.onChecking()
        let found: string
        try {
          found = await hooks.lookup(asked, signal)
        } catch (error) {
          if (signal.aborted) {
            throw error
          }
          found = `The lookup failed: ${error instanceof Error ? error.message : 'unknown error'}.`
        }
        results.push({ type: 'tool_result' as const, tool_use_id: use.id, content: found })
      }
      messages.push({ role: 'user', content: results })
    }
    if (!saidAny && !input.maybe) {
      say("Sorry, I didn't catch an answer for that one.")
    }
    await spoken
    // "That's all, thanks" while sharing ends the share even if the reply forgot to.
    if (!stopped && input.stage && hooks.stopSharing && isDoneShowing(input.question)) {
      console.log('[meetings] voice stopped sharing after a closing line')
      await hooks.stopSharing()
    }
  }
}

/** A line that means the demo is over: the share should end. */
export function isDoneShowing(line: string): boolean {
  // "That's perfect, now open Notes" asks for more: only a short line with no new ask ends it.
  if (
    line.split(/\s+/).length > 14 ||
    /\b(next|then|can you|could you|show|open|click|go to|what|how|where|why)\b/i.test(line) ||
    // "now" starts a new ask ("now let's see Notes") but only times a stop ("stop sharing now").
    /\bnow,?\s+(?:let'?s|let us|we|i|you|can|could|please|go|look|try|do)\b/i.test(line)
  ) {
    return false
  }
  return /\b(that'?s (all|it|everything|perfect)|that(?:'ll| will) (be all|do)|we'?re (good|done|all set)|all done|you can stop( sharing| the screen)?|stop (sharing|the share|the screen|showing)|close (that|the screen|it)|no more (screen|sharing))\b/i.test(
    line
  )
}

export class SpeechError extends Error {
  constructor(readonly status: number) {
    super(`speech_${status}`)
  }
}

/** One sentence as MP3, in the voice asked for; the sentence before keeps the tone continuous. */
export function elevenLabsSpeaker(apiKey: string, model = 'eleven_v4_turbo'): Speaker {
  const say = async (
    text: string,
    voiceId: string,
    modelId: string,
    context: { previous?: string; signal?: AbortSignal }
  ) =>
    fetch(
      `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`,
      {
        method: 'POST',
        signal: context.signal,
        headers: { 'xi-api-key': apiKey, 'content-type': 'application/json', accept: 'audio/mpeg' },
        body: JSON.stringify({
          text,
          model_id: modelId,
          ...(context.previous ? { previous_text: context.previous } : {}),
          voice_settings: {
            stability: 0.5,
            similarity_boost: 0.8,
            style: 0.15,
            use_speaker_boost: true
          }
        })
      }
    )
  return async (text, voiceId, context) => {
    let response = await say(text, voiceId, model, context)
    if (response.status === 400 || response.status === 422) {
      // A model this account can't use yet: the widely available one sounds nearly the same.
      response = await say(text, voiceId, 'eleven_flash_v2_5', context)
    }
    if (!response.ok) {
      throw new SpeechError(response.status)
    }
    return response.arrayBuffer()
  }
}
