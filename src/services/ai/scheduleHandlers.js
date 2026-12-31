import { GET_DB } from '~/config/mongodb'
import { ObjectId } from 'mongodb'
import { scheduleService } from '~/services/scheduleService'
import { NEWLINE2, escapeRegex, errorNote } from './aiHelpers'

export const scheduleHandlers = {
  CREATE_SCHEDULE: async ({ userId, language, aiResult }) => {
    if (!aiResult.payload?.title) return null
    try {
      const startAt = Date.parse(aiResult.payload.startAtISO)
      const endAt = Date.parse(aiResult.payload.endAtISO)

      if (Number.isNaN(startAt) || Number.isNaN(endAt)) {
        throw new Error('Invalid schedule datetime (startAtISO/endAtISO)')
      }
      if (endAt <= startAt) {
        throw new Error('Schedule end time must be after start time')
      }

      const createdEntry = await scheduleService.createNewEntry({
        title: aiResult.payload.title,
        description: aiResult.payload.description || '',
        startAt,
        endAt,
        colorKey: aiResult.payload.colorKey
      }, userId)

      return { type: 'SCHEDULE_CREATED', data: createdEntry }
    } catch (err) {
      aiResult.message += errorNote(language, 'Lưu ý: Không thể tự động tạo lịch do', 'Note: Could not automatically create schedule due to', err)
      return null
    }
  },

  DELETE_SCHEDULE: async ({ userId, language, aiResult }) => {
    if (!aiResult.payload?.scheduleTitle) return null
    try {
      const rawTitle = String(aiResult.payload.scheduleTitle).trim()
      const regexPattern = escapeRegex(rawTitle)
      const entry = await GET_DB().collection('schedules').findOne({
        userId: new ObjectId(userId),
        _destroy: { $ne: true },
        title: { $regex: new RegExp(regexPattern, 'i') }
      })
      if (!entry) throw new Error(language === 'vi' ? 'Không tìm thấy lịch có tiêu đề tương ứng' : 'Schedule event not found')

      await scheduleService.deleteEntry(userId, entry._id.toString())
      aiResult.message += NEWLINE2 + (language === 'vi'
        ? `🗑️ Đã xóa sự kiện lịch "${entry.title}".`
        : `🗑️ Deleted schedule event "${entry.title}".`)
      return { type: 'SCHEDULE_DELETED', data: { _id: entry._id.toString(), title: entry.title } }
    } catch (err) {
      aiResult.message += errorNote(language, 'Không thể xóa lịch do', 'Could not delete schedule due to', err)
      return null
    }
  }
}
