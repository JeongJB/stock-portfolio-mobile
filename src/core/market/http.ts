import { Capacitor, CapacitorHttp } from '@capacitor/core'

export interface HttpRequest {
  method: 'GET' | 'POST'
  url: string
  headers?: Record<string, string>
  params?: Record<string, string>
  body?: unknown
}

export interface HttpResponse {
  status: number
  data: unknown
}

export type HttpClient = (req: HttpRequest) => Promise<HttpResponse>

/**
 * Android 에서는 네이티브 HTTP(CapacitorHttp)로 보내 브라우저 CORS 제약 없이 KIS 를 직접 호출한다.
 * 웹 개발 모드에서는 fetch 를 쓰므로 KIS 호출은 CORS 로 막힐 수 있다 (시세 없이 화면 개발만 가능).
 */
export const defaultHttpClient: HttpClient = async (req) => {
  if (Capacitor.isNativePlatform()) {
    const res = await CapacitorHttp.request({
      method: req.method,
      url: req.url,
      headers: req.headers,
      params: req.params,
      data: req.body,
      connectTimeout: 10_000,
      readTimeout: 15_000,
    })
    let data: unknown = res.data
    if (typeof data === 'string') {
      try {
        data = JSON.parse(data)
      } catch {
        // JSON 이 아니면 문자열 그대로
      }
    }
    return { status: res.status, data }
  }

  const url = new URL(req.url)
  for (const [k, v] of Object.entries(req.params ?? {})) url.searchParams.set(k, v)
  const res = await fetch(url, {
    method: req.method,
    headers: req.headers,
    body: req.body === undefined ? undefined : JSON.stringify(req.body),
  })
  const text = await res.text()
  let data: unknown = text
  try {
    data = JSON.parse(text)
  } catch {
    // keep text
  }
  return { status: res.status, data }
}
