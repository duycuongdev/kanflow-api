import { randomUUID } from 'crypto'
import { boardService } from '~/services/boardService'
import { cardService } from '~/services/cardService'
import { userModel } from '~/models/userModel'
import { NEWLINE2, noBoardMsg, errorNote, findBoardCard, dayjsFmt } from './aiHelpers'

const updateDueDateOrReminder = async ({ userId, currentBoardId, boardContext, language, offsetMinutes, aiResult }) => {
  if (!aiResult.payload) return null
  try {
    if (!currentBoardId || !boardContext) {
      throw new Error(language === 'vi'
        ? 'Bạn cần mở một bảng trước khi đặt hạn chót hoặc nhắc nhở cho card.'
        : 'Open a board first before setting card deadlines or reminders.')
    }

    const boardCards = (boardContext.columns || [])
      .flatMap((col) => (col.cards || []).map((c) => ({ ...c, columnTitle: col.title })))

    let rawUpdates = []
    const payload = aiResult.payload
    const isAllFlag = (title) => {
      const t = String(title || '').trim().toLowerCase()
      return t === 'all' || t === '*' || t === 'all cards' || t === 'all card' || t === 'tất cả' || t === 'toàn bộ'
    }

    if (Array.isArray(payload.updates) && payload.updates.length > 0) {
      const allItem = payload.updates.find((u) => isAllFlag(u.title))
      if (allItem) {
        rawUpdates = boardCards.map((c) => ({
          title: c.title,
          dueDateISO: allItem?.dueDateISO,
          reminderMinutes: allItem?.reminderMinutes !== undefined ? allItem.reminderMinutes : payload.reminderMinutes
        }))
      } else {
        rawUpdates = payload.updates
      }
    } else if (
      payload.allCards === true ||
      payload.cardTitles?.includes('all') ||
      payload.cardTitles?.includes('*') ||
      (!payload.cardTitles && payload.reminderMinutes !== undefined)
    ) {
      rawUpdates = boardCards.map((c) => ({
        title: c.title,
        reminderMinutes: payload.reminderMinutes,
        dueDateISO: payload.dueDateISO
      }))
    } else if (Array.isArray(payload.cardTitles)) {
      rawUpdates = payload.cardTitles.map((t) => ({
        title: t,
        reminderMinutes: payload.reminderMinutes,
        dueDateISO: payload.dueDateISO
      }))
    }

    const updated = []
    const notFound = []
    const invalidDates = []

    for (const upd of rawUpdates) {
      const title = String(upd.title || '').trim()
      if (!title) continue
      const card = boardCards.find((c) => c.title.toLowerCase() === title.toLowerCase())
      if (!card) {
        notFound.push(title)
        continue
      }

      const updateData = {}
      if (upd.dueDateISO) {
        const dueDate = Date.parse(upd.dueDateISO)
        if (Number.isNaN(dueDate)) {
          invalidDates.push(title)
          continue
        }
        updateData.dueDate = dueDate
      }

      if (upd.reminderMinutes !== undefined) {
        updateData.reminderMinutes = (upd.reminderMinutes === null || upd.reminderMinutes === -1)
          ? null
          : Number(upd.reminderMinutes)
      }

      if (Object.keys(updateData).length === 0) continue

      await cardService.update(card._id.toString(), updateData, undefined, { _id: userId })
      updated.push({
        title: card.title,
        dueDate: updateData.dueDate || card.dueDate,
        reminderMinutes: updateData.reminderMinutes !== undefined ? updateData.reminderMinutes : card.reminderMinutes,
        columnTitle: card.columnTitle
      })
    }

    const reminderDesc = (mins) => {
      if (mins === null || mins === -1) return language === 'vi' ? 'tắt nhắc' : 'no reminder'
      if (mins === 0) return language === 'vi' ? 'đúng giờ' : 'at due time'
      if (mins < 60) return language === 'vi' ? `trước ${mins} phút` : `${mins}m before`
      if (mins < 1440) return language === 'vi' ? `trước ${mins / 60} giờ` : `${mins / 60}h before`
      return language === 'vi' ? `trước ${mins / 1440} ngày` : `${mins / 1440}d before`
    }

    let summary = ''
    if (updated.length > 0) {
      const details = updated.map((u) => {
        let s = `"${u.title}"`
        const parts = []
        if (u.dueDate) parts.push(dayjsFmt(u.dueDate, offsetMinutes))
        if (u.reminderMinutes !== undefined) parts.push(reminderDesc(u.reminderMinutes))
        if (parts.length > 0) s += ` (${parts.join(', ')})`
        return s
      }).join(', ')

      summary = language === 'vi'
        ? `\n\n⏰ Đã cập nhật hạn chót / nhắc nhở cho ${updated.length} card: ${details}`
        : `\n\n⏰ Updated due date / reminder for ${updated.length} cards: ${details}`
    }

    if (notFound.length > 0) {
      summary += language === 'vi' ? '. Không tìm thấy: ' + notFound.join(', ') : '. Not found: ' + notFound.join(', ')
    }
    if (invalidDates.length > 0) {
      summary += language === 'vi' ? '. Ngày không hợp lệ: ' + invalidDates.join(', ') : '. Invalid dates: ' + invalidDates.join(', ')
    }
    aiResult.message += summary

    return {
      type: 'CARDS_DUE_DATE_UPDATED',
      data: { updatedCount: updated.length, updated, notFound, invalidDates }
    }
  } catch (err) {
    aiResult.message += errorNote(language, 'Lưu ý: Không thể cập nhật do', 'Note: Could not update due dates/reminders due to', err)
    return null
  }
}

