export class RequestError extends Error {
  status: number
  unexpectedResponse: boolean

  constructor(status: number, message: string, unexpectedResponse = false) {
    super(message)
    this.status = status
    this.unexpectedResponse = unexpectedResponse
  }
}

type RequestOptions = { method?: string; body?: unknown; token?: string; signal?: AbortSignal; versionId?: string }

function apiFetch(path: string, options: RequestOptions) {
  const { method = 'GET', body, token, signal, versionId } = options
  const headers = new Headers()
  const form = body instanceof FormData
  if (body !== undefined && !form) headers.set('Content-Type', 'application/json')
  if (token !== undefined) headers.set('Authorization', 'Bearer ' + (token || 'invalid'))
  if (versionId) headers.set('X-Review-Version', versionId)
  return fetch('/api' + path, {
    method, headers, signal, credentials: 'same-origin',
    body: form ? body : body === undefined ? undefined : JSON.stringify(body),
  })
}

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const response = await apiFetch(path, options)
  if (response.status === 204) return undefined as T
  const data = await response.json().catch(() => null)
  if (!response.ok || data === null) {
    if (typeof data?.error === 'string' && data.error) throw new RequestError(response.status, data.error)
    if (import.meta.env.DEV && data === null && (response.ok || response.status >= 500)) {
      throw new RequestError(response.status, 'The local API is unavailable. Run npm run dev, or run npm run dev:api if Vite is already running.', true)
    }
    throw new RequestError(response.status, `The server returned an unexpected response (HTTP ${response.status}).`, true)
  }
  return data as T
}

export function errorMessage(error: unknown) {
  return error instanceof TypeError ? 'Could not reach the server. Check your connection and try again.'
    : error instanceof Error ? error.message : 'Something went wrong.'
}

export async function requestBlob(path: string, options: Pick<RequestOptions, 'signal' | 'token'>) {
  const response = await apiFetch(path, options)
  if (!response.ok) {
    const data = await response.json().catch(() => null)
    throw new RequestError(response.status, data?.error || 'The attachment is unavailable.')
  }
  if (!response.headers.get('content-disposition')?.startsWith('attachment')) {
    throw new RequestError(response.status, 'The attachment is unavailable.')
  }
  return response.blob()
}
