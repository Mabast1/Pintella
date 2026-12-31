// The colleague sync's view of this computer's bots: read one into a snapshot, make or update one
// from a snapshot. Every write goes through BotController, so records, homes and pictures stay valid.
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Bot } from '../../../shared/bot-types'
import { isUploadAvatar } from '../../../shared/bot-avatar'
import { BOT_OWN_SKILLS_FOLDER } from '../../../shared/bots/sharing/bot-package'
import type {
  BotCreateParams,
  BotDeleteParams,
  BotHostUpdates
} from '../../../shared/rpc-contract/bots-params'
import {
  COLLEAGUE_SKILL_FILE_MAX_CHARS,
  COLLEAGUE_SKILL_FILES_MAX,
  COLLEAGUE_SKILLS_MAX_CHARS,
  COLLEAGUE_SNAPSHOT_VERSION,
  COLLEAGUE_SOUL_MAX_CHARS,
  colleagueSnapshotProblem,
  isColleagueSkillPath,
  parseColleagueSnapshot,
  type ColleagueSnapshot
} from '../../../shared/octotek/colleague-sync-snapshot'
import { soulDescription } from '../../../shared/bot-soul'
import { botRoleLabel } from '../../../shared/branding/octotek-bot-role'
import type { ColleagueHost } from './colleague-sync-types'

/** The parts of BotController sync uses (kept structural so this module stays light). */
export type ColleagueBots = {
  enabled(): boolean
  list(): Bot[]
  create(input: BotCreateParams): Promise<Bot>
  update(botId: string, edit: (bot: Bot) => BotHostUpdates | null): Promise<Bot>
  endFirstRun(botId: string): Promise<void>
  setAvatarImage(botId: string, png: Uint8Array): Promise<Bot>
  readAvatarImage(botId: string): Promise<Buffer | null>
  delete(params: BotDeleteParams): Promise<{ deleted: boolean }>
}

/** The home file operations sync uses, as BotHomeFilesystem has them. */
export type ColleagueHomeFiles = {
  readText(path: string): Promise<string | null>
  writeText(path: string, text: string): Promise<boolean>
  makeDirectory(path: string): Promise<void>
  removeTree(path: string): Promise<void>
}

export type ColleagueHostDeps = {
  bots: () => ColleagueBots | null
  botsRoot: () => string
  filesystem: ColleagueHomeFiles
  /** Shrinks an uploaded picture to the 512 px every computer accepts; absent keeps it as is. */
  shrinkPng?: (png: Buffer) => Buffer
}

type SkillFile = { path: string; text: string }

/** Text files under skills/, skipping hidden entries, links and anything past the limits. */
async function readSkillFiles(skillsRoot: string): Promise<SkillFile[]> {
  const files: SkillFile[] = []
  let total = 0
  async function walk(folder: string, prefix: string, depth: number): Promise<void> {
    if (depth > 8) {
      return
    }
    const entries = await readdir(folder, { withFileTypes: true }).catch(() => [])
    entries.sort((a, b) => (a.name < b.name ? -1 : 1))
    for (const entry of entries) {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name
      if (entry.name.startsWith('.') || files.length >= COLLEAGUE_SKILL_FILES_MAX) {
        continue
      }
      if (entry.isDirectory()) {
        await walk(join(folder, entry.name), path, depth + 1)
        continue
      }
      if (!entry.isFile() || !isColleagueSkillPath(path)) {
        continue
      }
      const bytes = await readFile(join(folder, entry.name)).catch(() => null)
      if (!bytes || bytes.includes(0)) {
        continue
      }
      const text = bytes.toString('utf8')
      if (
        !Buffer.from(text, 'utf8').equals(bytes) ||
        text.length > COLLEAGUE_SKILL_FILE_MAX_CHARS ||
        total + text.length > COLLEAGUE_SKILLS_MAX_CHARS
      ) {
        continue
      }
      total += text.length
      files.push({ path, text })
    }
  }
  await walk(skillsRoot, '', 0)
  return files
}