export const cardHandlers = {
  CREATE_CARD: async ({ userId, currentBoardId, boardContext, language, aiResult }) => {
    if (!aiResult.payload?.title) return null
    try {
      const targetBoardId = aiResult.payload.boardId || currentBoardId
      let targetColumnId = aiResult.payload.columnId

      if ((!targetColumnId || targetColumnId === 'null') && boardContext?.columns?.length > 0) {
        targetColumnId = boardContext.columns[0]._id.toString()
      }

      if (!targetBoardId || !targetColumnId) return null
      const createdCard = await cardService.createNew(userId, {
        boardId: targetBoardId,
        columnId: targetColumnId.toString(),
        title: aiResult.payload.title,
        description: aiResult.payload.description || '',
        labels: aiResult.payload.labels || [],
        checklists: aiResult.payload.checklists || []
      })
      return { type: 'CARD_CREATED', data: createdCard }
    } catch (err) {
      aiResult.message += errorNote(language, 'Lưu ý: Không thể tự động tạo thẻ do', 'Note: Could not automatically create card due to', err)
      return null
    }
  },

  UPDATE_CARD_DUE_DATE: updateDueDateOrReminder,
  UPDATE_CARD_REMINDER: updateDueDateOrReminder,

  UPDATE_CARD: async ({ userId, currentBoardId, boardContext, language, aiResult }) => {
    if (!(aiResult.payload?.cardTitle && (aiResult.payload?.newTitle || aiResult.payload?.newDescription))) return null
    try {
      if (!currentBoardId || !boardContext) throw new Error(noBoardMsg(language))
      const card = findBoardCard(boardContext, aiResult.payload.cardTitle)
      if (!card) throw new Error('Card not found in the current board')
      const updateData = {}
      if (aiResult.payload.newTitle) updateData.title = String(aiResult.payload.newTitle).trim()
      if (aiResult.payload.newDescription !== undefined) updateData.description = String(aiResult.payload.newDescription)
      if (Object.keys(updateData).length === 0) throw new Error('Nothing to update')
      await cardService.update(card._id.toString(), updateData, undefined, { _id: userId })
      aiResult.message += NEWLINE2 + (language === 'vi' ? '📝 Đã cập nhật card "' + (updateData.title || card.title) + '"' : '📝 Card "' + (updateData.title || card.title) + '" updated')
      return { type: 'CARD_UPDATED', data: { cardId: card._id.toString(), title: updateData.title || card.title } }
    } catch (err) {
      aiResult.message += errorNote(language, 'Không thể thực hiện do', 'Could not complete the action due to', err)
      return null
    }
  },

  ARCHIVE_CARD: async ({ userId, currentBoardId, boardContext, language, aiResult }) => {
    if (!aiResult.payload?.cardTitle) return null
    try {
      if (!currentBoardId || !boardContext) throw new Error(noBoardMsg(language))
      const card = findBoardCard(boardContext, aiResult.payload.cardTitle)
      if (!card) throw new Error('Card not found in the current board')
      await cardService.archiveCard(userId, card._id.toString())
      aiResult.message += NEWLINE2 + (language === 'vi' ? '📦 Đã lưu trữ card "' + card.title + '" (có thể khôi phục)' : '📦 Card "' + card.title + '" archived (restorable)')
      return { type: 'CARD_ARCHIVED', data: { cardId: card._id.toString(), title: card.title } }
    } catch (err) {
      aiResult.message += errorNote(language, 'Không thể thực hiện do', 'Could not complete the action due to', err)
      return null
    }
  },

  RESTORE_CARD: async ({ userId, currentBoardId, language, aiResult }) => {
    if (!aiResult.payload?.cardTitle) return null
    try {
      if (!currentBoardId) throw new Error(noBoardMsg(language))
      const archived = await boardService.getArchivedItems(userId, currentBoardId)
      const card = (archived.cards || []).find((c) => c.title.toLowerCase() === String(aiResult.payload.cardTitle).toLowerCase())
      if (!card) throw new Error('No archived card matching that title')
      await cardService.restoreCard(userId, card._id.toString())
      aiResult.message += NEWLINE2 + (language === 'vi' ? '📂 Đã khôi phục card "' + card.title + '"' : '📂 Card "' + card.title + '" restored')
      return { type: 'CARD_RESTORED', data: { cardId: card._id.toString(), title: card.title } }
    } catch (err) {
      aiResult.message += errorNote(language, 'Không thể thực hiện do', 'Could not complete the action due to', err)
      return null
    }
  },

  ADD_CARD_MEMBER: async ({ userId, currentBoardId, boardContext, language, aiResult }) => {
    if (!(aiResult.payload?.cardTitle && aiResult.payload?.memberEmail)) return null
    try {
      if (!currentBoardId || !boardContext) throw new Error(noBoardMsg(language))
      const card = findBoardCard(boardContext, aiResult.payload.cardTitle)
      if (!card) throw new Error('Card not found in the current board')
      const memberUser = await userModel.findOneByEmail(String(aiResult.payload.memberEmail).trim().toLowerCase())
      if (!memberUser) throw new Error('No user found with that email')
      const isBoardMember = [...(boardContext.ownerIds || []), ...(boardContext.memberIds || [])].some((id) => id.toString() === memberUser._id.toString())
      if (!isBoardMember) throw new Error('That user is not a member of this board yet - invite them to the board first')
      const memberIds = (card.memberIds || []).map((id) => id.toString())
      if (memberIds.includes(memberUser._id.toString())) throw new Error('That user is already a member of this card')
      await cardService.update(card._id.toString(), { memberIds: [...memberIds, memberUser._id.toString()] }, undefined, { _id: userId })
      aiResult.message += NEWLINE2 + (language === 'vi' ? '👥 Đã thêm ' + memberUser.displayName + ' vào card "' + card.title + '"' : '👥 Added ' + memberUser.displayName + ' to the card "' + card.title + '"')
      return { type: 'CARD_MEMBER_ADDED', data: { cardId: card._id.toString(), cardTitle: card.title, memberEmail: memberUser.email, memberName: memberUser.displayName } }
    } catch (err) {
      aiResult.message += errorNote(language, 'Không thể thêm thành viên vào card do', 'Could not add the card member due to', err)
      return null
    }
  },

  REMOVE_CARD_MEMBER: async ({ userId, currentBoardId, boardContext, language, aiResult }) => {
    if (!(aiResult.payload?.cardTitle && aiResult.payload?.memberEmail)) return null
    try {
      if (!currentBoardId || !boardContext) throw new Error(noBoardMsg(language))
      const card = findBoardCard(boardContext, aiResult.payload.cardTitle)
      if (!card) throw new Error('Card not found in the current board')
      const memberUser = await userModel.findOneByEmail(String(aiResult.payload.memberEmail).trim().toLowerCase())
      if (!memberUser) throw new Error('No user found with that email')
      const memberIds = (card.memberIds || []).map((id) => id.toString())
      if (!memberIds.includes(memberUser._id.toString())) throw new Error('That user is not a member of this card')
      await cardService.update(card._id.toString(), { memberIds: memberIds.filter((id) => id !== memberUser._id.toString()) }, undefined, { _id: userId })
      aiResult.message += NEWLINE2 + (language === 'vi' ? '👤 Đã xóa ' + memberUser.displayName + ' khỏi card "' + card.title + '"' : '👤 Removed ' + memberUser.displayName + ' from the card "' + card.title + '"')
      return { type: 'CARD_MEMBER_REMOVED', data: { cardId: card._id.toString(), cardTitle: card.title, memberEmail: memberUser.email, memberName: memberUser.displayName } }
    } catch (err) {
      aiResult.message += errorNote(language, 'Không thể xóa thành viên khỏi card do', 'Could not remove the card member due to', err)
      return null
    }
  },

  MOVE_CARD: async ({ userId, currentBoardId, boardContext, language, aiResult }) => {
    if (!aiResult.payload?.targetColumnTitle) return null
    try {
      if (!currentBoardId || !boardContext) throw new Error(noBoardMsg(language))
      const targetColName = String(aiResult.payload.targetColumnTitle).trim().toLowerCase()
      const targetColumn = (boardContext.columns || []).find((c) => {
        const t = c.title.toLowerCase()
        return t === targetColName || t.includes(targetColName) || targetColName.includes(t)
      })
      if (!targetColumn) throw new Error('Target column not found in the current board')

      const cardTitleRaw = String(aiResult.payload.cardTitle || '').trim().toLowerCase()
      const isAll = cardTitleRaw === 'all' || cardTitleRaw === 'toàn bộ' || cardTitleRaw === 'tất cả' || cardTitleRaw === '*'

      let cardsToMove = []
      if (isAll && aiResult.payload.sourceColumnTitle) {
        const srcColName = String(aiResult.payload.sourceColumnTitle).trim().toLowerCase()
        const srcCol = (boardContext.columns || []).find((c) => {
          const t = c.title.toLowerCase()
          return t === srcColName || t.includes(srcColName) || srcColName.includes(t)
        })
        if (srcCol) {
          cardsToMove = (srcCol.cards || []).map((c) => ({ card: c, sourceColumn: srcCol }))
        }
      } else if (Array.isArray(aiResult.payload.cardTitles) && aiResult.payload.cardTitles.length > 0) {
        for (const t of aiResult.payload.cardTitles) {
          const tLower = String(t).trim().toLowerCase()
          const found = (boardContext.columns || []).flatMap((col) => (col.cards || []).map((c) => ({ card: c, sourceColumn: col }))).find((item) => {
            const ct = item.card.title.toLowerCase()
            return ct === tLower || ct.includes(tLower) || tLower.includes(ct)
          })
          if (found) cardsToMove.push(found)
        }
      } else if (aiResult.payload.cardTitle) {
        const found = (boardContext.columns || []).flatMap((col) => (col.cards || []).map((c) => ({ card: c, sourceColumn: col }))).find((item) => {
          const ct = item.card.title.toLowerCase()
          return ct === cardTitleRaw || ct.includes(cardTitleRaw) || cardTitleRaw.includes(ct)
        })
        if (found) cardsToMove.push(found)
      }

      if (cardsToMove.length === 0) throw new Error('No matching cards found to move')

      const colOrderMap = {}
      boardContext.columns.forEach((col) => {
        colOrderMap[col._id.toString()] = [...(col.cardOrderIds || []).map((id) => id.toString())]
      })

      const movedCards = []
      for (const { card, sourceColumn } of cardsToMove) {
        if (sourceColumn._id.toString() === targetColumn._id.toString()) continue

        const prevColId = sourceColumn._id.toString()
        const nextColId = targetColumn._id.toString()

        colOrderMap[prevColId] = colOrderMap[prevColId].filter((id) => id !== card._id.toString())
        colOrderMap[nextColId] = [...colOrderMap[nextColId].filter((id) => id !== card._id.toString()), card._id.toString()]

        await boardService.moveCardToDifferentColumn(userId, {
          currentCardId: card._id.toString(),
          prevColumnId: prevColId,
          prevCardOrderIds: colOrderMap[prevColId],
          nextColumnId: nextColId,
          nextCardOrderIds: colOrderMap[nextColId]
        })
        movedCards.push(card.title)
      }

      aiResult.message += NEWLINE2 + (language === 'vi'
        ? `🔄 Đã chuyển ${movedCards.length} thẻ (${movedCards.join(', ')}) sang cột "${targetColumn.title}".`
        : `🔄 Moved ${movedCards.length} card(s) (${movedCards.join(', ')}) to column "${targetColumn.title}".`)
      return {
        type: 'CARD_MOVED',
        data: { movedCount: movedCards.length, cards: movedCards, targetColumnTitle: targetColumn.title }
      }
    } catch (err) {
      aiResult.message += errorNote(language, 'Không thể di chuyển thẻ do', 'Could not move card due to', err)
      return null
    }
  },

  DELETE_CARD: async ({ userId, currentBoardId, boardContext, language, aiResult }) => {
    if (!aiResult.payload?.cardTitle) return null
    try {
      if (!currentBoardId || !boardContext) throw new Error(noBoardMsg(language))
      const card = findBoardCard(boardContext, aiResult.payload.cardTitle, true)
      if (!card) throw new Error('Card not found in the current board')
      await cardService.deleteItem(card._id.toString(), userId)
      aiResult.message += NEWLINE2 + (language === 'vi'
        ? `🗑️ Đã xóa vĩnh viễn thẻ "${card.title}".`
        : `🗑️ Card "${card.title}" was permanently deleted.`)
      return { type: 'CARD_DELETED', data: { cardId: card._id.toString(), title: card.title } }
    } catch (err) {
      aiResult.message += errorNote(language, 'Không thể xóa thẻ do', 'Could not delete card due to', err)
      return null
    }
  },

  ADD_CARD_LABEL: async ({ userId, currentBoardId, boardContext, language, aiResult }) => {
    if (!aiResult.payload?.cardTitle) return null
    try {
      if (!currentBoardId || !boardContext) throw new Error(noBoardMsg(language))
      const card = findBoardCard(boardContext, aiResult.payload.cardTitle, true)
      if (!card) throw new Error('Card not found in the current board')

      let labelsToAdd = []
      if (Array.isArray(aiResult.payload.labels)) {
        labelsToAdd = aiResult.payload.labels.map((l) => ({
          title: String(l.title || '').trim(),
          color: String(l.color || '#0052cc').trim()
        }))
      } else if (aiResult.payload.labelTitle || aiResult.payload.color) {
        labelsToAdd = [{
          title: String(aiResult.payload.labelTitle || '').trim(),
          color: String(aiResult.payload.color || '#0052cc').trim()
        }]
      }
      if (labelsToAdd.length === 0) throw new Error('No label data provided')

      const merged = [...(card.labels || [])]
      for (const l of labelsToAdd) {
        if (!merged.some((el) => el.title === l.title && el.color === l.color)) {
          merged.push(l)
        }
      }

      await cardService.update(card._id.toString(), { labels: merged }, undefined, { _id: userId })
      aiResult.message += NEWLINE2 + (language === 'vi'
        ? `🏷️ Đã gắn nhãn (${labelsToAdd.map((l) => l.title || l.color).join(', ')}) vào thẻ "${card.title}".`
        : `🏷️ Added label(s) (${labelsToAdd.map((l) => l.title || l.color).join(', ')}) to card "${card.title}".`)
      return { type: 'CARD_LABEL_ADDED', data: { cardId: card._id.toString(), cardTitle: card.title, labels: merged } }
    } catch (err) {
      aiResult.message += errorNote(language, 'Không thể thêm nhãn do', 'Could not add label due to', err)
      return null
    }
  },

  ADD_CHECKLIST: async ({ userId, currentBoardId, boardContext, language, aiResult }) => {
    if (!aiResult.payload?.cardTitle) return null
    try {
      if (!currentBoardId || !boardContext) throw new Error(noBoardMsg(language))
      const card = findBoardCard(boardContext, aiResult.payload.cardTitle, true)
      if (!card) throw new Error('Card not found in the current board')

      const clTitle = String(aiResult.payload.checklistTitle || (language === 'vi' ? 'Checklist công việc' : 'Checklist')).trim()
      const rawItems = Array.isArray(aiResult.payload.items) ? aiResult.payload.items : []
      const items = rawItems.map((it) => {
        if (typeof it === 'string') {
          return { _id: randomUUID(), title: it.trim(), isDone: false, memberIds: [], attachments: [] }
        }
        return {
          _id: randomUUID(),
          title: String(it.title || '').trim(),
          isDone: Boolean(it.isDone),
          memberIds: [],
          attachments: []
        }
      }).filter((it) => it.title)

      const newChecklist = { _id: randomUUID(), title: clTitle, memberIds: [], items }
      const updatedChecklists = [...(card.checklists || []), newChecklist]
      await cardService.update(card._id.toString(), { checklists: updatedChecklists }, undefined, { _id: userId })
      aiResult.message += NEWLINE2 + (language === 'vi'
        ? `✅ Đã thêm checklist "${clTitle}" với ${items.length} mục vào thẻ "${card.title}".`
        : `✅ Added checklist "${clTitle}" with ${items.length} item(s) to card "${card.title}".`)
      return { type: 'CHECKLIST_ADDED', data: { cardId: card._id.toString(), cardTitle: card.title, checklist: newChecklist } }
    } catch (err) {
      aiResult.message += errorNote(language, 'Không thể thêm checklist do', 'Could not add checklist due to', err)
      return null
    }
  },

  CHECK_CHECKLIST_ITEM: async ({ userId, currentBoardId, boardContext, language, aiResult }) => {
    if (!(aiResult.payload?.cardTitle && aiResult.payload?.itemTitle)) return null
    try {
      if (!currentBoardId || !boardContext) throw new Error(noBoardMsg(language))
      const card = findBoardCard(boardContext, aiResult.payload.cardTitle, true)
      if (!card) throw new Error('Card not found in the current board')

      const targetItemName = String(aiResult.payload.itemTitle).trim().toLowerCase()
      const targetStatus = aiResult.payload.isDone !== false
      let found = false
      let foundTitle = ''

      const updatedChecklists = (card.checklists || []).map((cl) => ({
        ...cl,
        items: (cl.items || []).map((it) => {
          const itTitle = String(it.title || '').trim().toLowerCase()
          if (itTitle === targetItemName || itTitle.includes(targetItemName) || targetItemName.includes(itTitle)) {
            found = true
            foundTitle = it.title
            return { ...it, isDone: targetStatus }
          }
          return it
        })
      }))

      if (!found) throw new Error(`Subtask item "${aiResult.payload.itemTitle}" not found in card checklists`)

      await cardService.update(card._id.toString(), { checklists: updatedChecklists }, undefined, { _id: userId })
      aiResult.message += NEWLINE2 + (language === 'vi'
        ? `✔️ Đã đánh dấu ${targetStatus ? 'hoàn thành' : 'chưa hoàn thành'} mục "${foundTitle}" trong thẻ "${card.title}".`
        : `✔️ Marked item "${foundTitle}" as ${targetStatus ? 'completed' : 'uncompleted'} in card "${card.title}".`)
      return { type: 'CHECKLIST_ITEM_UPDATED', data: { cardId: card._id.toString(), cardTitle: card.title, itemTitle: foundTitle, isDone: targetStatus } }
    } catch (err) {
      aiResult.message += errorNote(language, 'Không thể cập nhật mục checklist do', 'Could not update checklist item due to', err)
      return null
    }
  },

  ADD_CARD_COMMENT: async ({ userId, currentBoardId, boardContext, language, aiResult }) => {
    if (!(aiResult.payload?.cardTitle && aiResult.payload?.content)) return null
    try {
      if (!currentBoardId || !boardContext) throw new Error(noBoardMsg(language))
      const card = findBoardCard(boardContext, aiResult.payload.cardTitle, true)
      if (!card) throw new Error('Card not found in the current board')

      const commentContent = String(aiResult.payload.content).trim()
      if (!commentContent) throw new Error('Comment content is empty')

      const currentUser = await userModel.findOneById(userId)
      if (!currentUser) throw new Error('User not found')

      await cardService.update(card._id.toString(), { commentToAdd: { content: commentContent } }, undefined, currentUser)
      aiResult.message += NEWLINE2 + (language === 'vi'
        ? `💬 Đã thêm bình luận vào thẻ "${card.title}".`
        : `💬 Added comment to card "${card.title}".`)
      return { type: 'CARD_COMMENT_ADDED', data: { cardId: card._id.toString(), cardTitle: card.title, content: commentContent } }
    } catch (err) {
      aiResult.message += errorNote(language, 'Không thể thêm bình luận do', 'Could not add comment due to', err)
      return null
    }
  }
}
