// OctoTEK: whether searches also ask Google Drive. Off until the person turns it on, because their
// search words then go to Google; kept per person and computer.
const keyOf = (userId: string): string => `octotek.knowledge.driveLiveSearch.${userId}`

export function readDriveLiveSearch(userId: string): boolean {
  try {
    return window.localStorage.getItem(keyOf(userId)) === 'on'
  } catch {
    return false
  }
}

export function saveDriveLiveSearch(userId: string, on: boolean): void {
  try {
    window.localStorage.setItem(keyOf(userId), on ? 'on' : 'off')
  } catch {
    // Without storage the choice lasts until the page closes.
  }
}
