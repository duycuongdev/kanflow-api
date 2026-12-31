import { geminiProvider } from '~/providers/geminiProvider'
import { boardService } from '~/services/boardService'
import { tzOffsetMinutesFrom } from './ai/aiHelpers'
import { boardHandlers } from './ai/boardHandlers'
import { columnHandlers } from './ai/columnHandlers'
import { cardHandlers } from './ai/cardHandlers'
import { scheduleHandlers } from './ai/scheduleHandlers'

const ACTION_HANDLERS = {
  ...boardHandlers,
  ...columnHandlers,
  ...cardHandlers,
  ...scheduleHandlers
}

const chat = async (userId, { message, history = [], currentBoardId = null, language = 'vi', customApiKey = '', attachments = [], localNowISO = null }) => {
  let boardContext = null
  if (currentBoardId) {
    try {
      boardContext = await boardService.getDetails(userId, currentBoardId)
    } catch {
      boardContext = null
    }
  }

  const offsetMinutes = tzOffsetMinutesFrom(localNowISO)

  const aiResult = await geminiProvider.chatWithCopilot({
    message,
    history,
    boardContext,
    language,
    customApiKey,
    attachments,
    localNowISO
  })

  const handler = ACTION_HANDLERS[aiResult.action]
  const actionResult = handler
    ? await handler({ userId, currentBoardId, boardContext, language, offsetMinutes, aiResult })
    : null

  return {
    message: aiResult.message,
    action: aiResult.action,
    actionResult
  }
}

export const aiService = {
  chat
}
