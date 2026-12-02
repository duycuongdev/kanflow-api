import { ObjectId } from 'mongodb'
import { GET_DB } from '~/config/mongodb'

const AI_USAGE_COLLECTION_NAME = 'ai_usage'

const getUtcDateKey = (now = Date.now()) => {
  const d = new Date(now)
  const y = d.getUTCFullYear()
  const m = String(d.getUTCMonth() + 1).padStart(2, '0')
  const day = String(d.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

const getDailyUsageCount = async (userId, now = Date.now()) => {
  const dateKey = getUtcDateKey(now)
  const doc = await GET_DB().collection(AI_USAGE_COLLECTION_NAME).findOne({
    userId: new ObjectId(userId.toString()),
    dateKey
  })
  return doc?.count || 0
}

const incrementDailyUsage = async (userId, now = Date.now()) => {
  const dateKey = getUtcDateKey(now)
  // Tự dọn log sau 7 ngày qua TTL index trên expiresAt
  const expiresAt = new Date(now + 7 * 24 * 60 * 60 * 1000)
  const result = await GET_DB().collection(AI_USAGE_COLLECTION_NAME).findOneAndUpdate(
    {
      userId: new ObjectId(userId.toString()),
      dateKey
    },
    {
      $inc: { count: 1 },
      $set: { updatedAt: now },
      $setOnInsert: {
        createdAt: now,
        expiresAt
      }
    },
    { upsert: true, returnDocument: 'after' }
  )
  return result?.count || 1
}

export const aiUsageModel = {
  AI_USAGE_COLLECTION_NAME,
  getUtcDateKey,
  getDailyUsageCount,
  incrementDailyUsage
}
