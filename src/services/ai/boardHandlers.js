import { boardService } from '~/services/boardService'
import { invitationService } from '~/services/invitationService'
import { NEWLINE2, noBoardMsg, errorNote, resolveUserBoardByTitle } from './aiHelpers'

export const boardHandlers = {
  // CRITICAL SAFETY GUARD: Board permanent deletion is strictly forbidden via AI
  DELETE_BOARD: async ({ language, aiResult }) => {
    aiResult.action = null
    aiResult.message = (language === 'vi'
      ? '⚠️ **Quy tắc an toàn hệ thống**: Kanflow Assistant không hỗ trợ thao tác xóa bảng vĩnh viễn nhằm bảo vệ an toàn tuyệt đối cho dữ liệu dự án của bạn. Thao tác xóa vĩnh viễn bảng chỉ có thể thực hiện thủ công bởi Chủ sở hữu (Owner) trong phần Cài đặt bảng.\n\nNếu muốn tạm ẩn bảng khỏi giao diện làm việc mà vẫn bảo toàn 100% dữ liệu để có thể mở lại bất cứ lúc nào, bạn có muốn tôi giúp bạn **Đóng bảng** (Close Board) không?'
      : '⚠️ **System Safety Policy**: Kanflow Assistant cannot permanently delete boards in order to protect project data against irreversible loss. Permanent deletion must be executed manually by the Board Owner in Board Settings.\n\nIf you want to hide this board while preserving 100% of data (reopenable anytime), would you like me to **Close the board** instead?')
    return null
  },

  CREATE_BOARD: async ({ userId, language, aiResult }) => {
    if (!aiResult.payload?.title) return null
    try {
      const createdBoard = await boardService.importBoard(userId, aiResult.payload)
      return { type: 'BOARD_CREATED', data: createdBoard }
    } catch (err) {
      aiResult.message += errorNote(language, 'Lưu ý: Không thể tự động tạo bảng do', 'Note: Could not automatically create board due to', err)
      return null
    }
  },

  UPDATE_BOARD: async ({ userId, currentBoardId, boardContext, language, aiResult }) => {
    if (!(aiResult.payload?.newTitle || aiResult.payload?.newDescription !== undefined)) return null
    try {
      if (!currentBoardId || !boardContext) throw new Error(noBoardMsg(language))
      const updateData = {}
      if (aiResult.payload.newTitle) updateData.title = String(aiResult.payload.newTitle).trim()
      if (aiResult.payload.newDescription !== undefined) updateData.description = String(aiResult.payload.newDescription)
      if (Object.keys(updateData).length === 0) throw new Error('Nothing to update')

      const updatedBoard = await boardService.update(userId, currentBoardId, updateData)
      aiResult.message += NEWLINE2 + (language === 'vi'
        ? `📋 Đã cập nhật thông tin bảng "${updatedBoard.title || boardContext.title}" thành công.`
        : `📋 Successfully updated board "${updatedBoard.title || boardContext.title}".`)
      return { type: 'BOARD_UPDATED', data: updatedBoard }
    } catch (err) {
      aiResult.message += errorNote(language, 'Không thể cập nhật bảng do', 'Could not update board due to', err)
      return null
    }
  },

  CLOSE_BOARD: async ({ userId, currentBoardId, boardContext, language, aiResult }) => {
    if (!(aiResult.payload?.boardTitle || currentBoardId)) return null
    try {
      let boardIdToClose = currentBoardId
      let boardTitleToClose = boardContext?.title || null
      if (aiResult.payload?.boardTitle) {
        const resolved = await resolveUserBoardByTitle(userId, aiResult.payload.boardTitle)
        if (!resolved.board || resolved.matches.length > 1) throw new Error('Board not found or ambiguous')
        boardIdToClose = resolved.board._id.toString()
        boardTitleToClose = resolved.board.title
      }
      if (!boardIdToClose) throw new Error(noBoardMsg(language))
      // KHÔNG tự đóng: trả về xác nhận để user bấm nút trên UI (tránh AI đóng nhầm bảng đang mở)
      aiResult.message += language === 'vi'
        ? NEWLINE2 + '⚠️ Bấm nút bên dưới để xác nhận đóng bảng (có thể mở lại sau).'
        : NEWLINE2 + '⚠️ Click the button below to confirm closing the board (reopenable).'
      return {
        type: 'BOARD_CLOSE_CONFIRMATION',
        data: { _id: boardIdToClose, title: boardTitleToClose }
      }
    } catch (err) {
      aiResult.message += errorNote(language, 'Không thể thực hiện do', 'Could not complete the action due to', err)
      return null
    }
  },

  REOPEN_BOARD: async ({ userId, language, aiResult }) => {
    if (!aiResult.payload?.boardTitle) return null
    try {
      const resolved = await resolveUserBoardByTitle(userId, aiResult.payload.boardTitle)
      if (!resolved.board || resolved.matches.length > 1) throw new Error('Board not found or ambiguous')
      await boardService.reopenBoard(userId, resolved.board._id.toString())
      aiResult.message += NEWLINE2 + (language === 'vi' ? '🔓 Đã mở lại bảng "' + resolved.board.title + '"' : '🔓 Board "' + resolved.board.title + '" reopened')
      return { type: 'BOARD_REOPENED', data: { _id: resolved.board._id.toString(), title: resolved.board.title } }
    } catch (err) {
      aiResult.message += errorNote(language, 'Không thể thực hiện do', 'Could not complete the action due to', err)
      return null
    }
  },

  INVITE_MEMBER: async ({ userId, currentBoardId, boardContext, language, aiResult }) => {
    if (!aiResult.payload?.inviteeEmail) return null
    try {
      const inviteeEmail = String(aiResult.payload.inviteeEmail).trim().toLowerCase()
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(inviteeEmail)) throw new Error('Invalid invitee email')
      let boardIdToInvite = currentBoardId
      let boardTitleToInvite = boardContext?.title || null
      if (!boardIdToInvite && aiResult.payload.boardTitle) {
        const resolved = await resolveUserBoardByTitle(userId, aiResult.payload.boardTitle)
        if (!resolved.board || resolved.matches.length > 1) throw new Error('Board not found or ambiguous')
        boardIdToInvite = resolved.board._id.toString()
        boardTitleToInvite = resolved.board.title
      }
      if (!boardIdToInvite) throw new Error(noBoardMsg(language))
      await invitationService.createNewBoardInvitation({ inviteeEmail, boardId: boardIdToInvite }, userId)
      aiResult.message += NEWLINE2 + (language === 'vi' ? '📧 Đã gửi lời mời tới ' + inviteeEmail + ' vào bảng "' + (boardTitleToInvite || '') + '"' : '📧 Invitation sent to ' + inviteeEmail + ' for "' + (boardTitleToInvite || '') + '"')
      return { type: 'MEMBER_INVITED', data: { inviteeEmail, boardTitle: boardTitleToInvite } }
    } catch (err) {
      aiResult.message += errorNote(language, 'Không thể thực hiện do', 'Could not complete the action due to', err)
      return null
    }
  }
}
