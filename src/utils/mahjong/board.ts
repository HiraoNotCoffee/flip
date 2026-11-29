import { SANMA_TABLE } from './sanma'

// 麻雀点数管理（卓に置きっぱなしにする点棒の代わり）の計算。3人打ちと4人打ち。
// 席の番号は反時計回りに打つ順。3人: 0=手前 1=右 2=左、4人: 0=手前 1=右 2=向こう 3=左。

export const WINDS = ['東', '南', '西', '北'] as const

/** 人数ごとのルール（三麻は身内ルール、四麻は普通のルール） */
export function modeRules(players: number) {
  return players === 3
    ? {
        /** 1本場につき、ロンで放銃者が払う点 */
        honbaRon: 1000,
        /** 1本場につき、ツモで払う人それぞれが払う点 */
        honbaTsumo: 1000,
        startPoints: 35000,
      }
    : { honbaRon: 300, honbaTsumo: 100, startPoints: 25000 }
}

/** 人数（席の数） */
export function playersOf(state: BoardState): number {
  return state.points.length
}

export interface BoardState {
  names: string[]
  points: number[]
  startPoints: number
  /** 今の親の席 */
  dealer: number
  /** 場風 0=東 1=南 2=西 3=北 */
  roundWind: number
  /** 何局目（1〜人数） */
  kyoku: number
  honba: number
  /** 供託のリーチ棒の本数 */
  kyotaku: number
  /** この局のリーチ 0=なし 1=リーチ 2=オープンリーチ */
  riichi: number[]
  /** この半荘を収支計算に記録したか */
  recorded?: boolean
  /** 起家（東1局の親）の席。同点の順位は起家から近い順 */
  chiicha?: number
}

const fill = <T,>(n: number, v: T) => Array.from({ length: n }, () => v)

export function newBoard(
  startPoints = 35000,
  names: string[] = fill(3, ''),
  players = names.length,
): BoardState {
  return {
    names: Array.from({ length: players }, (_, i) => names[i] ?? ''),
    points: fill(players, startPoints),
    startPoints,
    dealer: 0,
    roundWind: 0,
    kyoku: 1,
    honba: 0,
    kyotaku: 0,
    riichi: fill(players, 0),
  }
}

/** 東1局の始まり（まだ点数が動いていない）か。このときだけ親を選び直せる */
export function isFreshStart(state: BoardState): boolean {
  return (
    state.roundWind === 0 &&
    state.kyoku === 1 &&
    state.honba === 0 &&
    state.kyotaku === 0 &&
    state.points.every(p => p === state.startPoints)
  )
}

/** 東1局の親（起家）を決める */
export function chooseFirstDealer(state: BoardState, seat: number): BoardState {
  return { ...state, dealer: seat, chiicha: seat }
}

/** その席の自風（0=東 1=南 2=西） */
export function seatWind(state: BoardState, seat: number): number {
  const n = playersOf(state)
  return (seat - state.dealer + n) % n
}

export function roundLabel(state: BoardState): string {
  return `${WINDS[state.roundWind]}${state.kyoku}局`
}

/** 親が続く（連荘）か、次の局に進むか。リーチはどちらでも解く */
function finishHand(state: BoardState, dealerKeeps: boolean, honbaUp: boolean): BoardState {
  const n = playersOf(state)
  const riichi = fill(n, 0)
  if (dealerKeeps) return { ...state, riichi, honba: state.honba + 1 }
  let kyoku = state.kyoku + 1
  let roundWind = state.roundWind
  if (kyoku > n) {
    kyoku = 1
    roundWind = (roundWind + 1) % 4
  }
  return {
    ...state,
    riichi,
    dealer: (state.dealer + 1) % n,
    kyoku,
    roundWind,
    honba: honbaUp ? state.honba + 1 : 0,
  }
}

/**
 * リーチ → オープンリーチ → 取り消し、の順に切り替える。
 * リーチは棒 1本（1000点）、オープンリーチは 2本（2000点）。riichi の値がそのまま本数
 */
