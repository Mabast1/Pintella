import { homedir } from 'node:os'
import { join } from 'node:path'
import { USER_DATA_FOLDER_NAME } from '../../../../shared/branding/product-brand'

/** Where Electron keeps userData by default, for code that runs outside the app. */
export function getDefaultUserDataPath(): string {
  if (process.platform === 'darwin') {
    return join(homedir(), 'Library', 'Application Support', USER_DATA_FOLDER_NAME)
  }
  if (process.platform === 'win32') {
    return join(
      process.env.APPDATA?.trim() || join(homedir(), 'AppData', 'Roaming'),
      USER_DATA_FOLDER_NAME
    )
  }
  const xdgConfigHome = process.env.XDG_CONFIG_HOME
  return join(
    xdgConfigHome?.trim() ? xdgConfigHome : join(homedir(), '.config'),
    USER_DATA_FOLDER_NAME
  )
}
