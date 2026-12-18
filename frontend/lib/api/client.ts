export const BACKEND_UNAVAILABLE_MESSAGE =
  'Couldn’t reach the market data service. Check your connection and try again.'

export async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response
  let data
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(30000), ...init })
    data = await response.json()
  } catch (error) {
    if (error instanceof Error && error.name === 'TimeoutError') {
      throw new Error('The request timed out. Please try again.')
    }
    throw new Error(BACKEND_UNAVAILABLE_MESSAGE)
  }
  if (!response.ok || !data || data.error) {
    const message = data?.error || data?.detail
    throw new Error(typeof message === 'string' ? message : 'Couldn’t load the requested data.')
  }
  return data as T
}

export const swrFetcher = <T>(url: string) => apiFetch<T>(url)
