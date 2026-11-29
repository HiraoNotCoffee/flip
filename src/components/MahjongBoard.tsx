import { useEffect, useRef, useState } from 'react'
import { SANMA_TABLE } from '../utils/mahjong/sanma'
import {
  PLAYERS,
  WINDS,
  HONBA_POINTS,
  adjustPoints,
  applyAbortiveDraw,
  applyChombo,
  applyDoubleRon,
  applyRonPao,
  applyTsumoPao,
  gameOver,
  chooseFirstDealer,
  isFreshStart,
  CHOMBO_EACH,
  NOTEN_EACH,
  finalResult,
  secondFloats,
  formatPoints,
  applyDraw,
  applyRon,
  applyTsumo,
  newBoard,
  roundLabel,
  seatWind,
  toggleRiichi,
  type BoardState,
  type ScoreRules,
} from '../utils/mahjong/board'
import { usePastPlayers } from '../hooks/usePastPlayers'
import { PastPlayersBar } from './PastPlayers'
import { pushLedgerEntry } from '../utils/ledgerInbox'
import './MahjongBoard.css'

// 麻雀点数管理（3人打ち）: 卓の真ん中に置きっぱなしにして、点数・親・風を見る。
// 席は 0=手前 1=右 2=左。それぞれの人の向きに表示を回す。点数は点数表と同じ翻だけの表。

const STORAGE_KEY = 'mahjong-board-sanma'
const HISTORY_MAX = 100
const SEAT_POS = ['bottom', 'right', 'left'] as const
const SEAT_LABELS = ['手前', '右', '左']
const SEATS = [0, 1, 2]

// いつものルール: 40000返し、ウマ 10-20。
// 2着が返し点以上なら +20/+10/-30（3着が払う）、届かなければ 2着も 10 払って +30/-10/-20
const RULES_KEY = 'mahjong-board-rules-v3'
const DEFAULT_RETURN = 40000
const DEFAULT_UMA = [20, 10, -30]
const DEFAULT_UMA_SUNK = [30, -10, -20]
const UMA_PRESETS: { label: string; uma: number[]; umaSunk: number[] }[] = [
  { label: '10-20', uma: DEFAULT_UMA, umaSunk: DEFAULT_UMA_SUNK },
  { label: 'なし', uma: [0, 0, 0], umaSunk: [0, 0, 0] },
]

function loadRules(): ScoreRules {
  try {
    const r = JSON.parse(localStorage.getItem(RULES_KEY) ?? 'null') as ScoreRules | null
    if (
      r &&
      typeof r.returnPoints === 'number' &&
      Array.isArray(r.uma) &&
      r.uma.length === PLAYERS &&
      Array.isArray(r.umaSunk) &&
      r.umaSunk.length === PLAYERS
    )
      return r
  } catch {
    // ignore
  }
  return { returnPoints: DEFAULT_RETURN, uma: DEFAULT_UMA, umaSunk: DEFAULT_UMA_SUNK }
}

interface Saved {
  board: BoardState
  history: BoardState[]
}

function load(): Saved {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as Saved
      if (parsed.board?.points?.length === PLAYERS) {
        // 前の版はリーチを true/false で持っていた
        const fix = (b: BoardState): BoardState => ({ ...b, riichi: b.riichi.map(r => Number(r)) })
        return { board: fix(parsed.board), history: (parsed.history ?? []).map(fix) }
      }
    }
  } catch {
    // ignore
  }
  return { board: newBoard(), history: [] }
}

type Mode =
  | { kind: 'idle' }
  | { kind: 'pickWinner' }
  | { kind: 'pickDealer' }
  | { kind: 'pickHow'; winner: number }
  | { kind: 'pickLoser'; winner: number }
  | { kind: 'score'; winner: number; loser: number | null }
  | { kind: 'draw' }
  | { kind: 'settings' }
  | { kind: 'other' }
  | { kind: 'record' }

/** 開いている間は画面を消さない（タブを戻したら取り直す） */
function useWakeLock() {
  useEffect(() => {
    if (!('wakeLock' in navigator)) return
    let lock: WakeLockSentinel | null = null
    let alive = true
    const acquire = () => {
      if (document.visibilityState !== 'visible') return
      navigator.wakeLock
        .request('screen')
        .then(l => {
          if (alive) lock = l
          else void l.release()
        })
        .catch(() => {})
    }
    acquire()
    document.addEventListener('visibilitychange', acquire)
    return () => {
      alive = false
      document.removeEventListener('visibilitychange', acquire)
      void lock?.release()
    }
  }, [])
}

