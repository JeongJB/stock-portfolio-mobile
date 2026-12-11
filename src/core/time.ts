// KST(Asia/Seoul, UTC+9, DST 없음) 기준 시각 헬퍼. 한국은 서머타임이 없어 고정 오프셋으로 충분하다.

const KST_OFFSET_MS = 9 * 60 * 60 * 1000

function pad(n: number, width = 2): string {
  return String(n).padStart(width, '0')
}

/** UTC epoch → KST 벽시계 성분. */
export function kstParts(epochMs: number) {
  const d = new Date(epochMs + KST_OFFSET_MS)
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    second: d.getUTCSeconds(),
    millis: d.getUTCMilliseconds(),
    /** 0=일 ... 6=토 */
    dayOfWeek: d.getUTCDay(),
  }
}

/** KST 날짜 yyyy-MM-dd */
export function kstDate(epochMs: number): string {
  const p = kstParts(epochMs)
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`
}

/** OffsetDateTime(KST) 직렬화 형태: 2026-01-02T12:34:56.789+09:00 */
export function kstOffsetIso(epochMs: number): string {
  const p = kstParts(epochMs)
  return `${kstDate(epochMs)}T${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}.${pad(p.millis, 3)}+09:00`
}

/** 시세 캐시 슬롯 키: KST 10분 floor, yyyyMMddHHmm */
export function kstTenMinuteSlot(epochMs: number): string {
  const p = kstParts(epochMs)
  return `${p.year}${pad(p.month)}${pad(p.day)}${pad(p.hour)}${pad(Math.floor(p.minute / 10) * 10)}`
}

/** yyyy-MM-dd 에 일수 더하기 (달력 기준) */
export function addDays(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number)
  const t = Date.UTC(y, m - 1, d) + days * 86_400_000
  const dt = new Date(t)
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`
}
