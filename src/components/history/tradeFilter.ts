import type { TradeSearchFilter } from '../../api/types'

export function isFilterEmpty(f: TradeSearchFilter): boolean {
  return !(f.types && f.types.length > 0) && !f.ticker && !f.from && !f.to && !f.text
}