export function MahjongBoard({ onOpenLedger }: { onOpenLedger?: () => void }) {
  const [{ board, history }, setSaved] = useState<Saved>(load)
  const [mode, setMode] = useState<Mode>({ kind: 'idle' })
  // 点差を出している間は、各自の枠に「自分 − 相手」を出す
  const [showGap, setShowGap] = useState(false)
  useWakeLock()

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ board, history }))
    } catch {
      // ignore
    }
  }, [board, history])

  /** 元に戻せるように、変える前を履歴に積む */
  const commit = (next: BoardState) =>
    setSaved(prev => ({ board: next, history: [...prev.history, prev.board].slice(-HISTORY_MAX) }))
  const undo = () =>
    setSaved(prev =>
      prev.history.length === 0
        ? prev
        : { board: prev.history[prev.history.length - 1], history: prev.history.slice(0, -1) },
    )

  const nameOf = (seat: number) => board.names[seat].trim() || `${WINDS[seatWind(board, seat)]}家`

  const onSeatTap = (seat: number) => {
    if (mode.kind === 'pickDealer') {
      commit(chooseFirstDealer(board, seat))
      setMode({ kind: 'idle' })
    } else if (mode.kind === 'pickWinner') setMode({ kind: 'pickHow', winner: seat })
    else if (mode.kind === 'pickLoser' && seat !== mode.winner)
      setMode({ kind: 'score', winner: mode.winner, loser: seat })
  }

  // 終局の判定には返し点が要る（記録画面で変えた値をそのまま使うよう毎回読む）
  const rules = loadRules()
  const over = gameOver(board, rules.returnPoints)

  const picking = mode.kind === 'pickWinner' || mode.kind === 'pickLoser' || mode.kind === 'pickDealer'

  return (
    <div className="mjb">
      {SEAT_POS.map((pos, seat) => {
        const wind = seatWind(board, seat)
        const isDealer = seat === board.dealer
        const selectable =
          mode.kind === 'pickWinner' ||
          mode.kind === 'pickDealer' ||
          (mode.kind === 'pickLoser' && seat !== mode.winner)
        const isWinner = (mode.kind === 'pickLoser' || mode.kind === 'pickHow') && mode.winner === seat
        return (
          <div key={seat} className={`mjb-seat mjb-${pos}`}>
            <div
              className={`mjb-seat-inner ${isDealer ? 'dealer' : ''} ${selectable ? 'selectable' : ''} ${
                isWinner ? 'winner' : ''
              } ${picking && !selectable && !isWinner ? 'dim' : ''}`}
              onClick={() => onSeatTap(seat)}
            >
              <div className="mjb-seat-top">
                <span className={`mjb-wind ${isDealer ? 'dealer' : ''}`}>{WINDS[wind]}</span>
                {isDealer && <span className="mjb-oya">親</span>}
                <span className="mjb-name">{nameOf(seat)}</span>
              </div>
              <div className="mjb-points">{formatPoints(board.points[seat])}</div>
              {showGap ? (
                <div className="mjb-gaps">
                  {SEATS.filter(o => o !== seat).map(o => {
                    const gap = board.points[seat] - board.points[o]
                    return (
                      <span key={o} className="mjb-gap">
                        <span className="mjb-gap-name">
                          {WINDS[seatWind(board, o)]} {nameOf(o)}
                        </span>
                        <span className={gap > 0 ? 'plus' : gap < 0 ? 'minus' : ''}>{signed(gap)}</span>
                      </span>
                    )
                  })}
                </div>
              ) : (
              <div className="mjb-seat-bottom">
                <span className={`mjb-diff ${board.points[seat] - board.startPoints >= 0 ? 'plus' : 'minus'}`}>
                  {signed(board.points[seat] - board.startPoints)}
                </span>
                <button
                  className={`mjb-riichi ${board.riichi[seat] ? 'on' : ''} ${board.riichi[seat] === 2 ? 'double' : ''}`}
                  disabled={mode.kind !== 'idle'}
                  onClick={e => {
                    e.stopPropagation()
                    commit(toggleRiichi(board, seat))
                  }}
                >
                  {board.riichi[seat] === 0 ? (
                    'リーチ'
                  ) : (
                    <>
                      <span className="mjb-stick" />
                      {board.riichi[seat] === 2 && <span className="mjb-double">オープン</span>}
                    </>
                  )}
                </button>
              </div>
              )}
            </div>
          </div>
        )
      })}

      <div className="mjb-center">
        <div className="mjb-round">{roundLabel(board)}</div>
        <div className="mjb-counters">
          <span>{board.honba}本場</span>
          <span>供託 {board.kyotaku}</span>
        </div>
        {mode.kind === 'pickWinner' && <div className="mjb-prompt">和了った人をタップ</div>}
        {mode.kind === 'pickDealer' && <div className="mjb-prompt">親にする人をタップ</div>}
        {mode.kind === 'pickLoser' && <div className="mjb-prompt">振り込んだ人をタップ</div>}
        {mode.kind === 'pickHow' && (
          <div className="mjb-how">
            <div className="mjb-prompt">{nameOf(mode.winner)} の和了</div>
            <button className="mjb-btn primary" onClick={() => setMode({ kind: 'pickLoser', winner: mode.winner })}>
              ロン
            </button>
            <button className="mjb-btn primary" onClick={() => setMode({ kind: 'score', winner: mode.winner, loser: null })}>
              ツモ
            </button>
          </div>
        )}
        {mode.kind === 'idle' && over && !board.recorded && (
          <div className="mjb-over">
            <div className="mjb-over-title">終局</div>
            <div className="mjb-over-why">
              {over.kind === 'bust'
                ? `${over.seats.map(nameOf).join('・')} が飛びました`
                : `${nameOf(over.seat)} が ${formatPoints(rules.returnPoints)} 以上になりました`}
            </div>
            <button className="mjb-btn record" onClick={() => setMode({ kind: 'record' })}>
              記録する
            </button>
          </div>
        )}
        {mode.kind === 'idle' && isFreshStart(board) && (
          <button className="mjb-btn dealer-pick" onClick={() => setMode({ kind: 'pickDealer' })}>
            親を選ぶ（今は {board.names[board.dealer].trim() || SEAT_LABELS[board.dealer]}）
          </button>
        )}
        {mode.kind === 'idle' ? (
          <div className="mjb-actions">
            <button className="mjb-btn primary" onClick={() => setMode({ kind: 'pickWinner' })}>
              和了
            </button>
            <button className="mjb-btn" onClick={() => setMode({ kind: 'draw' })}>
              流局
            </button>
            <button className="mjb-btn" onClick={undo} disabled={history.length === 0}>
              戻す
            </button>
            <button className="mjb-btn" onClick={() => setMode({ kind: 'settings' })}>
              設定
            </button>
            <button className="mjb-btn" onClick={() => setMode({ kind: 'other' })}>
              その他
            </button>
            <button className={`mjb-btn ${showGap ? 'on' : ''}`} onClick={() => setShowGap(v => !v)}>
              {showGap ? '点差を消す' : '点差'}
            </button>
            <button
              className={`mjb-btn wide record ${board.recorded ? 'done' : ''}`}
              onClick={() => setMode({ kind: 'record' })}
            >
              {board.recorded ? '記録済み' : '記録'}
            </button>
          </div>
        ) : (
          (picking || mode.kind === 'pickHow') && (
            <button className="mjb-btn ghost" onClick={() => setMode({ kind: 'idle' })}>
              やめる
            </button>
          )
        )}
      </div>

      {mode.kind === 'score' && (
        <ScoreDialog
          board={board}
          winner={mode.winner}
          loser={mode.loser}
          nameOf={nameOf}
          onCancel={() => setMode({ kind: 'idle' })}
          onApply={next => {
            commit(next)
            setMode({ kind: 'idle' })
          }}
        />
      )}
      {mode.kind === 'draw' && (
        <DrawDialog
          board={board}
          nameOf={nameOf}
          onCancel={() => setMode({ kind: 'idle' })}
          onApply={tenpai => {
            commit(applyDraw(board, tenpai))
            setMode({ kind: 'idle' })
          }}
        />
      )}
      {mode.kind === 'other' && (
        <OtherDialog
          board={board}
          nameOf={nameOf}
          onCancel={() => setMode({ kind: 'idle' })}
          onApply={next => {
            commit(next)
            setMode({ kind: 'idle' })
          }}
        />
      )}
      {mode.kind === 'record' && (
        <RecordDialog
          board={board}
          nameOf={nameOf}
          onClose={() => setMode({ kind: 'idle' })}
          onChange={commit}
          onOpenLedger={onOpenLedger}
        />
      )}
      {mode.kind === 'settings' && (
        <SettingsDialog board={board} onClose={() => setMode({ kind: 'idle' })} onChange={commit} />
      )}
    </div>
  )
}

