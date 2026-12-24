export type WorkspacesFetch = (url: string, init: RequestInit) => Promise<Response>

export class WorkspacesRequestError extends Error {
  constructor(readonly statusCode: number) {
    super(`octotek_workspaces_failed_${statusCode}`)
    this.name = 'WorkspacesRequestError'
  }
}

const TIMEOUT_MS = 20_000

export function workspacesEndpoint(apiBaseUrl: string): string {
  return new URL('/v1/orgs', `${apiBaseUrl}/`).toString()
}

/** The signed-in person's workspaces as the service sent them; the caller validates each row. */
export async function downloadWorkspaces(
  fetchImpl: WorkspacesFetch,
  apiBaseUrl: string,
  accessToken: string
): Promise<unknown> {
  const response = await fetchImpl(workspacesEndpoint(apiBaseUrl), {
    method: 'GET',
    headers: { authorization: `Bearer ${accessToken}` },
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT_MS)
  })
  if (!response.ok) {
    throw new WorkspacesRequestError(response.status)
  }
  const body: unknown = await response.json()
  if (typeof body !== 'object' || body === null || !('organizations' in body)) {
    throw new WorkspacesRequestError(502)
  }
  return body.organizations
}
