import { boardService } from '~/services/boardService'
import { columnService } from '~/services/columnService'
import { NEWLINE2, noBoardMsg, errorNote } from './aiHelpers'

export const columnHandlers = {
  CREATE_COLUMN: async ({ userId, currentBoardId, language, aiResult }) => {
    if (!aiResult.payload?.title) return null
    try {
      const targetBoardId = aiResult.payload.boardId || currentBoardId
      if (!targetBoardId) return null
      const createdColumn = await columnService.createNew(userId, {
        boardId: targetBoardId,
        title: aiResult.payload.title
      })
      return { type: 'COLUMN_CREATED', data: createdColumn }
    } catch (err) {
      aiResult.message += errorNote(language, 'Lưu ý: Không thể tự động tạo cột do', 'Note: Could not automatically create column due to', err)
      return null
    }
  },

  UPDATE_COLUMN_TITLE: async ({ userId, currentBoardId, boardContext, language, aiResult }) => {
    if (!(aiResult.payload?.columnTitle && aiResult.payload?.newTitle)) return null
    try {
      if (!currentBoardId || !boardContext) throw new Error(noBoardMsg(language))
      const column = (boardContext.columns || []).find((c) => c.title.toLowerCase() === String(aiResult.payload.columnTitle).toLowerCase())
      if (!column) throw new Error('Column not found in the current board')
      const newTitle = String(aiResult.payload.newTitle).trim()
      if (!newTitle) throw new Error('New column title is empty')
      await columnService.update(userId, column._id.toString(), { title: newTitle })
      aiResult.message += NEWLINE2 + (language === 'vi' ? '📝 Đã đổi tên cột thành "' + newTitle + '"' : '📝 Column renamed to "' + newTitle + '"')
      return { type: 'COLUMN_UPDATED', data: { columnId: column._id.toString(), title: newTitle } }
    } catch (err) {
      aiResult.message += errorNote(language, 'Không thể thực hiện do', 'Could not complete the action due to', err)
      return null
    }
  },

  ARCHIVE_COLUMN: async ({ userId, currentBoardId, boardContext, language, aiResult }) => {
    if (!aiResult.payload?.columnTitle) return null
    try {
      if (!currentBoardId || !boardContext) throw new Error(noBoardMsg(language))
      const column = (boardContext.columns || []).find((c) => c.title.toLowerCase() === String(aiResult.payload.columnTitle).toLowerCase())
      if (!column) throw new Error('Column not found in the current board')
      await columnService.archiveColumn(userId, column._id.toString())
      aiResult.message += NEWLINE2 + (language === 'vi' ? '📦 Đã lưu trữ cột "' + column.title + '" (có thể khôi phục)' : '📦 Column "' + column.title + '" archived (restorable)')
      return { type: 'COLUMN_ARCHIVED', data: { columnId: column._id.toString(), title: column.title } }
    } catch (err) {
      aiResult.message += errorNote(language, 'Không thể thực hiện do', 'Could not complete the action due to', err)
      return null
    }
  },

  RESTORE_COLUMN: async ({ userId, currentBoardId, language, aiResult }) => {
    if (!aiResult.payload?.columnTitle) return null
    try {
      if (!currentBoardId) throw new Error(noBoardMsg(language))
      const archived = await boardService.getArchivedItems(userId, currentBoardId)
      const column = (archived.columns || []).find((c) => c.title.toLowerCase() === String(aiResult.payload.columnTitle).toLowerCase())
      if (!column) throw new Error('No archived column matching that title')
      await columnService.restoreColumn(userId, column._id.toString())
      aiResult.message += NEWLINE2 + (language === 'vi' ? '📂 Đã khôi phục cột "' + column.title + '"' : '📂 Column "' + column.title + '" restored')
      return { type: 'COLUMN_RESTORED', data: { columnId: column._id.toString(), title: column.title } }
    } catch (err) {
      aiResult.message += errorNote(language, 'Không thể thực hiện do', 'Could not complete the action due to', err)
      return null
    }
  },

  DELETE_COLUMN: async ({ userId, currentBoardId, boardContext, language, aiResult }) => {
    if (!aiResult.payload?.columnTitle) return null
    try {
      if (!currentBoardId || !boardContext) throw new Error(noBoardMsg(language))
      const column = (boardContext.columns || []).find((c) => c.title.toLowerCase() === String(aiResult.payload.columnTitle).toLowerCase().trim())
      if (!column) throw new Error('Column not found in the current board')
      await columnService.deleteItem(userId, column._id.toString())
      aiResult.message += NEWLINE2 + (language === 'vi'
        ? `🗑️ Đã xóa vĩnh viễn cột "${column.title}" và các thẻ bên trong.`
        : `🗑️ Column "${column.title}" and its cards were permanently deleted.`)
      return { type: 'COLUMN_DELETED', data: { columnId: column._id.toString(), title: column.title } }
    } catch (err) {
      aiResult.message += errorNote(language, 'Không thể xóa cột do', 'Could not delete column due to', err)
      return null
    }
  }
}
