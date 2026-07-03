// api/chat.js
// Vercel 서버리스 함수: 구글 시트의 지식 베이스를 읽어와서 Gemini AI가 답변합니다.
// 필요한 환경변수 (Vercel 대시보드 > Settings > Environment Variables 에서 설정):
//   GEMINI_API_KEY : Google AI Studio에서 발급받은 API 키
//   SHEET_ID       : 구글 시트 주소에서 /d/ 와 /edit 사이의 긴 문자열

// ─────────────────────────────────────────────
// 시트 데이터 캐시 (5분간 유지 → 매 질문마다 시트를 새로 읽지 않아 빠름)
// ─────────────────────────────────────────────
let cachedKnowledge = null;
let cachedAt = 0;
const CACHE_MS = 5 * 60 * 1000; // 5분

// 따옴표, 쉼표, 줄바꿈이 들어간 셀도 안전하게 처리하는 CSV 파서
function parseCSV(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(cell);
        cell = '';
      } else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(cell);
        cell = '';
        if (row.some((c) => c.trim() !== '')) rows.push(row);
        row = [];
      } else {
        cell += ch;
      }
    }
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}

// 구글 시트에서 지식 베이스 가져오기
async function fetchKnowledge(sheetId) {
  const now = Date.now();
  if (cachedKnowledge && now - cachedAt < CACHE_MS) {
    return cachedKnowledge;
  }

  const url = `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:csv`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error('구글 시트를 읽을 수 없습니다. 시트가 "링크가 있는 모든 사용자에게 공개"로 설정되어 있는지 확인하세요.');
  }
  const csv = await res.text();
  const rows = parseCSV(csv);

  // 첫 줄은 헤더 (카테고리 | 제목 | 내용)
  const dataRows = rows.slice(1);

  // 카테고리별로 묶어서 AI가 읽기 좋은 텍스트로 변환
  const byCategory = {};
  for (const r of dataRows) {
    const [category, title, content] = [r[0]?.trim(), r[1]?.trim(), r[2]?.trim()];
    if (!content) continue;
    const cat = category || '기타';
    if (!byCategory[cat]) byCategory[cat] = [];
    byCategory[cat].push(title ? `[${title}]\n${content}` : content);
  }

  let knowledge = '';
  for (const [cat, items] of Object.entries(byCategory)) {
    knowledge += `\n## ${cat}\n${items.join('\n\n')}\n`;
  }

  cachedKnowledge = knowledge.trim();
  cachedAt = now;
  return cachedKnowledge;
}

// ─────────────────────────────────────────────
// 메인 핸들러
// ─────────────────────────────────────────────
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'POST 요청만 허용됩니다.' });
  }

  const { GEMINI_API_KEY, SHEET_ID } = process.env;
  if (!GEMINI_API_KEY || !SHEET_ID) {
    return res.status(500).json({
      error: '서버 설정이 완료되지 않았습니다. Vercel 환경변수(GEMINI_API_KEY, SHEET_ID)를 확인해주세요.',
    });
  }

  try {
    const { message, history = [] } = req.body || {};
    if (!message || typeof message !== 'string') {
      return res.status(400).json({ error: '질문이 비어 있습니다.' });
    }

    const knowledge = await fetchKnowledge(SHEET_ID);

    const systemPrompt = `당신은 대학생 선교단체의 안내 챗봇입니다.

역할:
- 단체에 관심 있는 신입생이나 새로운 분들의 질문에 답합니다.
- 아래 "지식 베이스"에 있는 정보만을 근거로 답변합니다.

답변 규칙:
1. 친근하고 따뜻한 존댓말을 사용합니다. 처음 온 분도 부담 없도록 강요하는 느낌 없이 답합니다.
2. 지식 베이스에 없는 내용은 절대 지어내지 않습니다. 모르는 내용이면 "정확한 안내를 위해 담당자에게 문의해주시면 좋겠어요"라고 말하고, 지식 베이스에 연락처가 있다면 함께 안내합니다.
3. 답변은 간결하게, 모바일에서 읽기 좋게 2~4문장 정도로 합니다. 필요할 때만 길게 답합니다.
4. 단체와 무관한 질문(숙제, 일반 상식 등)에는 정중히 "저는 단체 안내를 도와드리는 챗봇이라 그 부분은 답변이 어려워요"라고 안내합니다.

지식 베이스:
${knowledge || '(아직 등록된 정보가 없습니다. 모든 질문에 담당자 문의를 안내하세요.)'}`;

    // 대화 기록을 Gemini 형식으로 변환 (최근 10개만)
    const contents = history.slice(-10).map((m) => ({
      role: m.role === 'user' ? 'user' : 'model',
      parts: [{ text: m.text }],
    }));
    contents.push({ role: 'user', parts: [{ text: message }] });

    const geminiRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${GEMINI_API_KEY}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents,
          generationConfig: {
            temperature: 0.6,
            maxOutputTokens: 1024,
          },
        }),
      }
    );

    if (!geminiRes.ok) {
      const errBody = await geminiRes.text();
      console.error('Gemini API error:', errBody);
      return res.status(502).json({
        error: 'AI 응답을 받지 못했습니다. 잠시 후 다시 시도해주세요.',
      });
    }

    const data = await geminiRes.json();
    const reply =
      data?.candidates?.[0]?.content?.parts?.map((p) => p.text).join('') ||
      '죄송해요, 답변을 만들지 못했어요. 다시 한 번 질문해주시겠어요?';

    return res.status(200).json({ reply });
  } catch (err) {
    console.error(err);
    return res.status(500).json({
      error: err.message || '오류가 발생했습니다. 잠시 후 다시 시도해주세요.',
    });
  }
}
