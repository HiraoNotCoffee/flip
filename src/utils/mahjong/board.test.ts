import { describe, expect, it } from 'vitest'
import { applyNagashi, applyDoubleRon, applyRonPao, applyTsumoPao, gameOver, chooseFirstDealer, isFreshStart, finalResult, applyAbortiveDraw, applyChombo, formatPoints, applyDraw, applyRon, applyTsumo, newBoard, roundLabel, seatWind, toggleRiichi } from './board'

const sum = (a: number[]) => a.reduce((x, y) => x + y, 0)

describe('麻雀点数管理（3人打ち）', () => {
  it('子のロンで親が流れる', () => {
    const s = applyRon(newBoard(), 1, 2, 4000)
    expect(s.points).toEqual([35000, 39000, 31000])
    expect(s.dealer).toBe(1)
    expect(roundLabel(s)).toBe('東2局')
    expect(s.honba).toBe(0)
    expect(seatWind(s, 1)).toBe(0)
    expect(seatWind(s, 2)).toBe(1)
    expect(seatWind(s, 0)).toBe(2)
  })

  it('親のロンは連荘で本場が積まれ、次のロンで本場とリーチ棒が付く', () => {
    let s = applyRon(newBoard(), 0, 1, 2000)
    expect(s.dealer).toBe(0)
    expect(s.honba).toBe(1)
    s = toggleRiichi(s, 2)
    expect(s.points[2]).toBe(34000)
    expect(s.kyotaku).toBe(1)
    s = applyRon(s, 1, 2, 1000)
    // 1000 + 1本場 1000 を払い、和了者はリーチ棒 1000 も貰う
    expect(s.points[2]).toBe(32000)
    expect(s.points[1]).toBe(33000 + 2000 + 1000)
    expect(s.kyotaku).toBe(0)
    expect(s.riichi).toEqual([0, 0, 0])
    expect(sum(s.points)).toBe(105000)
  })

  it('子のツモと親のツモ（本場込み）', () => {
    let s = { ...newBoard(), honba: 2 }
    s = applyTsumo(s, 1, 3000, 5000)
    // 2本場: 子 3000+2000、親 5000+2000
    expect(s.points).toEqual([28000, 47000, 30000])
    s = { ...newBoard(), honba: 1 }
    s = applyTsumo(s, 0, 6000, 0)
    expect(s.points).toEqual([49000, 28000, 28000])
    expect(s.dealer).toBe(0)
    expect(s.honba).toBe(2)
  })

  it('流局のノーテン罰符と親の移動', () => {
    // ノーテンの2人がテンパイの1人に 1000 ずつ
    let s = applyDraw(newBoard(), [false, true, false])
    expect(s.points).toEqual([34000, 37000, 34000])
    expect(s.dealer).toBe(1)
    expect(s.honba).toBe(1)
    // ノーテンの1人がテンパイの2人に 1000 ずつ
    s = applyDraw(s, [true, true, false])
    expect(s.points).toEqual([35000, 38000, 32000])
    expect(s.dealer).toBe(1)
    expect(s.honba).toBe(2)
  })

  it('リーチ → オープンリーチ → 取り消し', () => {
    let s = toggleRiichi(newBoard(), 0)
    expect([s.riichi[0], s.points[0], s.kyotaku]).toEqual([1, 34000, 1])
    s = toggleRiichi(s, 0)
    // オープンリーチは 2000点
    expect([s.riichi[0], s.points[0], s.kyotaku]).toEqual([2, 33000, 2])
    s = toggleRiichi(s, 0)
    expect([s.riichi[0], s.points[0], s.kyotaku]).toEqual([0, 35000, 0])
  })

  it('点数の表示', () => {
    expect(formatPoints(35000)).toBe('35,000')
    expect(formatPoints(1500)).toBe('1,500')
    expect(formatPoints(-4000)).toBe('-4,000')
  })

  it('チョンボは2人に4000ずつで、同じ局をやり直してリーチ棒は戻す', () => {
    let s = toggleRiichi(newBoard(), 1)
    s = applyChombo(s, 2)
    // 子のチョンボ: 2人に 4000 ずつ。1 のリーチ棒は戻る
    expect(s.points).toEqual([39000, 39000, 27000])
    expect([s.kyotaku, s.honba, s.dealer, s.kyoku]).toEqual([0, 0, 0, 1])
    expect(s.riichi).toEqual([0, 0, 0])
    s = applyChombo(newBoard(), 0)
    expect(s.points).toEqual([27000, 39000, 39000])
  })

  it('オープンリーチの棒は2本で、和了者が2000貰い、チョンボなら2本戻る', () => {
    let s = toggleRiichi(toggleRiichi(newBoard(), 2), 2)
    expect(s.points[2]).toBe(33000)
    const won = applyRon(s, 1, 0, 1000)
    expect(won.points[1]).toBe(35000 + 1000 + 2000)
    s = applyChombo(s, 0)
    expect(s.points[2]).toBe(35000 + 4000)
    expect(s.kyotaku).toBe(0)
  })

  it('途中流局は親そのままで本場が積まれ、供託は残る', () => {
    let s = toggleRiichi(newBoard(), 1)
    s = applyAbortiveDraw(s)
    expect([s.dealer, s.honba, s.kyotaku, s.kyoku]).toEqual([0, 1, 1, 1])
    expect(s.points[1]).toBe(34000)
  })

  it('東3局のあとは南1局', () => {
    let s = newBoard()
    for (let i = 0; i < 3; i++) s = applyRon(s, (s.dealer + 1) % 3, s.dealer, 1000)
    expect(roundLabel(s)).toBe('南1局')
    expect(s.dealer).toBe(0)
  })

  it('半荘の結果: 返し点・ウマ・オカ・残った供託', () => {
    const s = { ...newBoard(), points: [52000, 31000, 21000], kyotaku: 1 }
    const r = finalResult(s, { returnPoints: 40000, uma: [10, 0, -10] })
    expect(r.ranks).toEqual([0, 1, 2])
    // トップ: 53000 → +13 + ウマ10 + オカ15 = 38
    expect(r.scores).toEqual([38, -9, -29])
    expect(r.scores.reduce((a, b) => a + b, 0)).toBe(0)
  })

  it('返し点が持ち点と同じでウマなしなら、持ち点からの差', () => {
    const s = { ...newBoard(), points: [42000, 35000, 28000] }
    expect(finalResult(s, { returnPoints: 35000, uma: [0, 0, 0] }).scores).toEqual([7, 0, -7])
  })

  it('同点は席の順で上', () => {
    const s = { ...newBoard(), points: [30000, 45000, 30000] }
    expect(finalResult(s, { returnPoints: 35000, uma: [0, 0, 0] }).ranks).toEqual([1, 0, 2])
  })

  it('ウマ 10-20: 2着が40000以上なら +20/+10/-30、届かなければ +30/-10/-20', () => {
    const rules = { returnPoints: 40000, uma: [20, 10, -30], umaSunk: [30, -10, -20] }
    // 2着 41000（浮き）: 59000-40000=19+20+15=54, 41000→1+10=11, 5000→-35-30=-65
    const up = finalResult({ ...newBoard(), points: [59000, 41000, 5000] }, rules)
    expect(up.scores).toEqual([54, 11, -65])
    // 2着 40000 ちょうどは浮き
    const just = finalResult({ ...newBoard(), points: [45000, 40000, 20000] }, rules)
    expect(just.scores).toEqual([5 + 20 + 15, 0 + 10, -20 - 30])
    // 2着 31000（沈み）: 53000→13+30+15=58, 31000→-9-10=-19, 21000→-19-20=-39
    const down = finalResult({ ...newBoard(), points: [53000, 31000, 21000] }, rules)
    expect(down.scores).toEqual([58, -19, -39])
    expect(down.scores.reduce((a, b) => a + b, 0)).toBe(0)
  })

  it('東1局の始まりだけ親を選べて、同点は起家から近い順', () => {
    let s = newBoard()
    expect(isFreshStart(s)).toBe(true)
    s = chooseFirstDealer(s, 2)
    expect([s.dealer, seatWind(s, 2), seatWind(s, 0), seatWind(s, 1)]).toEqual([2, 0, 1, 2])
    const tie = { ...s, points: [30000, 45000, 30000] }
    // 起家は 2 なので、2 と 0 の同点は 2 が上
    expect(finalResult(tie, { returnPoints: 35000, uma: [0, 0, 0] }).ranks).toEqual([2, 0, 1])
    expect(isFreshStart(applyRon(s, 0, 1, 1000))).toBe(false)
  })

  it('ダブロン: 本場と供託は放銃者から近い人', () => {
    // 親は 0。放銃は 0、和了は 1 と 2。0 から見て近いのは 1
    let s = { ...toggleRiichi(newBoard(), 2), honba: 1 }
    s = applyDoubleRon(s, 0, [
      { winner: 1, amount: 8000 },
      { winner: 2, amount: 4000 },
    ])
    expect(s.points).toEqual([35000 - 8000 - 1000 - 4000, 35000 + 9000 + 1000, 34000 + 4000])
    expect(s.dealer).toBe(1)
    expect(sum(s.points)).toBe(105000)
  })

  it('パオ: ロンは半分ずつ、ツモは責任者が全部', () => {
    const base = { ...newBoard(), honba: 1 }
    const ron = applyRonPao(base, 1, 2, 32000, 0)
    expect(ron.points).toEqual([35000 - 16000, 35000 + 33000, 35000 - 17000])
    const tsumo = applyTsumoPao(base, 1, 32000, 2)
    expect(tsumo.points).toEqual([35000, 35000 + 34000, 35000 - 34000])
  })

  it('終局: 飛び、西入、返し点到達', () => {
    expect(gameOver({ ...newBoard(), points: [-1000, 60000, 46000] }, 40000)).toEqual({ kind: 'bust', seats: [0] })
    // 南3局のあと誰も 40000 に届いていなければ西入（続ける）
    const west = { ...newBoard(), roundWind: 2, kyoku: 1, points: [36000, 35000, 34000] }
    expect(gameOver(west, 40000)).toBeNull()
    expect(gameOver({ ...west, points: [41000, 30000, 34000] }, 40000)).toEqual({ kind: 'reached', seat: 0 })
    // 南場の途中は届いていても続ける
    expect(gameOver({ ...newBoard(), roundWind: 1, points: [50000, 30000, 25000] }, 40000)).toBeNull()
  })
})

