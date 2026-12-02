import { GET_DB } from '~/config/mongodb'

const WEBHOOK_EVENT_COLLECTION_NAME = 'webhook_events'

/**
 * Lưu dấu webhook đã xử lý bằng unique index (provider + eventId)
 * để chống xử lý trùng khi cổng thanh toán gửi lại cùng một sự kiện.
 * Trả về true nếu đây là sự kiện mới, false nếu đã từng xử lý.
 */
const tryClaimEvent = async ({ provider, eventId, eventType = '' }) => {
  if (!provider || !eventId) return true
  const now = Date.now()
  const expiresAt = new Date(now + 90 * 24 * 60 * 60 * 1000)

  try {
    await GET_DB().collection(WEBHOOK_EVENT_COLLECTION_NAME).insertOne({
      provider: String(provider),
      eventId: String(eventId),
      eventType: String(eventType),
      receivedAt: now,
      expiresAt
    })
    return true
  } catch (error) {
    if (error?.code === 11000) {
      return false
    }
    throw error
  }
}

export const webhookEventModel = {
  WEBHOOK_EVENT_COLLECTION_NAME,
  tryClaimEvent
}
