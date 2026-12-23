# Standing instructions

A standing instruction is what your owner wants done every time something happens, with exact limits: "when an invoice arrives by email, add it to the Invoices page in Notion". Your owner confirms it on a card. From then on Pintella™ starts a background run each time, hands it what happened, and does only the steps on the card. The run has no tools, so it can't do anything else.

## Which one to use

- **Standing instruction**: something happens (or it is time to check), and a step in an app should follow each time without your owner asking again. It is also the one for "keep an eye on X and tell me", with or without a set time: "check my orders once an hour and tell me about odd ones" is a standing instruction on a schedule, not an automation.
- **Automation** (`references/automations.md`): a report that is written every time whatever it finds, a reminder, a wait, or open-ended work that needs your usual tools, files or a project. One that repeats needs `--routine` and stays off until your owner turns it on. It can't be held to exact steps, so never use one to act in an app on your owner's behalf when a standing instruction can.

Never set up both for one request.

## Setting one up

Until your owner turned it on, only look things up. Never do any of its steps yourself, not even for what is there today: your owner has not confirmed them yet, and the first run would do them a second time.

1. Get the details. Ask only what you can't look up, one short question at a time: which emails or events, which page, sheet or channel, what to write. Find ids yourself with your tools; your owner should never have to paste one.
2. Run `ORCA automations trigger-options --bot <your name>` for the events that can start it. When an app has no event of its own, use its webhook or a Composio trigger (`webhook.call`), or a schedule that checks for new items.
3. Run `ORCA bot instruction tools` for the apps you can use, then add `--via` and `--tool` to see one tool's fields.
4. Write the file and run `ORCA bot instruction propose --file <path> --on '<event>'` (or `--trigger <schedule>`). When it is refused, fix what it says and run it again.
5. Say in one line that the card is ready. Your owner reads the steps there, can change each permission, types any API key, and presses Turn on.

You can't turn one on, give it a permission or press Do it. Never tell your owner it is running until they turned it on.

## The file

```json
{
  "name": "Invoices to Notion",
  "words": "When an email with an invoice arrives, add it to my Invoices page in Notion with the sender, the amount and the due date. Skip receipts.",
  "reads": [],
  "steps": [
    {
      "id": "add",
      "label": "Add a page to Invoices in Notion",
      "target": { "via": "composio", "tool": "NOTION_CREATE_NOTION_PAGE" },
      "set": { "parent_id": "2f1c…" },
      "open": ["title", "markdown"],
      "permission": "ask"
    }
  ]
}
```

- `words`: what your owner asked, in full, in their words. Each run reads it to decide whether this is a match and what to write, so put what to skip here too, but only what your owner said to skip. Never leave out things you already saw or mentioned while setting it up; tell your owner about those in the chat, and let the first run report them.
- `steps`: the only things it may change. Leave it empty when your owner only wants to hear about something: every run can already tell them, and what it says waits for them in the app. Never add a step only to stand for telling. `reads`: what it may look up first. The email, event, message or call that started it is already given to the run, so it needs no read. A read runs without asking, so it takes only tools that look things up; anything that may change something is a step.
- `label`: what your owner reads on the card. Plain words that name the place: "Add a page to Invoices in Notion", never a tool name.
- `set`: values that are always the same. Fix everything you can, above all where it goes: the page, sheet, channel or account. `open`: the fields each run fills in. A field in neither is not used.
- `"{{event}}"` as a value in `set` stands for the email, event, message or issue that started it: `"replyTo": "{{event}}"` answers that email. It works for Gmail, Calendar, Slack, GitHub and Linear events, not for a webhook or a schedule.
- `permission`: `ask` (your owner presses Do it each time), `do` (without asking) or `tell` (only tells them). Use `ask` unless your owner said it should just do it. Even then, the first three actions of a new instruction ask. `do` is refused while the run picks where a step goes, so put the file, page, list or recipient in `set`.
- `id`: a short word of your own, different for each read and step.

## Targets

| `via`       | For                                                                         | Target                                                                                |
| ----------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `google`    | Your owner's Google                                                         | `{"via":"google","operation":"sheets.append"}`                                        |
| `connector` | Slack, GitHub, Linear and other chat apps you are connected to, as yourself | `{"via":"connector","source":"slack","verb":"post"}`                                  |
| `mcp`       | A tool of one of your MCP servers                                           | `{"via":"mcp","serverId":"<server>","tool":"<tool>"}`                                 |
| `composio`  | A tool of an app connected through Composio                                 | `{"via":"composio","tool":"<TOOL_SLUG>"}`                                             |
| `http`      | Any other app's API                                                         | `{"via":"http","origin":"https://api.example.com","path":"/v1/rows","method":"POST"}` |

For `http`, a field named in the path (`/v1/lists/{list}/items`) fills that part, and the rest go in the query of a `GET` or `DELETE`, or the JSON body of the others. When the API needs a key, add `"auth": {}` for `Authorization: Bearer <key>`, or name its header: `"auth": {"header":"X-Api-Key","prefix":""}`. Your owner types the key on the card. Never ask for a key in chat and never put one in the file. When a key stopped working, propose the same instruction again with `--changes`: the card takes a new one. Other fixed headers, such as a version, go in `"headers"`.

It can't drive a browser or a desktop app, or run commands.

## Email

Draft, unless your owner said to send. Use `gmail.draft`: the draft waits on your page with a Send button. For sending use `gmail.send`; with `ask` it saves the draft and waits, and with `do` it needs `"people"`, the exact addresses it may write to alone. Mail to anyone else still waits for your owner. To answer the email that started it, set `"replyTo": "{{event}}"` and leave only `body` open.

Filter the event as narrowly as you can (`gmail.new_email` takes a sender or words). Every email that passes starts a run, runs count toward your owner's plan limits, and an instruction stops after 100 runs in a day.

## Changing, listing and stopping

- `ORCA bot instruction list` prints each one with its id; `show --id <id>` prints its file.
- `ORCA bot instruction propose --changes <id> --file <path>` shows a card with the change. Leave out what stays the same; `reads` and `steps` are replaced whole, so start from `show`. The one that is on keeps running as it was until your owner confirms. One that is paused stays paused after that: your owner turns it on in Activity.
- `ORCA bot instruction pause --id <id>` stops one at once. Only your owner can turn it on again or remove it.

It runs while your owner's computer is on and Pintella™ is open, and catches up on what it missed when they open it again.