function signed(n: number) {
  return n > 0 ? `+${formatPoints(n)}` : formatPoints(n)
}

// -------------------------------------------------- 和了の点数
function ScoreDialog({
  board,
  winner,
  loser,
  nameOf,
  onCancel,
  onApply,
}: {
  board: BoardState
  winner: number
  loser: number | null
  nameOf: (seat: number) => string
  onCancel: () => void
  onApply: (next: BoardState) => void
}) {
  const ron = loser !== null
  // 3人打ちなので、和了者と放銃者以外はもう1人だけ
  const third = SEATS.find(s => s !== winner && s !== loser)!
  const [choice, setChoice] = useState<number | null>(null)
  const [double, setDouble] = useState(false)
  const [choice2, setChoice2] = useState<number | null>(null)
  const [pao, setPao] = useState<number | null>(null)

  const ronAmount = (seat: number, i: number) =>
    seat === board.dealer ? SANMA_TABLE[i].dealer.ron : SANMA_TABLE[i].child.ron
  const honbaText = (each: boolean) =>
    board.honba > 0 ? `（${board.honba}本場 ${each ? '各' : ''}+${formatPoints(board.honba * HONBA_POINTS)}）` : ''
  const kyotakuText = board.kyotaku > 0 ? `  供託 +${formatPoints(board.kyotaku * 1000)}` : ''

  let result: { next: BoardState; text: string } | null = null
  if (choice !== null) {
    const row = SANMA_TABLE[choice]
    const isDealer = winner === board.dealer
    if (ron && double) {
      if (choice2 !== null) {
        const a1 = ronAmount(winner, choice)
        const a2 = ronAmount(third, choice2)
        result = {
          next: applyDoubleRon(board, loser, [
            { winner, amount: a1 },
            { winner: third, amount: a2 },
          ]),
          text: `${nameOf(winner)} ${formatPoints(a1)} ／ ${nameOf(third)} ${formatPoints(a2)}`,
        }
      }
    } else if (ron) {
      const amount = ronAmount(winner, choice)
      result =
        pao !== null && pao !== loser
          ? {
              next: applyRonPao(board, winner, loser, amount, pao),
              text: `${formatPoints(amount)} を ${nameOf(loser)} と ${nameOf(pao)} で半分ずつ${honbaText(false)}${kyotakuText}`,
            }
          : {
              next: applyRon(board, winner, loser, amount),
              text: `${formatPoints(amount)}${honbaText(false)}${kyotakuText}`,
            }
    } else {
      const [c, d] = row.child.tsumo
      const total = isDealer ? row.dealer.tsumo * (PLAYERS - 1) : c + d
      if (pao !== null) {
        result = {
          next: applyTsumoPao(board, winner, total, pao),
          text: `${nameOf(pao)} が ${formatPoints(total)} を全部${honbaText(false)}${kyotakuText}`,
        }
      } else if (isDealer) {
        result = {
          next: applyTsumo(board, winner, row.dealer.tsumo, 0),
          text: `${formatPoints(row.dealer.tsumo)}オール${honbaText(true)}${kyotakuText}`,
        }
      } else {
        result = {
          next: applyTsumo(board, winner, c, d),
          text: `子 ${formatPoints(c)} / 親 ${formatPoints(d)}${honbaText(true)}${kyotakuText}`,
        }
      }
    }
  }

  const reminder = (seat: number) =>
    board.riichi[seat] > 0 && (
      <div className="mjb-reminder">
        {board.riichi[seat] === 2 ? 'オープンリーチ（2翻）' : 'リーチ（1翻）'}も翻に入れてください
      </div>
    )
  const hanGrid = (value: number | null, set: (i: number) => void) => (
    <div className="mjb-grid">
      {SANMA_TABLE.map((h, i) => (
        <button key={h.label} className={`mjb-pill ${value === i ? 'on' : ''}`} onClick={() => set(i)}>
          {h.label}
        </button>
      ))}
    </div>
  )
  // 責任払いの候補（和了者以外。ロンなら放銃者でない人）
  const paoCandidates = SEATS.filter(s => s !== winner && (!ron || s !== loser))

  return (
    <div className="mjb-overlay" onClick={onCancel}>
      <div className="mjb-dialog" onClick={e => e.stopPropagation()}>
        <div className="mjb-dialog-title">
          {nameOf(winner)}
          {winner === board.dealer && <span className="mjb-oya small">親</span>}
          {ron ? ` ← ${nameOf(loser)} からロン` : ' のツモ'}
        </div>
        {reminder(winner)}
        {hanGrid(choice, setChoice)}

        {ron && (
          <button
            className={`mjb-pill wide ${double ? 'on' : ''}`}
            onClick={() => {
              setDouble(v => !v)
              setPao(null)
            }}
          >
            ダブロン（{nameOf(third)} もロン）
          </button>
        )}
        {ron && double && (
          <>
            <div className="mjb-dialog-sub">
              {nameOf(third)}
              {third === board.dealer && <span className="mjb-oya small">親</span>} の翻
            </div>
            {reminder(third)}
            {hanGrid(choice2, setChoice2)}
            <p className="mjb-note">本場と供託は {nameOf(loser)} から近い人（上家取り）が受け取ります。</p>
          </>
        )}

        {!double && (
          <>
            <div className="mjb-dialog-sub">責任払い（パオ）</div>
            <div className="mjb-row">
              <button className={`mjb-pill ${pao === null ? 'on' : ''}`} onClick={() => setPao(null)}>
                なし
              </button>
              {paoCandidates.map(s => (
                <button key={s} className={`mjb-pill ${pao === s ? 'on' : ''}`} onClick={() => setPao(s)}>
                  {nameOf(s)}
                </button>
              ))}
            </div>
          </>
        )}

        <div className="mjb-result">
          {result ? result.text : double && choice !== null ? `${nameOf(third)} の翻を選んでください` : '翻を選んでください'}
        </div>
        <div className="mjb-dialog-actions">
          <button className="mjb-btn ghost" onClick={onCancel}>
            やめる
          </button>
          <button className="mjb-btn primary" disabled={!result} onClick={() => result && onApply(result.next)}>
            決定
          </button>
        </div>
      </div>
    </div>
  )
}

