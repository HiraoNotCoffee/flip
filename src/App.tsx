import { useState, useEffect, useRef, lazy, Suspense } from 'react'
import { useGame } from './hooks/useGame'
import { CardView } from './components/CardView'
import { ChipCalculator } from './components/ChipCalculator'
import { Blackjack } from './components/Blackjack'
import { MahjongLedger } from './components/MahjongLedger'
import { MahjongScoreTable } from './components/MahjongScoreTable'
import { MahjongWaits } from './components/MahjongWaits'
import { MahjongBoard } from './components/MahjongBoard'
import { ShotClock, SHOT_CLOCK_OPTIONS } from './components/ShotClock'

// three.js と物理演算で重いので、開いたときだけ読み込む
const Chinchiro = lazy(() => import('./components/Chinchiro').then(m => ({ default: m.Chinchiro })))
import { checkForUpdate, superReload } from './swUpdate'
import './App.css'

type Page = 'flip' | 'chip' | 'blackjack' | 'mjledger' | 'mjboard' | 'mjtable' | 'mjwaits' | 'shotclock' | 'chinchiro'

function App() {
  const {
    state,
    playerCount,
    setPlayerCount,
    rikkunMode,
    setRikkunMode,
    deal,
    dealFlop,
    dealTurn,
    dealRiver,
    reset
  } = useGame()

  // Page / menu state (persist across reload)
  const [page, setPage] = useState<Page>(() => {
    // Discord 共有リンク（#dc=...）で開かれたらチップ計算を直接表示する
    if (/[#&]dc=/.test(window.location.hash)) return 'chip'
    // 麻雀点数表の共有リンク（#mj=...）
    if (/[#&]mj=/.test(window.location.hash)) return 'mjledger'
    const saved = localStorage.getItem('flip-app-page')
    if (saved === 'chip') return 'chip'
    if (saved === 'blackjack') return 'blackjack'
    if (saved === 'mjledger') return 'mjledger'
    if (saved === 'mjboard') return 'mjboard'
    if (saved === 'mjtable') return 'mjtable'
    if (saved === 'mjwaits') return 'mjwaits'
    if (saved === 'shotclock') return 'shotclock'
    if (saved === 'chinchiro') return 'chinchiro'
    return 'flip'
  })
  const [menuOpen, setMenuOpen] = useState(false)
  const [shotClockSeconds, setShotClockSeconds] = useState(() => {
    const saved = Number(localStorage.getItem('flip-shot-clock-seconds'))
    return (SHOT_CLOCK_OPTIONS as readonly number[]).includes(saved) ? saved : 30
  })

  useEffect(() => {
    localStorage.setItem('flip-shot-clock-seconds', String(shotClockSeconds))
  }, [shotClockSeconds])
  const [updating, setUpdating] = useState(false)

  useEffect(() => {
    localStorage.setItem('flip-app-page', page)
  }, [page])

  // アプリを開いたまま共有リンクをタップされた場合（再読み込みは起きない）
  useEffect(() => {
    const onHashChange = () => {
      if (/[#&]dc=/.test(window.location.hash)) setPage('chip')
      if (/[#&]mj=/.test(window.location.hash)) setPage('mjledger')
    }
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])

  // Track which cards have been dealt/revealed (for animations)
  const [dealtCards, setDealtCards] = useState<number>(0)
  const [revealedBoardCards, setRevealedBoardCards] = useState<number>(0)

  // Results display state
  const [showResults, setShowResults] = useState(false)

  // Store previous equity values (before river)
  const prevEquities = useRef<number[]>([])

  // Reset animation states when game resets
  useEffect(() => {
    if (state.stage === 'setup') {
      setDealtCards(0)
      setRevealedBoardCards(0)
      setShowResults(false)
      prevEquities.current = []
    }
  }, [state.stage])

  // Auto-deal after update reload
  useEffect(() => {
    if (state.stage === 'setup' && localStorage.getItem('flip-pending-deal')) {
      localStorage.removeItem('flip-pending-deal')
      deal()
    }
  }, [])

  // Save equity before river is dealt
  useEffect(() => {
    if (state.stage === 'turn' && state.players.length > 0) {
      prevEquities.current = state.players.map(p => p.equity)
    }
  }, [state.stage, state.players])

  // Deal cards one by one animation
  useEffect(() => {
    if (state.stage === 'preflop' && dealtCards < playerCount * 2) {
      const timer = setTimeout(() => {
        setDealtCards(prev => prev + 1)
      }, 100)
      return () => clearTimeout(timer)
    }
  }, [state.stage, dealtCards, playerCount])

  // Board reveal animation - flop (3 cards one by one)
  useEffect(() => {
    if (state.stage === 'flop' && revealedBoardCards < 3) {
      const timer = setTimeout(() => {
        setRevealedBoardCards(prev => prev + 1)
      }, 200)
      return () => clearTimeout(timer)
    }
  }, [state.stage, revealedBoardCards])

  // Board reveal animation - turn (4th card)
  useEffect(() => {
    if (state.stage === 'turn' && revealedBoardCards < 4) {
      const timer = setTimeout(() => {
        setRevealedBoardCards(4)
      }, 200)
      return () => clearTimeout(timer)
    }
  }, [state.stage, revealedBoardCards])

  // Board reveal animation - river (5th card - wait for flip)
  useEffect(() => {
    if (state.stage === 'river' && revealedBoardCards < 5) {
      const timer = setTimeout(() => {
        setRevealedBoardCards(5)
      }, 200)
      return () => clearTimeout(timer)
    }
  }, [state.stage, revealedBoardCards])

  // Show results after river card is revealed
  useEffect(() => {
    if (state.stage === 'river' && revealedBoardCards >= 5) {
      const timer = setTimeout(() => {
        setShowResults(true)
      }, 400) // Wait for card animation to complete
      return () => clearTimeout(timer)
    }
  }, [state.stage, revealedBoardCards])

  const handleReset = () => {
    reset()
  }

  const handleAction = async () => {
    switch (state.stage) {
      case 'setup':
        // Check for app update before dealing. 確認中は何も出さず、更新が
        // 見つかったときだけ「アップデート中」を出す（毎回一瞬出るのがうるさいので）。
        // 確認を途中で打ち切ると、ハンドの途中で更新が入ってリロードされるので待つ。
        if (await checkForUpdate().catch(() => false)) {
          setUpdating(true)
          localStorage.setItem('flip-pending-deal', '1')
          return // controllerchange will reload, then auto-deal
        }
        deal()
        break
      case 'preflop':
        if (dealtCards >= playerCount * 2) dealFlop()
        break
      case 'flop':
        if (revealedBoardCards >= 3) dealTurn()
        break
      case 'turn':
        if (revealedBoardCards >= 4) dealRiver()
        break
      case 'river':
        handleReset()
        break
    }
  }

  const getActionLabel = () => {
    switch (state.stage) {
      case 'setup':
        return 'DEAL'
      case 'preflop':
        return 'FLOP'
      case 'flop':
        return 'TURN'
      case 'turn':
        return 'RIVER'
      case 'river':
        return 'RESET'
      default:
        return 'DEAL'
    }
  }

  const isActionDisabled = () => {
    if (state.stage === 'preflop' && dealtCards < playerCount * 2) return true
    if (state.stage === 'flop' && revealedBoardCards < 3) return true
    if (state.stage === 'turn' && revealedBoardCards < 4) return true
    if (state.stage === 'river' && !showResults) return true
    return false
  }

  const renderRikkunDecor = () => (
    <>
      <span className="rikkun-sparkle">✦</span>
      <span className="rikkun-sparkle">✦</span>
      <span className="rikkun-sparkle">✦</span>
      <span className="rikkun-sparkle">✦</span>
      <span className="rikkun-sparkle">✦</span>
      <span className="rikkun-ribbon">りっくん専用席</span>
    </>
  )

  const renderPlayerSlot = (index: number) => {
    const player = state.players[index]
    const slotActive = index < playerCount

    if (!slotActive) return null

    // りっくん専用モードでは P1 の席を豪華にする
    const isRikkunSeat = rikkunMode && index === 0

    if (state.stage === 'setup') {
      return (
        <div key={index} className={`player-slot ${isRikkunSeat ? 'rikkun-seat' : ''}`}>
          {isRikkunSeat && renderRikkunDecor()}
          <div className="player-cards">
            <CardView card={null} size="medium" />
            <CardView card={null} size="medium" />
          </div>
          <div className="player-info">
            <div className="player-info-badge">
              <span className="player-label">P{index + 1}</span>
            </div>
          </div>
        </div>
      )
    }

    const cardIndex1 = index * 2
    const cardIndex2 = index * 2 + 1
    const showCard1 = dealtCards > cardIndex1
    const showCard2 = dealtCards > cardIndex2

    const isWinner = showResults && player?.rank === 1
    const isBoardStage = state.stage === 'flop' || state.stage === 'turn' || state.stage === 'river'

    // Show previous equity until river is revealed
    const displayEquity = state.stage === 'river' && !showResults
      ? prevEquities.current[index] ?? player?.equity ?? 0
      : player?.equity ?? 0

    // Show current rank from flop onwards (before river results, show interim rank)
    const showInterimRank = isBoardStage && player?.rank != null && !(state.stage === 'river' && !showResults)
    const lastPlacePct = player?.lastPlacePct ?? 0

    const maxRank = state.players.length > 0 ? Math.max(...state.players.map(p => p.rank ?? 0)) : 0
    const isLastPlace = showResults && player?.rank === maxRank && maxRank > 1

    const slotClass = [
      'player-slot',
      isWinner ? 'winner' : '',
      isLastPlace ? 'current-last' : '',
      isRikkunSeat ? 'rikkun-seat' : ''
    ].filter(Boolean).join(' ')

    return (
      <div key={index} className={slotClass}>
        {isRikkunSeat && renderRikkunDecor()}
        <div className="player-cards">
          {showCard1 ? (
            <div className="card-dealing">
              <CardView card={player?.hand[0] || null} size="medium" />
            </div>
          ) : (
            <CardView card={null} size="medium" />
          )}
          {showCard2 ? (
            <div className="card-dealing">
              <CardView card={player?.hand[1] || null} size="medium" />
            </div>
          ) : (
            <CardView card={null} size="medium" />
          )}
        </div>
        <div className="player-info">
          <div className="player-info-badge player-name-row">
            <span className="player-label">P{index + 1}</span>
            {showInterimRank && player?.rank != null && (
              <span className={`player-rank rank-${player.rank}`}>#{player.rank}</span>
            )}
          </div>
          {player && (
            <div className="player-info-badge">
              {showInterimRank && state.stage !== 'river' && playerCount >= 3 ? (
                <span>
                  <span className="player-equity">{displayEquity.toFixed(0)}%</span>
                  <span className="player-stat-sep">/</span>
                  <span className="player-reversal">{lastPlacePct.toFixed(0)}%</span>
                </span>
              ) : (
                <span className="player-equity">{displayEquity.toFixed(1)}%</span>
              )}
            </div>
          )}
        </div>
      </div>
    )
  }

  const renderBoard = () => {
    const boardCards = state.board

    return (
      <div className="board">
        {[0, 1, 2, 3, 4].map(i => {
          const card = boardCards[i] || null
          const isRevealed = i < revealedBoardCards
          const isRiverCard = i === 4

          if (!card) {
            return <div key={i} className="card-empty" />
          }

          // River card - just show it smoothly
          if (isRiverCard && state.stage === 'river' && isRevealed) {
            return (
              <div key={i} className="card-flipping">
                <CardView card={card} size="board" />
              </div>
            )
          }

          if (!isRevealed) {
            return <div key={i} className="card-empty" />
          }

          return (
            <div key={i} className="card-flipping">
              <CardView card={card} size="board" />
            </div>
          )
        })}
      </div>
    )
  }

  const selectPage = (p: Page) => {
    setPage(p)
    setMenuOpen(false)
  }

  const handleSuperReload = () => {
    setMenuOpen(false)
    setUpdating(true)
    void superReload()
  }

  return (
    <div className={`app ${rikkunMode && page === 'flip' ? 'rikkun-mode' : ''}`}>
      {updating && (
        <div className="update-overlay">
          <div className="update-message">アップデート中...</div>
        </div>
      )}
      <header className="header">
        <div className="header-left">
          <button className="hamburger-btn" onClick={() => setMenuOpen(o => !o)}>
            ☰
          </button>
          <h1>{
            page === 'flip' ? 'Texas Holdem Flipout' :
            page === 'chip' ? 'Chip Calculator' :
            page === 'mjledger' ? '麻雀収支計算' :
            page === 'mjboard' ? '三麻 点数管理' :
            page === 'mjtable' ? '麻雀点数表' :
            page === 'mjwaits' ? '麻雀多面張チェッカー' :
            page === 'shotclock' ? 'Shot Clock' :
            page === 'chinchiro' ? 'ちんちろ' :
            'Blackjack Count'
          }</h1>
        </div>
        {page === 'flip' && (
          <div className="header-controls">
            <label className="rikkun-toggle">
              <input
                type="checkbox"
                checked={rikkunMode}
                onChange={e => setRikkunMode(e.target.checked)}
                disabled={state.stage !== 'setup'}
              />
              <span className="toggle-slider" />
              <span className="toggle-label">りっくん専用</span>
            </label>
            <div className="player-select">
              <label>Players:</label>
              <select
                value={playerCount}
                onChange={e => setPlayerCount(Number(e.target.value))}
                disabled={state.stage !== 'setup'}
              >
                {[2, 3, 4, 5, 6, 7, 8].map(n => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
              {state.stage !== 'setup' && (
                <button className="reset-small" onClick={handleReset}>
                  Reset
                </button>
              )}
            </div>
          </div>
        )}
        {page === 'shotclock' && (
          <div className="header-controls">
            <div className="player-select">
              <select
                value={shotClockSeconds}
                onChange={e => setShotClockSeconds(Number(e.target.value))}
              >
                {SHOT_CLOCK_OPTIONS.map(n => (
                  <option key={n} value={n}>
                    {n}秒
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}
      </header>

      {/* Menu overlay */}
      {menuOpen && (
        <div className="menu-overlay" onClick={() => setMenuOpen(false)}>
          <nav className="menu-panel" onClick={e => e.stopPropagation()}>
            <button
              className={`menu-item ${page === 'flip' ? 'active' : ''}`}
              onClick={() => selectPage('flip')}
            >
              Flip
            </button>
            <button
              className={`menu-item ${page === 'chip' ? 'active' : ''}`}
              onClick={() => selectPage('chip')}
            >
              Chip Calculator
            </button>
            <button
              className={`menu-item ${page === 'blackjack' ? 'active' : ''}`}
              onClick={() => selectPage('blackjack')}
            >
              Blackjack
            </button>
            <button
              className={`menu-item ${page === 'mjledger' ? 'active' : ''}`}
              onClick={() => selectPage('mjledger')}
            >
              麻雀収支計算
            </button>
            <button
              className={`menu-item ${page === 'mjboard' ? 'active' : ''}`}
              onClick={() => selectPage('mjboard')}
            >
              三麻 点数管理
            </button>
            <button
              className={`menu-item ${page === 'mjtable' ? 'active' : ''}`}
              onClick={() => selectPage('mjtable')}
            >
              麻雀点数表
            </button>
            <button
              className={`menu-item ${page === 'mjwaits' ? 'active' : ''}`}
              onClick={() => selectPage('mjwaits')}
            >
              麻雀多面張チェッカー
            </button>
            <button
              className={`menu-item ${page === 'shotclock' ? 'active' : ''}`}
              onClick={() => selectPage('shotclock')}
            >
              Shot Clock
            </button>
            <button
              className={`menu-item ${page === 'chinchiro' ? 'active' : ''}`}
              onClick={() => selectPage('chinchiro')}
            >
              ちんちろ
            </button>
            <button
              className="menu-item menu-reload"
              onClick={handleSuperReload}
            >
              🔄 スーパーリロード
            </button>
          </nav>
        </div>
      )}

      {page === 'flip' ? (
        <>
          <main className="main">
            <div className="poker-table-container">
              <div className="poker-table" />
            </div>

            <div className="players-grid">
              {Array.from({ length: 8 }, (_, i) => renderPlayerSlot(i))}
            </div>

            <div className="board-section">
              {renderBoard()}
              {showResults && state.winnerHandName && (
                <div className="winner-hand">{state.winnerHandName}</div>
              )}
            </div>
          </main>

          <footer className="footer">
            <button
              className={`action-btn ${state.stage === 'setup' ? 'deal-btn' : state.stage === 'river' ? 'reset-btn' : ''} ${state.stage === 'turn' ? 'squeeze-btn' : ''}`}
              onClick={handleAction}
              disabled={isActionDisabled()}
            >
              {getActionLabel()}
            </button>
          </footer>
        </>
      ) : page === 'chip' ? (
        <ChipCalculator />
      ) : page === 'mjledger' ? (
        <MahjongLedger />
      ) : page === 'mjboard' ? (
        <MahjongBoard onOpenLedger={() => selectPage('mjledger')} />
      ) : page === 'mjtable' ? (
        <MahjongScoreTable />
      ) : page === 'mjwaits' ? (
        <MahjongWaits />
      ) : page === 'shotclock' ? (
        <ShotClock seconds={shotClockSeconds} />
      ) : page === 'chinchiro' ? (
        <Suspense fallback={<div className="page-loading">読み込み中...</div>}>
          <Chinchiro />
        </Suspense>
      ) : (
        <Blackjack />
      )}
    </div>
  )
}

export default App