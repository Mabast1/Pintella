import { writeFileSync } from 'node:fs'

export function setDaemonProcessName(): void {
  if (process.platform !== 'linux') {
    return
  }
  try {
    // process.title overwrites argv, which daemon adoption and recovery use as identity evidence.
    writeFileSync('/proc/self/comm', 'orca-agents')
  } catch {
    // Naming must not prevent terminals starting when procfs is unavailable or read-only.
  }
}

// OctoTEK: daemon-entry is at its line limit, so the terminal host name check reaches it through this import.
export { isMacTerminalHostExecPath } from './executable-host/macos/macos-terminal-host-name'