// -------------------------------------------------- 流局
function DrawDialog({
  board,
  nameOf,
  onCancel,
  onApply,
}: {
  board: BoardState
  nameOf: (seat: number) => string
  onCancel: () => void
  onApply: (tenpai: boolean[]) => void
}) {
  const [tenpai, setTenpai] = useState(SEATS.map(() => false))
  const n = tenpai.filter(Boolean).length
  return (
    <div className="mjb-overlay" onClick={onCancel}>
      <div className="mjb-dialog" onClick={e => e.stopPropagation()}>
        <div className="mjb-dialog-title">流局：テンパイの人を選ぶ</div>
        <div className="mjb-list">
          {SEATS.map(seat => (
            <button
              key={seat}
              className={`mjb-pill wide ${tenpai[seat] ? 'on' : ''}`}
              onClick={() => setTenpai(t => t.map((v, i) => (i === seat ? !v : v)))}
            >
              {WINDS[seatWind(board, seat)]} {nameOf(seat)} {tenpai[seat] ? 'テンパイ' : 'ノーテン'}
            </button>
          ))}
        </div>
        <div className="mjb-result">
          {n === 0 || n === PLAYERS ? '点数の移動なし' : `テンパイ +${formatPoints((PLAYERS - n) * NOTEN_EACH)}  ノーテン −${formatPoints(n * NOTEN_EACH)}`}
          {tenpai[board.dealer] ? '　親は続く' : '　親が流れる'}
        </div>
        <div className="mjb-dialog-actions">
          <button className="mjb-btn ghost" onClick={onCancel}>
            やめる
          </button>
          <button className="mjb-btn primary" onClick={() => onApply(tenpai)}>
            決定
          </button>
        </div>
      </div>
    </div>
  )
}

