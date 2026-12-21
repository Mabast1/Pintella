// Runs the Pintella™ app's demo browser (the real module) in Electron against the local worker.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { app } from 'electron'
import { keepDemoBrowser } from '../../../src/main/octotek/meetings/meetings-demo-browser'

// Each run pairs afresh with its fresh worker, never reusing an older run's link.
app.setPath('userData', mkdtempSync(join(tmpdir(), 'pintella-app-host-')))
app.on('window-all-closed', () => undefined)
void app.whenReady().then(() => keepDemoBrowser(true))
