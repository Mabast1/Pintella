// OctoTEK: brands native dialogs at startup; imported here so src/main/index.ts stays at upstream's line budget.
import '../branding/install-native-dialog-branding'
import { createHash } from 'node:crypto'
import { setSha256Digest } from '#shared/hashing/sha256'

export function nativeSha256(message: Uint8Array): Uint8Array {
  return new Uint8Array(createHash('sha256').update(message).digest())
}

export function installNativeSha256Digest(): void {
  setSha256Digest(nativeSha256)
}