// -------------------------------------------------- チョンボ・途中流局
function OtherDialog({
  board,
  nameOf,
  onCancel,
  onApply,
}: {
  board: BoardState
  nameOf: (seat: number) => string
  onCancel: () => void
  onApply: (next: BoardState) => void
}) {
  const [chombo, setChombo] = useState<number | null>(null)
  const chomboText =
    chombo === null
      ? 'チョンボした人を選んでください'
      : `${nameOf(chombo)} が2人に ${formatPoints(CHOMBO_EACH)} ずつ払う`
  return (
    <div className="mjb-overlay" onClick={onCancel}>
      <div className="mjb-dialog" onClick={e => e.stopPropagation()}>
        <div className="mjb-dialog-title">チョンボ（2人に4,000ずつ）</div>
        <div className="mjb-list">
          {SEATS.map(seat => (
            <button
              key={seat}
              className={`mjb-pill wide ${chombo === seat ? 'on' : ''}`}
              onClick={() => setChombo(seat)}
            >
              {WINDS[seatWind(board, seat)]} {nameOf(seat)}
              {seat === board.dealer && <span className="mjb-oya small">親</span>}
            </button>
          ))}
        </div>
        <div className="mjb-result">{chomboText}</div>
        <p className="mjb-note">同じ局をやり直します（本場・親はそのまま）。この局のリーチ棒は本人に戻します。</p>
        <button
          className="mjb-btn danger"
          disabled={chombo === null}
          onClick={() => chombo !== null && onApply(applyChombo(board, chombo))}
        >
          チョンボで決定
        </button>

        <div className="mjb-dialog-title" style={{ marginTop: 8 }}>途中流局</div>
        <p className="mjb-note">九種九牌など。親はそのままで本場を積み、リーチ棒は供託に残します。</p>
        <button className="mjb-btn" onClick={() => onApply(applyAbortiveDraw(board))}>
          途中流局で決定
        </button>

        <div className="mjb-dialog-actions">
          <button className="mjb-btn ghost" onClick={onCancel}>
            やめる
          </button>
        </div>
      </div>
    </div>
  )
}