export function toggleRiichi(state: BoardState, seat: number): BoardState {
  const now = state.riichi[seat]
  const next = (now + 1) % 3
  const sticks = next - now
  return {
    ...state,
    riichi: state.riichi.map((r, i) => (i === seat ? next : r)),
    points: state.points.map((p, i) => (i === seat ? p - sticks * 1000 : p)),
    kyotaku: Math.max(0, state.kyotaku + sticks),
  }
}

/** ロン。amount は本場を含まない点数（例: 8000）。本場は 1本につき 1000 */
export function applyRon(state: BoardState, winner: number, loser: number, amount: number): BoardState {
  const pay = amount + state.honba * modeRules(playersOf(state)).honbaRon
  const points = state.points.map((p, i) =>
    i === winner ? p + pay + state.kyotaku * 1000 : i === loser ? p - pay : p,
  )
  return finishHand({ ...state, points, kyotaku: 0 }, winner === state.dealer, false)
}

/**
 * ツモ。本場を含まない払い。本場は払う人ごとに 1本につき 1000。
 * 子のツモ: fromChild=もう1人の子の払い, fromDealer=親の払い。親のツモ: fromChild=1人の払い（オール）
 */
export function applyTsumo(
  state: BoardState,
  winner: number,
  fromChild: number,
  fromDealer: number,
): BoardState {
  const dealerWins = winner === state.dealer
  let total = 0
  const points = state.points.map((p, i) => {
    if (i === winner) return p
    const pay =
      (dealerWins || i !== state.dealer ? fromChild : fromDealer) + state.honba * modeRules(playersOf(state)).honbaTsumo
    total += pay
    return p - pay
  })
  points[winner] += total + state.kyotaku * 1000
  return finishHand({ ...state, points, kyotaku: 0 }, dealerWins, false)
}

/**
 * 流局のノーテン罰符で、各自の点数の増減。
 * 3人: ノーテンの人がテンパイの人それぞれに 1000点ずつ。4人: 合計 3000点をテンパイの人で分ける。
 */
export function notenDeltas(players: number, tenpai: boolean[]): number[] {
  const t = tenpai.filter(Boolean).length
  if (t === 0 || t === players) return fill(players, 0)
  if (players === 3) return tenpai.map(x => (x ? (players - t) * 1000 : -t * 1000))
  return tenpai.map(x => (x ? 3000 / t : -3000 / (players - t)))
}

/** 流局。ノーテン罰符を払い、親がテンパイなら連荘 */
export function applyDraw(state: BoardState, tenpai: boolean[]): BoardState {
  const d = notenDeltas(playersOf(state), tenpai)
  const points = state.points.map((p, i) => p + d[i])
  return finishHand({ ...state, points }, tenpai[state.dealer], true)
}

/**
 * チョンボで各自が受け取る点。
 * 3人: 親でも子でも、ほかの2人に 4000点ずつ。4人: 満貫払い（子は親に4000・子に2000、親は3人に4000ずつ）
 */
export function chomboGains(state: BoardState, seat: number): number[] {
  const n = playersOf(state)
  return state.points.map((_, i) => {
    if (i === seat) return 0
    if (n === 3) return 4000
    return seat === state.dealer || i === state.dealer ? 4000 : 2000
  })
}

/**
 * チョンボ。決まった点を払い、同じ局をやり直す（本場も親もそのまま）。
 * この局に出したリーチ棒は本人に戻す。
 */
export function applyChombo(state: BoardState, seat: number): BoardState {
  // この局のリーチ棒を本人に戻す（オープンリーチは 2本）
  const points = state.points.map((p, i) => p + state.riichi[i] * 1000)
  const backs = state.riichi.reduce((a, b) => a + b, 0)
  const gains = chomboGains(state, seat)
  gains.forEach((g, i) => {
    points[i] += g
    points[seat] -= g
  })
  return { ...state, points, kyotaku: Math.max(0, state.kyotaku - backs), riichi: fill(playersOf(state), 0) }
}

