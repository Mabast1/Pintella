// Pintella: what each option of the `meeting` and `demo` commands means.
const BOT = '--bot <name>           Bot by name or id; left out, the bot that runs the command'
const MEETING =
  '--meeting <meetingId>  Id from `meeting list`; also accepted as the positional argument'
const DEMO = '--demo <demoId>        Id from `demo list`; also accepted as the positional argument'
const FRESH_DRAFT = '--fresh                Write a new draft instead of the one kept'

const PLAN = {
  bot: BOT,
  title: '--title <text>         Name of the demo, up to 80 characters',
  summary: '--summary <text>       When to give it, such as "when someone asks about reports"',
  url: '--url <https://...>    Page the demo starts on',
  allow: '--allow <site>         Another site the demo may visit; repeat for several',
  'opening-title': '--opening-title <text> Title of an opening slide',
  'opening-subtitle': '--opening-subtitle <text> Line under the opening title',
  'talking-points': '--talking-points <text> Path to walk and what to say, up to 4,000 characters',
  'talking-points-file':
    '--talking-points-file <path|-> Read the talking points from a file or stdin'
}

const STAGE = {
  bot: BOT,
  meeting: '--meeting <meetingId>  Call the screen is in; left out, the one call the bot is in',
  rehearsal: '--rehearsal            The private rehearsal screen instead of a call'
}

export const MEETING_COMMAND_SCOPED_FLAG_HELP: Record<string, Record<string, string>> = {
  'meeting list': {
    bot: '--bot <name>           Only calls of this bot',
    state: '--state <state>        live, upcoming or past',
    limit: '--limit <n>            Most calls to print (default 20)'
  },
  'meeting get': { meeting: MEETING },
  'meeting transcript': {
    meeting: MEETING,
    last: '--last <n>             Only the last n lines'
  },
  'meeting join': {
    link: '--link <url>           Invite link of the call; also accepted as the positional argument',
    bot: '--bot <name>           Bot to send; repeat for several. Left out, the bot that runs it',
    title: '--title <text>         Name for the call in the list and notes'
  },
  'meeting leave': {
    meeting: MEETING,
    bot: '--bot <name>           Only this bot leaves; left out, every bot does'
  },
  'meeting approve': { meeting: MEETING },
  'meeting decline': { meeting: MEETING },
  'meeting follow-up': { meeting: MEETING, fresh: FRESH_DRAFT },
  'meeting settings': { bot: BOT },
  'meeting set': {
    bot: BOT,
    voice: '--voice <voice>        Name from `meeting voices`, or default',
    speaking: '--speaking <when>      when-named answers out loud when named; never only listens',
    'join-message': '--join-message <text>  Chat message it posts as it joins; "" for none'
  },
  'demo list': { bot: BOT },
  'demo show': { demo: DEMO, bot: BOT },
  'demo create': {
    ...PLAN,
    id: '--id <demoId>          Id for the demo; left out, made from the title'
  },
  'demo edit': { ...PLAN, demo: DEMO },
  'demo rehearse': { demo: DEMO, bot: BOT },
  'demo ask': {
    question: '--question <text>      What to ask; also accepted as the positional argument',
    fresh: '--fresh                Forget earlier questions of this rehearsal first',
    bot: BOT
  },
  'demo start': { demo: DEMO, bot: BOT, meeting: STAGE.meeting },
  'demo status': STAGE,
  'demo pause': STAGE,
  'demo resume': STAGE,
  'demo stop': STAGE,
  'demo share': STAGE,
  'demo go': {
    ...STAGE,
    part: '--part <n>             Number of the part, from 1; also accepted as the positional argument'
  },
  'demo use-browser': {
    browser:
      '--browser <browserId>  Id from `demo browsers`, or auto; also accepted as the positional argument'
  }
}
