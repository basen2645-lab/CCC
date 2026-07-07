import { useState, useRef, useEffect } from 'react'

// ═══════════════════════════════════════════════
// ▼▼▼ 여기만 수정하면 됩니다 ▼▼▼
// ═══════════════════════════════════════════════
const CONFIG = {
  // 단체 이름 (상단에 표시)
  orgName: 'Jeju CCC',

  // 첫 인사 메시지
  welcomeMessage:
    '안녕하세요! 반가워요 😊\n저희 단체에 대해 궁금한 점이 있으시면 무엇이든 편하게 물어보세요.',

  // 첫 화면 추천 질문 버튼 (3~4개 권장)
  suggestedQuestions: [
    '어떤 단체인가요?',
    '모임은 언제, 어디서 하나요?',
    '처음인데 어떻게 참여하나요?',
    '신앙이 없어도 가도 되나요?',
  ],
}
// ═══════════════════════════════════════════════
// ▲▲▲ 여기까지 ▲▲▲
// ═══════════════════════════════════════════════

export default function App() {
  const [messages, setMessages] = useState([
    { role: 'bot', text: CONFIG.welcomeMessage },
  ])
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const bottomRef = useRef(null)
  const inputRef = useRef(null)

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, loading])

  const showSuggestions = messages.length === 1 && !loading

  async function send(text) {
    const question = (text ?? input).trim()
    if (!question || loading) return

    const nextMessages = [...messages, { role: 'user', text: question }]
    setMessages(nextMessages)
    setInput('')
    setLoading(true)

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: question,
          // 첫 인사 제외한 대화 기록 전달 (문맥 유지용)
          history: nextMessages.slice(1, -1).map((m) => ({
            role: m.role === 'user' ? 'user' : 'model',
            text: m.text,
          })),
        }),
      })
      const data = await res.json()
      setMessages((prev) => [
        ...prev,
        {
          role: 'bot',
          text: data.reply || data.error || '오류가 발생했어요. 다시 시도해주세요.',
        },
      ])
    } catch {
      setMessages((prev) => [
        ...prev,
        { role: 'bot', text: '연결에 문제가 생겼어요. 잠시 후 다시 시도해주세요.' },
      ])
    } finally {
      setLoading(false)
      inputRef.current?.focus()
    }
  }

  function handleKeyDown(e) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      send()
    }
  }

  return (
    <div className="app">
      <header className="header">
        <div className="header-accent" />
        <div className="header-text">
          <h1>{CONFIG.orgName}</h1>
          <p>여기에 간략한 지구소개넣고</p>
        </div>
      </header>

      <main className="chat">
        {messages.map((m, i) => (
          <div key={i} className={`bubble-row ${m.role}`}>
            <div className={`bubble ${m.role}`}>{m.text}</div>
          </div>
        ))}

        {loading && (
          <div className="bubble-row bot">
            <div className="bubble bot typing">
              <span /><span /><span />
            </div>
          </div>
        )}

        {showSuggestions && (
          <div className="suggestions">
            {CONFIG.suggestedQuestions.map((q) => (
              <button key={q} className="chip" onClick={() => send(q)}>
                {q}
              </button>
            ))}
          </div>
        )}

        <div ref={bottomRef} />
      </main>

      <footer className="composer">
        <input
          ref={inputRef}
          type="text"
          value={input}
          placeholder="궁금한 점을 입력하세요"
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={loading}
        />
        <button
          className="send"
          onClick={() => send()}
          disabled={loading || !input.trim()}
          aria-label="보내기"
        >
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none">
            <path
              d="M5 12h13M13 6l6 6-6 6"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      </footer>
    </div>
  )
}
