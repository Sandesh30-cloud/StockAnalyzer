import type { SWRConfiguration } from 'swr'

export const BACKEND_UNAVAILABLE_MESSAGE =
  'Couldn’t reach the market data service. Check your connection and try again.'

export async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response | undefined
  let data
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(30000), ...init })
    data = await response.json()
  } catch (error) {
    if (error instanceof Error && error.name === 'TimeoutError') {
      throw new Error('The request timed out. Please try again.')
    }
    throw Object.assign(new Error(BACKEND_UNAVAILABLE_MESSAGE), { status: response?.status })
  }
  if (!response.ok || !data || data.error) {
    const message = data?.error || data?.detail
    throw Object.assign(new Error(typeof message === 'string' ? message : 'Couldn’t load the requested data.'), {
      status: response.status,
    })
  }
  return data as T
}

export const swrFetcher = <T>(url: string) => apiFetch<T>(url)

// SWR stops interval polling while a key has an error. Keep recovering visible
// feeds after transient failures, but wait for user input on invalid requests.
export const marketPolling = {
  revalidateOnFocus: true,
  revalidateOnReconnect: true,
  onErrorRetry(error, _key, config, revalidate, options) {
    const status = error?.status
    if (status >= 400 && status < 500 && status !== 408 && status !== 429) return
    const delay = status === 429 ? 120_000 : Math.min(120_000, 30_000 * options.retryCount)
    setTimeout(() => {
      if (config.isVisible() && config.isOnline()) void revalidate(options)
    }, delay)
  },
} satisfies SWRConfiguration