/** 途中流局（九種九牌など）。親はそのままで本場を積む。リーチ棒は供託に残す */
export function applyAbortiveDraw(state: BoardState): BoardState {
  return finishHand(state, true, true)
}

/** 点数の表示（35000 → "35,000"） */
export function formatPoints(n: number): string {
  return n.toLocaleString('ja-JP')
}

/** 点数を手で直す */
export function adjustPoints(state: BoardState, seat: number, delta: number): BoardState {
  return { ...state, points: state.points.map((p, i) => (i === seat ? p + delta : p)) }
}

// -------------------------------------------------- 半荘の結果（収支計算へ記録する）

export interface ScoreRules {
  /** 返し点（例: 40000）。持ち点との差 × 3人分がオカでトップに付く */
  returnPoints: number
  /** 順位ウマ（1000点単位。1位から順に）。三麻は2着が返し点以上のとき */
  uma: number[]
  /** 三麻: 2着が返し点に届かなかったときのウマ。無ければ uma を使う */
  umaSunk?: number[]
}

/** 2着が返し点以上か（ちょうど返し点も含む） */
export function secondFloats(state: BoardState, rules: ScoreRules): boolean {
  const sorted = [...state.points].sort((a, b) => b - a)
  return sorted[1] >= rules.returnPoints
}

export interface FinalResult {
  /** 各席の順位（0=トップ） */
  ranks: number[]
  /** 各席のスコア（1000点単位、0.1 刻み）。合計は 0 */
  scores: number[]
  /** 供託を足したあとの点数 */
  points: number[]
}

/**
 * 半荘の結果。供託が残っていればトップに付ける。同点は起家に近い人が上。
 * スコア = (点数 − 返し点) / 1000 + ウマ、トップにはオカ (返し点 − 持ち点) × 人数 / 1000。
 * ウマは2着が返し点以上なら uma、届かなければ umaSunk
 */
export function finalResult(state: BoardState, rules: ScoreRules): FinalResult {
  const n = playersOf(state)
  const fromChiicha = (seat: number) => (seat - (state.chiicha ?? 0) + n) % n
  const order = Array.from({ length: n }, (_, i) => i).sort(
    (a, b) => state.points[b] - state.points[a] || fromChiicha(a) - fromChiicha(b),
  )
  const ranks = fill(n, 0)
  order.forEach((seat, rank) => (ranks[seat] = rank))
  const points = state.points.map((p, i) => (ranks[i] === 0 ? p + state.kyotaku * 1000 : p))
  const oka = ((rules.returnPoints - state.startPoints) * n) / 1000
  const uma = rules.umaSunk && !secondFloats(state, rules) ? rules.umaSunk : rules.uma
  // 0.1 刻みの整数で計算して、小数の誤差を出さない
  const tenths = points.map(
    (p, i) =>
      Math.round((p - rules.returnPoints) / 100) +
      Math.round((uma[ranks[i]] ?? 0) * 10) +
      (ranks[i] === 0 ? Math.round(oka * 10) : 0),
  )
  return { ranks, scores: tenths.map(t => t / 10), points }
}

// -------------------------------------------------- ダブロン・責任払い・終局

/**
 * ダブロン（1人の放銃で2人がロン）。点数はそれぞれ払う。
 * 本場と供託は、放銃者から見て下家側の近い人（上家取り）が受け取る。親が和了っていれば連荘。
 */
export function applyDoubleRon(
  state: BoardState,
  loser: number,
  wins: { winner: number; amount: number }[],
): BoardState {
  const n = playersOf(state)
  const honbaRon = modeRules(n).honbaRon
  const near = wins
    .map(w => w.winner)
    .sort((a, b) => ((a - loser + n) % n) - ((b - loser + n) % n))[0]
  const points = [...state.points]
  for (const { winner, amount } of wins) {
    const pay = amount + (winner === near ? state.honba * honbaRon : 0)
    points[winner] += pay + (winner === near ? state.kyotaku * 1000 : 0)
    points[loser] -= pay
  }
  const dealerWon = wins.some(w => w.winner === state.dealer)
  return finishHand({ ...state, points, kyotaku: 0 }, dealerWon, false)
}

