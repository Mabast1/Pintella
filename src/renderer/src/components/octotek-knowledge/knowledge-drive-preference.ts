// OctoTEK: whether searches also ask Google Drive. Off until the person turns it on, because their
// search words then go to Google; kept per computer, like the Google sign-in it uses.
const KEY = 'octotek.knowledge.driveLiveSearch'

export function readDriveLiveSearch(): boolean {
  try {
    return window.localStorage.getItem(KEY) === 'on'
  } catch {
    return false
  }
}

export function saveDriveLiveSearch(on: boolean): void {
  try {
    window.localStorage.setItem(KEY, on ? 'on' : 'off')
  } catch {
    // Without storage the choice lasts until the page closes.
  }
}