// -------------------------------------------------- 記録（収支計算へ）
function RecordDialog({
  board,
  nameOf,
  onClose,
  onChange,
  onOpenLedger,
}: {
  board: BoardState
  nameOf: (seat: number) => string
  onClose: () => void
  onChange: (next: BoardState) => void
  onOpenLedger?: () => void
}) {
  const [rules, setRules] = useState<ScoreRules>(loadRules)
  const [done, setDone] = useState(false)
  const result = finalResult(board, rules)
  const order = SEATS.slice().sort((a, b) => result.ranks[a] - result.ranks[b])
  const missingName = board.names.some(n => n.trim() === '')
  const umaSunk = rules.umaSunk ?? rules.uma
  const floats = secondFloats(board, rules)
  const umaOff = [rules.uma, umaSunk].some(u => u.reduce((a, b) => a + b, 0) !== 0)
  const umaRow = (key: 'uma' | 'umaSunk', values: number[], label: string, active: boolean) => (
    <div className={`mjb-uma-row ${active ? 'active' : ''}`}>
      <span className="mjb-uma-label">{label}</span>
      {values.map((v, i) => (
        <input
          key={i}
          className="mjb-num small"
          inputMode="text"
          value={v}
          onChange={e =>
            updateRules({
              ...rules,
              umaSunk,
              [key]: values.map((x, j) => (j === i ? Number(e.target.value) || 0 : x)),
            })
          }
        />
      ))}
    </div>
  )

  const updateRules = (next: ScoreRules) => {
    setRules(next)
    try {
      localStorage.setItem(RULES_KEY, JSON.stringify(next))
    } catch {
      // ignore
    }
  }

  const record = () => {
    pushLedgerEntry({ names: board.names.map(n => n.trim()), scores: result.scores })
    onChange({ ...board, recorded: true })
    setDone(true)
  }

  if (done) {
    return (
      <div className="mjb-overlay" onClick={onClose}>
        <div className="mjb-dialog" onClick={e => e.stopPropagation()}>
          <div className="mjb-dialog-title">収支計算に記録しました</div>
          <p className="mjb-note">麻雀収支計算を開くと、表のいちばん下に入ります。</p>
          <button
            className="mjb-btn primary"
            onClick={() => {
              onChange(newBoard(board.startPoints, board.names))
              onClose()
            }}
          >
            次の半荘を始める（東1局から）
          </button>
          {onOpenLedger && (
            <button className="mjb-btn" onClick={onOpenLedger}>
              麻雀収支計算を開く
            </button>
          )}
          <div className="mjb-dialog-actions">
            <button className="mjb-btn ghost" onClick={onClose}>
              閉じる
            </button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="mjb-overlay" onClick={onClose}>
      <div className="mjb-dialog" onClick={e => e.stopPropagation()}>
        <div className="mjb-dialog-title">この半荘を収支計算に記録</div>

        <table className="mjb-result-table">
          <tbody>
            {order.map(seat => {
              const sc = result.scores[seat]
              return (
                <tr key={seat}>
                  <td className="mjb-rank">{result.ranks[seat] + 1}位</td>
                  <td className="mjb-rname">{nameOf(seat)}</td>
                  <td className="mjb-rpoints">{formatPoints(result.points[seat])}</td>
                  <td className={`mjb-rscore ${sc > 0 ? 'plus' : sc < 0 ? 'minus' : ''}`}>
                    {sc > 0 ? '+' : ''}
                    {sc.toFixed(1)}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {board.kyotaku > 0 && <p className="mjb-note">残っている供託 {board.kyotaku}本はトップに付けました。</p>}

        <div className="mjb-dialog-sub">返し点（持ち点 {formatPoints(board.startPoints)}）</div>
        <div className="mjb-row">
          {[board.startPoints, board.startPoints + 5000, board.startPoints + 10000].map(p => (
            <button
              key={p}
              className={`mjb-pill ${rules.returnPoints === p ? 'on' : ''}`}
              onClick={() => updateRules({ ...rules, returnPoints: p })}
            >
              {formatPoints(p)}
            </button>
          ))}
          <input
            className="mjb-num"
            inputMode="numeric"
            value={rules.returnPoints}
            onChange={e =>
              updateRules({ ...rules, returnPoints: Math.max(0, Math.round(Number(e.target.value) || 0)) })
            }
          />
        </div>

        <div className="mjb-dialog-sub">ウマ（1000点単位：1位 / 2位 / 3位）</div>
        <div className="mjb-row">
          {UMA_PRESETS.map(p => (
            <button
              key={p.label}
              className={`mjb-pill ${
                rules.uma.join() === p.uma.join() && umaSunk.join() === p.umaSunk.join() ? 'on' : ''
              }`}
              onClick={() => updateRules({ ...rules, uma: p.uma, umaSunk: p.umaSunk })}
            >
              {p.label}
            </button>
          ))}
        </div>
        {umaRow('uma', rules.uma, `2着が${formatPoints(rules.returnPoints)}以上`, floats)}
        {umaRow('umaSunk', umaSunk, `2着が${formatPoints(rules.returnPoints)}未満`, !floats)}
        {umaOff && <p className="mjb-warn">ウマの合計が 0 になっていない行があります。</p>}
        {missingName && (
          <p className="mjb-warn">設定で3人の名前を入れてください。収支計算の列とは名前で合わせます。</p>
        )}
        {board.recorded && <p className="mjb-warn">この半荘はもう記録しています。もう一度記録すると2行入ります。</p>}

        <div className="mjb-dialog-actions">
          <button className="mjb-btn ghost" onClick={onClose}>
            やめる
          </button>
          <button className="mjb-btn primary" disabled={missingName} onClick={record}>
            記録する
          </button>
        </div>
      </div>
    </div>
  )
}

// -------------------------------------------------- 設定
function SettingsDialog({
  board,
  onClose,
  onChange,
}: {
  board: BoardState
  onClose: () => void
  onChange: (next: BoardState) => void
}) {
  // 名前を打つたびに履歴に積まないよう、名前は閉じるときにまとめて反映する
  const [names, setNames] = useState(board.names)
  const [start, setStart] = useState(board.startPoints)
  const [confirmReset, setConfirmReset] = useState(false)
  const [adjust, setAdjust] = useState<string[]>(SEATS.map(() => ''))
  const past = usePastPlayers('mahjong-sheet-past-players', board.names)
  const activeCol = useRef<number | null>(null)

  const close = () => {
    if (names.some((n, i) => n !== board.names[i])) onChange({ ...board, names })
    past.remember(names)
    onClose()
  }
  const set = (patch: Partial<BoardState>) => onChange({ ...board, names, ...patch })

  const pick = (name: string) => {
    const target = activeCol.current ?? names.findIndex(n => n.trim() === '')
    if (target < 0) return
    setNames(ns => ns.map((n, i) => (i === target ? name : n)))
    activeCol.current = null
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  }

  return (
    <div className="mjb-overlay" onClick={close}>
      <div className="mjb-dialog settings" onClick={e => e.stopPropagation()}>
        <div className="mjb-dialog-title">設定</div>

        <div className="mjb-dialog-sub">名前（手前 → 右 → 左 の順に打つ）・点数の手直し</div>
        <PastPlayersBar list={past.list} used={names} onPick={pick} onForget={past.forget} />
        <div className="mjb-names">
          {SEAT_LABELS.map((label, i) => (
            <label key={i} className="mjb-name-row">
              <span className="mjb-name-label">{label}</span>
              <input
                value={names[i]}
                placeholder={`${WINDS[seatWind(board, i)]}家`}
                maxLength={12}
                onFocus={() => (activeCol.current = i)}
                onBlur={() => {
                  window.setTimeout(() => {
                    if (activeCol.current === i) activeCol.current = null
                  }, 300)
                }}
                onChange={e => setNames(ns => ns.map((n, j) => (j === i ? e.target.value : n)))}
              />
              <input
                className="mjb-adjust"
                inputMode="text"
                placeholder="±点"
                value={adjust[i]}
                onChange={e => setAdjust(a => a.map((v, j) => (j === i ? e.target.value : v)))}
              />
              <button
                className="mjb-btn small"
                disabled={!Number(adjust[i])}
                onClick={() => {
                  onChange(adjustPoints({ ...board, names }, i, Math.round(Number(adjust[i]))))
                  setAdjust(a => a.map((v, j) => (j === i ? '' : v)))
                }}
              >
                足す
              </button>
            </label>
          ))}
        </div>

        <div className="mjb-dialog-sub">局</div>
        <div className="mjb-row">
          <select value={board.roundWind} onChange={e => set({ roundWind: Number(e.target.value) })}>
            {WINDS.map((w, i) => (
              <option key={w} value={i}>
                {w}場
              </option>
            ))}
          </select>
          <select value={board.kyoku} onChange={e => set({ kyoku: Number(e.target.value) })}>
            {[1, 2, 3].map(k => (
              <option key={k} value={k}>
                {k}局
              </option>
            ))}
          </select>
          <select value={board.dealer} onChange={e => set({ dealer: Number(e.target.value) })}>
            {SEAT_LABELS.map((l, i) => (
              <option key={i} value={i}>
                親：{names[i].trim() || l}
              </option>
            ))}
          </select>
        </div>
        <div className="mjb-row">
          <span className="mjb-row-label">本場</span>
          <button className="mjb-btn small" onClick={() => set({ honba: Math.max(0, board.honba - 1) })}>
            −
          </button>
          <span className="mjb-row-value">{board.honba}</span>
          <button className="mjb-btn small" onClick={() => set({ honba: board.honba + 1 })}>
            ＋
          </button>
          <span className="mjb-row-label">供託</span>
          <button className="mjb-btn small" onClick={() => set({ kyotaku: Math.max(0, board.kyotaku - 1) })}>
            −
          </button>
          <span className="mjb-row-value">{board.kyotaku}</span>
          <button className="mjb-btn small" onClick={() => set({ kyotaku: board.kyotaku + 1 })}>
            ＋
          </button>
        </div>

        <div className="mjb-dialog-sub">新しく始める</div>
        <div className="mjb-row">
          <span className="mjb-row-label">持ち点</span>
          <select value={start} onChange={e => setStart(Number(e.target.value))}>
            {[35000, 40000, 30000, 25000].map(p => (
              <option key={p} value={p}>
                {formatPoints(p)}
              </option>
            ))}
          </select>
          {confirmReset ? (
            <>
              <button
                className="mjb-btn danger"
                onClick={() => {
                  onChange(newBoard(start, names))
                  setConfirmReset(false)
                  onClose()
                }}
              >
                本当にリセット
              </button>
              <button className="mjb-btn ghost" onClick={() => setConfirmReset(false)}>
                やめる
              </button>
            </>
          ) : (
            <button className="mjb-btn" onClick={() => setConfirmReset(true)}>
              東1局から
            </button>
          )}
        </div>
        <p className="mjb-note">リセットしても「戻す」で元に戻せます。</p>

        <div className="mjb-dialog-actions">
          <button className="mjb-btn primary" onClick={close}>
            閉じる
          </button>
        </div>
      </div>
    </div>
  )
}
