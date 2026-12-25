/** Every refusal the service gives, with the HTTP status it travels as. */
export const KB_ERROR_STATUS = {
  not_signed_in: 401,
  org_not_found: 404,
  item_not_found: 404,
  sign_in_not_found: 404,
  version_not_found: 404,
  member_not_found: 404,
  grant_not_found: 404,
  group_not_found: 404,
  import_not_found: 404,
  forbidden: 403,
  org_suspended: 403,
  outside_off: 403,
  outside_blocked: 403,
  app_not_allowed: 403,
  connection_ended: 403,
  personal_org: 409,
  invalid_request: 400,
  not_a_folder: 400,
  unsupported_type: 415,
  file_too_large: 413,
  upload_mismatch: 400,
  name_taken: 409,
  duplicate_file: 409,
  too_deep: 409,
  parent_trashed: 409,
  not_in_trash: 409,
  last_manager: 409,
  limit_reached: 409,
  too_many_entries: 400,
  storage_limit: 402,
  document_limit: 402,
  rate_limited: 429,
  daily_limit: 429,
  search_unavailable: 503,
  not_ready: 409
} as const

export type KbErrorCode = keyof typeof KB_ERROR_STATUS

export class KbError extends Error {
  constructor(readonly code: KbErrorCode) {
    super(code)
  }
}

export const isKbErrorCode = (value: unknown): value is KbErrorCode =>
  typeof value === 'string' && Object.hasOwn(KB_ERROR_STATUS, value)

/** Supabase answered in a way that is not a refusal: an outage or a bug, never the caller's fault. */
export class UpstreamError extends Error {
  constructor(
    readonly status: number,
    readonly code?: string
  ) {
    super(`upstream_${status}${code ? `_${code}` : ''}`)
  }
}
