#!/usr/bin/env node
// OctoTEK: fails a release whose uploaded files lack the update manifest the app looks for.
//
// The names come from the app's own code (src/shared/updater/release-channel.ts), not from a list
// kept here, so an upstream rename of a manifest fails the release instead of silently publishing
// builds that are never offered an update. That happened on Windows: the app moved to `stable.yml`
// while the release kept uploading only `latest.yml`.
//
// Usage: node verify-release-update-manifests.mjs <win|mac> <asset name>...
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'

const repoRoot = path.resolve(import.meta.dirname, '..', '..', '..')
const SOURCE = 'src/shared/updater/release-channel.ts'

function constant(source, name) {
  const match = new RegExp(`export const ${name} = '([^']+)'`).exec(source)
  if (!match) {
    throw new Error(`${SOURCE} no longer declares ${name}; update this check to match the app.`)
  }
  return match[1]
}

export function requiredManifests(platform, source) {
  if (platform === 'win') {
    // Current builds read the first; installs from before the bridge release still read the second.
    return [
      `${constant(source, 'WINDOWS_X64_UPDATE_CHANNEL')}.yml`,
      `${constant(source, 'LEGACY_WINDOWS_X64_UPDATE_CHANNEL')}.yml`
    ]
  }
  if (platform === 'mac') {
    const match = /darwin: \['([^']+\.yml)'\]/.exec(source)
    if (!match) {
      throw new Error(`${SOURCE} no longer names the macOS manifest; update this check.`)
    }
    return [match[1]]
  }
  throw new Error(`Unknown platform "${platform}". Use win or mac.`)
}

function main() {
  const [platform, ...assets] = process.argv.slice(2)
  const source = fs.readFileSync(path.join(repoRoot, SOURCE), 'utf8')
  const required = requiredManifests(platform, source)
  const missing = required.filter((name) => !assets.includes(name))
  if (missing.length > 0) {
    console.error(
      `::error::The app looks for ${required.join(' and ')} but the release is missing ${missing.join(', ')}.`
    )
    process.exit(1)
  }
  console.log(`Update manifests present for ${platform}: ${required.join(', ')}`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  try {
    main()
  } catch (error) {
    console.error(`::error::${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  }
}