/** A choice as it syncs: whose account, without this computer's id for it. */
function syncedAccount(bot: Bot): ColleagueSnapshot['providerAccount'] {
  if (!bot.providerAccount) {
    return null
  }
  const { accountId: _here, ...account } = bot.providerAccount
  return account
}

function lookUpdates(bot: Bot, snapshot: ColleagueSnapshot): BotHostUpdates {
  const updates: BotHostUpdates = {}
  if (bot.name !== snapshot.name) {
    updates.name = snapshot.name
  }
  if (bot.agent !== snapshot.agent) {
    updates.agent = snapshot.agent
  }
  if (JSON.stringify(bot.launch ?? null) !== JSON.stringify(snapshot.launch ?? null)) {
    updates.launch = snapshot.launch ?? null
  }
  const account = snapshot.providerAccount
  if (account !== undefined && JSON.stringify(syncedAccount(bot)) !== JSON.stringify(account)) {
    // Any id that isn't this computer's: the account is then found by whose it is, also once it is added.
    updates.providerAccount = account && { ...account, accountId: account.email ?? null }
  }
  if ((bot.permissionMode ?? null) !== (snapshot.permissionMode ?? null)) {
    updates.permissionMode = snapshot.permissionMode ?? null
  }
  if ((bot.role ?? null) !== (snapshot.role ?? null)) {
    updates.role = snapshot.role ?? null
  }
  if ((bot.roleColor ?? null) !== (snapshot.roleColor ?? null)) {
    updates.roleColor = snapshot.roleColor ?? null
  }
  if (!snapshot.imagePng && bot.avatar !== snapshot.avatar) {
    updates.avatar = snapshot.avatar
  }
  if ((bot.avatarColor ?? null) !== (snapshot.avatarColor ?? null)) {
    updates.avatarColor = snapshot.avatarColor ?? null
  }
  if ((bot.avatarOutfit ?? null) !== (snapshot.avatarOutfit ?? null)) {
    updates.avatarOutfit = snapshot.avatarOutfit ?? null
  }
  return updates
}

