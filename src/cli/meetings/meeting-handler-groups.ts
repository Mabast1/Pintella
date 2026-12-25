import type { HandlerGroup } from '../dispatch/handler-group-manifest'

export const MEETING_HANDLER_GROUPS: readonly HandlerGroup[] = [
  {
    name: 'meeting',
    keys: [
      'meeting list',
      'meeting get',
      'meeting transcript',
      'meeting join',
      'meeting leave',
      'meeting approve',
      'meeting decline',
      'meeting follow-up',
      'meeting settings',
      'meeting set',
      'meeting voices'
    ],
    load: async () => (await import('./meeting.js')).MEETING_HANDLERS
  },
  {
    name: 'demo',
    keys: [
      'demo list',
      'demo show',
      'demo create',
      'demo edit',
      'demo rehearse',
      'demo ask',
      'demo start',
      'demo status',
      'demo pause',
      'demo resume',
      'demo stop',
      'demo share',
      'demo go',
      'demo browsers',
      'demo use-browser'
    ],
    load: async () => (await import('./demo.js')).DEMO_HANDLERS
  }
]
