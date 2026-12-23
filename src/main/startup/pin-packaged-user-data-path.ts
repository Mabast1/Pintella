import { app } from 'electron'
import { join } from 'node:path'
import { USER_DATA_FOLDER_NAME } from '../../shared/branding/product-brand'

// The bundle is named after the product, but settings stay in the frozen storage folder across renames.
export function pinPackagedUserDataPath(): void {
  if (app.commandLine.hasSwitch('user-data-dir')) {
    return
  }
  const storagePath = join(app.getPath('appData'), USER_DATA_FOLDER_NAME)
  if (app.getPath('userData') !== storagePath) {
    app.setPath('userData', storagePath)
  }
}
