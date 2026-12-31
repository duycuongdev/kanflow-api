import { boardService } from '~/services/boardService'

export const NEWLINE2 = '\n\n'

export const escapeRegex = (string) => String(string || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export const noBoardMsg = (language) => language === 'vi'
  ? 'Bạn cần mở một bảng trước khi thao tác với cột hoặc card.'
  : 'Open a board first before working with columns or cards.'

export const errorNote = (language, viPrefix, enPrefix, err) => language === 'vi'
  ? `${NEWLINE2}*(${viPrefix}: ${err.message})*`
  : `${NEWLINE2}*(${enPrefix}: ${err.message})*`

// Tìm board của user theo title (không phân biệt hoa thường), trả về { board, matches }
export const resolveUserBoardByTitle = async (userId, wantedTitle) => {
  const userBoards = await boardService.getBoards(userId, 1, 100)
  const wanted = String(wantedTitle || '').trim().toLowerCase()
  const matches = (userBoards?.boards || []).filter((b) => {
    const t = (b.title || '').toLowerCase()
    return t === wanted || t.includes(wanted) || wanted.includes(t)
  })
  return { board: matches[0] || null, matches }
}

// Tìm card trong boardContext theo tên (chính xác hoặc khớp một phần)
export const findBoardCard = (boardContext, cardTitle, fuzzy = false) => {
  const target = String(cardTitle || '').trim().toLowerCase()
  const allCards = (boardContext?.columns || []).flatMap((col) =>
    (col.cards || []).map((c) => ({ ...c, columnTitle: col.title }))
  )
  return allCards.find((c) => {
    const ct = c.title.toLowerCase()
    if (!fuzzy) return ct === target
    return ct === target || ct.includes(target) || target.includes(ct)
  })
}

// Format epoch ms theo múi giờ của user (offset lấy từ localNowISO client gửi lên, vd '+07:00')
export const dayjsFmt = (epochMs, offsetMinutes = 0) => {
  const d = new Date(epochMs + offsetMinutes * 60000)
  const pad = (n) => String(n).padStart(2, '0')
  return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`
}

// Đọc offset phút từ chuỗi localNowISO (vd '2026-11-22T17:30:00+07:00' -> 420)
export const tzOffsetMinutesFrom = (localNowISO) => {
  const m = String(localNowISO || '').match(/([+-])(\d{2}):?(\d{2})\s*$/)
  if (!m) return 0
  const value = parseInt(m[2], 10) * 60 + parseInt(m[3], 10)
  return m[1] === '-' ? -value : value
}
