// Runs the Pintella™ app's demo browser (the real module) in Electron against the local worker.
import { app } from 'electron'
import { keepDemoBrowser } from '../../../src/main/octotek/meetings/meetings-demo-browser'

app.on('window-all-closed', () => undefined)
void app.whenReady().then(() => keepDemoBrowser(true))
