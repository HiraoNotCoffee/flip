// 三麻 点数管理 → 麻雀収支計算 への受け渡し。
// 点数管理で「記録」を押すとここに積み、収支計算を開いたときに表へ1行ずつ足して消す。

const INBOX_KEY = 'mahjong-sheet-inbox'

export interface LedgerEntry {
  /** 名前（収支計算の列と名前で合わせる） */
  names: string[]
  /** 1000点単位の ±（例: +12.5） */
  scores: number[]
  at: number
}

function read(): LedgerEntry[] {
  try {
    const raw = localStorage.getItem(INBOX_KEY)
    const list = raw ? (JSON.parse(raw) as unknown) : []
    return Array.isArray(list) ? (list as LedgerEntry[]) : []
  } catch {
    return []
  }
}

export function pushLedgerEntry(entry: Omit<LedgerEntry, 'at'>) {
  try {
    localStorage.setItem(INBOX_KEY, JSON.stringify([...read(), { ...entry, at: Date.now() }]))
  } catch {
    // ignore
  }
}

/** 積まれている分を取り出して空にする */
export function takeLedgerEntries(): LedgerEntry[] {
  const list = read()
  if (list.length > 0) {
    try {
      localStorage.removeItem(INBOX_KEY)
    } catch {
      // ignore
    }
  }
  return list
}