/**
 * 責任払い（パオ）のロン。点数は放銃者と責任者で半分ずつ（100点単位で切り上げは放銃者）、本場は放銃者。
 * 責任者が放銃者なら普通のロンと同じ。
 */
export function applyRonPao(
  state: BoardState,
  winner: number,
  loser: number,
  amount: number,
  pao: number,
): BoardState {
  if (pao === loser) return applyRon(state, winner, loser, amount)
  const paoPart = Math.floor(amount / 2 / 100) * 100
  const loserPart = amount - paoPart + state.honba * modeRules(playersOf(state)).honbaRon
  const points = state.points.map((p, i) => {
    if (i === winner) return p + paoPart + loserPart + state.kyotaku * 1000
    if (i === loser) return p - loserPart
    if (i === pao) return p - paoPart
    return p
  })
  return finishHand({ ...state, points, kyotaku: 0 }, winner === state.dealer, false)
}

/** 責任払い（パオ）のツモ。ツモの合計と本場を全部、責任者が1人で払う */
export function applyTsumoPao(state: BoardState, winner: number, total: number, pao: number): BoardState {
  const n = playersOf(state)
  const pay = total + state.honba * modeRules(n).honbaTsumo * (n - 1)
  const points = state.points.map((p, i) =>
    i === winner ? p + pay + state.kyotaku * 1000 : i === pao ? p - pay : p,
  )
  return finishHand({ ...state, points, kyotaku: 0 }, winner === state.dealer, false)
}

export type GameOver = { kind: 'bust'; seats: number[] } | { kind: 'reached'; seat: number } | null

/**
 * 終局か（西入あり）。
 * 誰かが飛んだ（0点未満）ら終局。南3局が終わって西場に入った時点、または西場以降の局が終わったときに、
 * 誰かが返し点以上なら終局（誰も届いていなければ続ける）。
 */
export function gameOver(state: BoardState, returnPoints: number): GameOver {
  const bust = state.points.flatMap((p, i) => (p < 0 ? [i] : []))
  if (bust.length > 0) return { kind: 'bust', seats: bust }
  if (state.roundWind >= 2) {
    const top = state.points.indexOf(Math.max(...state.points))
    if (state.points[top] >= returnPoints) return { kind: 'reached', seat: top }
  }
  return null
}

// -------------------------------------------------- 流し満貫

export type NagashiLevel = 'mangan' | 'baiman'

/**
 * 流し満貫（倍満にするルールもある）で、達成した人が受け取るツモの払い。
 * 子なら [子1人の払い, 親の払い]、親なら [1人の払い, 同じ]。本場は付けない。
 */
export function nagashiPay(players: number, isDealer: boolean, level: NagashiLevel): [number, number] {
  if (players === 3) {
    const row = SANMA_TABLE.find(r => r.label === (level === 'mangan' ? '満貫' : '倍満'))!
    return isDealer ? [row.dealer.tsumo, row.dealer.tsumo] : row.child.tsumo
  }
  const base = level === 'mangan' ? 2000 : 4000
  return isDealer ? [base * 2, base * 2] : [base, base * 2]
}

/**
 * 流し満貫のある流局。達成した人がツモと同じ払いを受け取り、ノーテン罰符は無し。
 * 流局なので、親はテンパイなら続き、本場を積む。供託はそのまま残る。
 */
export function applyNagashi(
  state: BoardState,
  seats: number[],
  level: NagashiLevel,
  tenpai: boolean[],
): BoardState {
  const points = [...state.points]
  const n = playersOf(state)
  for (const seat of seats) {
    const [fromChild, fromDealer] = nagashiPay(n, seat === state.dealer, level)
    for (let i = 0; i < n; i++) {
      if (i === seat) continue
      const pay = seat === state.dealer || i !== state.dealer ? fromChild : fromDealer
      points[i] -= pay
      points[seat] += pay
    }
  }
  return finishHand({ ...state, points }, tenpai[state.dealer], true)
}