export function colleagueHost(deps: ColleagueHostDeps): ColleagueHost {
  const bots = () => {
    const controller = deps.bots()
    if (!controller) {
      throw new Error('bots_unavailable')
    }
    return controller
  }
  const find = (botId: string) =>
    bots()
      .list()
      .find((bot) => bot.id === botId) ?? null
  const home = (bot: Bot) => join(deps.botsRoot(), bot.folder)

  const host: ColleagueHost = {
    ready: () => {
      const controller = deps.bots()
      return controller !== null && controller.enabled()
    },

    notReadyReason: () =>
      deps.bots() === null
        ? 'Colleagues are still loading on this computer.'
        : 'Colleagues are turned off on this computer.',

    list: () =>
      bots()
        .list()
        .map((bot) => ({ botId: bot.id, name: bot.name })),

    async read(botId) {
      const bot = find(botId)
      if (!bot) {
        return null
      }
      const folder = home(bot)
      const soul = await deps.filesystem.readText(join(folder, 'SOUL.md'))
      const stored = isUploadAvatar(bot.avatar) ? await bots().readAvatarImage(botId) : null
      const image = stored && deps.shrinkPng ? deps.shrinkPng(stored) : stored
      const roleShown = botRoleLabel(bot, soul ? soulDescription(soul) : null)
      const candidate = {
        v: COLLEAGUE_SNAPSHOT_VERSION,
        name: bot.name,
        agent: bot.agent,
        ...(bot.launch ? { launch: bot.launch } : {}),
        providerAccount: syncedAccount(bot),
        ...(bot.permissionMode ? { permissionMode: bot.permissionMode } : {}),
        avatar: isUploadAvatar(bot.avatar) ? null : bot.avatar,
        ...(bot.avatarColor ? { avatarColor: bot.avatarColor } : {}),
        ...(bot.avatarOutfit ? { avatarOutfit: bot.avatarOutfit } : {}),
        ...(image ? { imagePng: image.toString('base64') } : {}),
        ...(bot.role ? { role: bot.role } : {}),
        ...(roleShown ? { roleShown } : {}),
        ...(bot.firstRun ? { setupPending: true } : {}),
        ...(bot.roleColor ? { roleColor: bot.roleColor } : {}),
        soul: soul === null ? null : soul.slice(0, COLLEAGUE_SOUL_MAX_CHARS),
        skills: await readSkillFiles(join(folder, BOT_OWN_SKILLS_FOLDER))
      }
      const snapshot = parseColleagueSnapshot(candidate)
      if (!snapshot) {
        throw new Error(colleagueSnapshotProblem(candidate) ?? 'unsupported colleague')
      }
      return snapshot
    },

    async create(snapshot) {
      const made = await bots().create({
        name: snapshot.name,
        agent: snapshot.agent,
        ...(snapshot.launch ? { launch: snapshot.launch } : {}),
        ...(snapshot.permissionMode ? { permissionMode: snapshot.permissionMode } : {}),
        ...(!snapshot.imagePng && snapshot.avatar !== null ? { avatar: snapshot.avatar } : {}),
        ...(snapshot.avatarColor ? { avatarColor: snapshot.avatarColor } : {}),
        ...(snapshot.avatarOutfit ? { avatarOutfit: snapshot.avatarOutfit } : {})
      })
      try {
        // It arrives set up, with its SOUL.md, unless it was still being set up where it came from.
        if (!snapshot.setupPending) {
          await bots().endFirstRun(made.id)
        }
        await host.apply(made.id, snapshot)
      } catch (error) {
        await bots()
          .delete({ botId: made.id, deleteFolder: true })
          .catch(() => undefined)
        throw error
      }
      return made.id
    },

    async apply(botId, snapshot) {
      const controller = bots()
      const bot = await controller.update(botId, (current) => {
        const updates = lookUpdates(current, snapshot)
        if (
          updates.name !== undefined &&
          controller.list().some((other) => other.id !== botId && other.name === updates.name)
        ) {
          // Another colleague here has the name: keep this one's own.
          delete updates.name
        }
        return Object.keys(updates).length > 0 ? updates : null
      })
      if (snapshot.imagePng) {
        const png = Buffer.from(snapshot.imagePng, 'base64')
        const current = await controller.readAvatarImage(botId)
        if (!current || !current.equals(png)) {
          await controller.setAvatarImage(botId, png)
        }
      }
      const folder = home(bot)
      if (snapshot.soul !== null) {
        const soulPath = join(folder, 'SOUL.md')
        if ((await deps.filesystem.readText(soulPath)) !== snapshot.soul) {
          await deps.filesystem.writeText(soulPath, snapshot.soul)
        }
      }
      const skillsRoot = join(folder, BOT_OWN_SKILLS_FOLDER)
      const wanted = new Map(snapshot.skills.map((file) => [file.path, file.text]))
      for (const existing of await readSkillFiles(skillsRoot)) {
        if (!wanted.has(existing.path)) {
          await deps.filesystem.removeTree(join(skillsRoot, ...existing.path.split('/')))
        }
      }
      for (const [path, text] of wanted) {
        const target = join(skillsRoot, ...path.split('/'))
        if ((await deps.filesystem.readText(target)) !== text) {
          await deps.filesystem.makeDirectory(join(target, '..'))
          await deps.filesystem.writeText(target, text)
        }
      }
    },

    // Its folder stays, so its chats' files and memory are still on disk.
    async remove(botId) {
      if (find(botId)) {
        await bots().delete({ botId, deleteFolder: false })
      }
    }
  }
  return host
}