describe('麻雀点数管理（4人打ち）', () => {
  const four = () => newBoard(25000, ['', '', '', ''])

  it('ロンの本場は300、ツモは1人100', () => {
    let s = { ...four(), honba: 2 }
    s = applyRon(s, 1, 2, 3900)
    expect(s.points).toEqual([25000, 25000 + 4500, 25000 - 4500, 25000])
    expect(s.dealer).toBe(1)
    s = { ...four(), honba: 1 }
    s = applyTsumo(s, 2, 1000, 2000)
    // 子 1000+100、親(0) 2000+100
    expect(s.points).toEqual([22900, 23900, 25000 + 4300, 23900])
  })

  it('流局は合計3000を分ける', () => {
    const s = applyDraw(four(), [false, true, true, false])
    expect(s.points).toEqual([23500, 26500, 26500, 23500])
    expect(s.dealer).toBe(1)
  })

  it('チョンボは満貫払い', () => {
    expect(applyChombo(four(), 2).points).toEqual([29000, 27000, 17000, 27000])
    expect(applyChombo(four(), 0).points).toEqual([13000, 29000, 29000, 29000])
  })

  it('東4局のあとは南1局、自風は4つ', () => {
    let s = four()
    expect([0, 1, 2, 3].map(i => seatWind(s, i))).toEqual([0, 1, 2, 3])
    for (let i = 0; i < 4; i++) s = applyRon(s, (s.dealer + 1) % 4, s.dealer, 1000)
    expect(roundLabel(s)).toBe('南1局')
  })

  it('半荘の結果: 30000返し・ウマ10-30・オカ20', () => {
    const s = { ...four(), points: [42000, 31000, 18000, 9000] }
    const r = finalResult(s, { returnPoints: 30000, uma: [30, 10, -10, -30] })
    expect(r.scores).toEqual([12 + 30 + 20, 1 + 10, -12 - 10, -21 - 30])
    expect(r.scores.reduce((a, b) => a + b, 0)).toBe(0)
  })

  it('ダブロンの上家取り（4人）', () => {
    // 放銃 3、和了 1 と 2。3 から見て近いのは 0→1→2 の順なので 1
    const s = applyDoubleRon({ ...four(), honba: 1 }, 3, [
      { winner: 2, amount: 2000 },
      { winner: 1, amount: 8000 },
    ])
    expect(s.points).toEqual([25000, 25000 + 8300, 25000 + 2000, 25000 - 10300])
  })
})

describe('流し満貫', () => {
  it('三麻の子の流し満貫: 子3000・親5000、罰符なし、親はテンパイなら続く', () => {
    const s = applyNagashi(newBoard(), [1], 'mangan', [true, false, false])
    expect(s.points).toEqual([30000, 43000, 32000])
    expect([s.dealer, s.honba]).toEqual([0, 1])
  })

  it('四麻の倍満と、親がノーテンなら流れる', () => {
    const s = applyNagashi(newBoard(25000, ['', '', '', '']), [2], 'baiman', [false, false, false, false])
    expect(s.points).toEqual([17000, 21000, 41000, 21000])
    expect(s.dealer).toBe(1)
  })
})

