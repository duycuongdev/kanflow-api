import Joi from 'joi'
import { ObjectId } from 'mongodb'
import { GET_DB } from '~/config/mongodb'
import { OBJECT_ID_RULE, OBJECT_ID_RULE_MESSAGE } from '~/utils/validators'
import {
  PLAN_IDS,
  PLAN_TIERS,
  SUBSCRIPTION_STATUS,
  SUPPORTED_CURRENCIES,
  PAYMENT_PROVIDERS
} from '~/utils/plans'

const SUBSCRIPTION_COLLECTION_NAME = 'subscriptions'
const SUBSCRIPTION_COLLECTION_SCHEMA = Joi.object({
  userId: Joi.string().required().pattern(OBJECT_ID_RULE).message(OBJECT_ID_RULE_MESSAGE),
  plan: Joi.string().valid(...Object.values(PLAN_IDS)).default(PLAN_IDS.FREE),
  tier: Joi.string().valid(...Object.values(PLAN_TIERS)).default(PLAN_TIERS.FREE),
  status: Joi.string().valid(...Object.values(SUBSCRIPTION_STATUS)).default(SUBSCRIPTION_STATUS.ACTIVE),
  billingCycle: Joi.string().valid('monthly', 'yearly', 'lifetime').allow(null).default(null),
  currency: Joi.string().valid(...Object.values(SUPPORTED_CURRENCIES)).allow(null).default(null),
  paymentProvider: Joi.string().valid(...Object.values(PAYMENT_PROVIDERS)).allow(null).default(null),
  externalSubscriptionId: Joi.string().allow(null).default(null),
  lastOrderId: Joi.string().allow(null).default(null),
  startDate: Joi.date().timestamp('javascript').allow(null).default(null),
  endDate: Joi.date().timestamp('javascript').allow(null).default(null),
  cancelAtPeriodEnd: Joi.boolean().default(false),
  createdAt: Joi.date().timestamp('javascript').default(Date.now),
  updatedAt: Joi.date().timestamp('javascript').default(null)
})

const findByUserId = async (userId, { session } = {}) => {
  if (!userId || !ObjectId.isValid(userId.toString())) return null
  return await GET_DB().collection(SUBSCRIPTION_COLLECTION_NAME).findOne(
    { userId: new ObjectId(userId.toString()) },
    { session }
  )
}

const findByExternalSubscriptionId = async (externalSubscriptionId, { session } = {}) => {
  if (!externalSubscriptionId) return null
  return await GET_DB().collection(SUBSCRIPTION_COLLECTION_NAME).findOne(
    { externalSubscriptionId: String(externalSubscriptionId) },
    { session }
  )
}

const findManyByUserIds = async (userIds = []) => {
  const validObjectIds = userIds
    .filter(id => id && ObjectId.isValid(id.toString()))
    .map(id => new ObjectId(id.toString()))
  if (validObjectIds.length === 0) return []
  return await GET_DB().collection(SUBSCRIPTION_COLLECTION_NAME).find({
    userId: { $in: validObjectIds }
  }).toArray()
}

/**
 * Kích hoạt hoặc gia hạn gói Pro cho user một cách nguyên tử (hỗ trợ chạy trong MongoDB transaction):
 * - Nếu user đang có Pro còn hạn và mua gói có thời hạn -> cộng dồn thời gian vào endDate hiện tại
 * - Nếu mua gói Lifetime -> endDate = null (trọn đời)
 */
const upsertProSubscription = async (userId, {
  plan,
  billingCycle,
  durationMs,
  currency,
  paymentProvider,
  externalSubscriptionId = null,
  lastOrderId = null
}, { session } = {}) => {
  const now = Date.now()
  const userObjectId = new ObjectId(userId.toString())
  const existing = await GET_DB().collection(SUBSCRIPTION_COLLECTION_NAME).findOne(
    { userId: userObjectId },
    { session }
  )

  let startDate = now
  let endDate = null

  if (plan === PLAN_IDS.PRO_LIFETIME || billingCycle === 'lifetime') {
    endDate = null
  } else {
    const existingEnd = existing?.tier === PLAN_TIERS.PRO && existing?.endDate ? Number(existing.endDate) : 0
    const baseTime = existingEnd > now ? existingEnd : now
    startDate = existing?.startDate && existingEnd > now ? Number(existing.startDate) : now
    endDate = baseTime + Number(durationMs || 0)
  }

  // Nếu user vốn đã ở gói Pro Lifetime thì giữ nguyên trạng thái lifetime trừ khi hạ cấp thủ công
  if (existing?.plan === PLAN_IDS.PRO_LIFETIME && existing?.status === SUBSCRIPTION_STATUS.ACTIVE) {
    endDate = null
  }

  const updateFields = {
    userId: userObjectId,
    plan: existing?.plan === PLAN_IDS.PRO_LIFETIME ? PLAN_IDS.PRO_LIFETIME : plan,
    tier: PLAN_TIERS.PRO,
    status: SUBSCRIPTION_STATUS.ACTIVE,
    billingCycle: existing?.plan === PLAN_IDS.PRO_LIFETIME ? 'lifetime' : billingCycle,
    currency: currency || existing?.currency || null,
    paymentProvider: paymentProvider || existing?.paymentProvider || null,
    externalSubscriptionId: externalSubscriptionId ?? existing?.externalSubscriptionId ?? null,
    lastOrderId: lastOrderId || existing?.lastOrderId || null,
    startDate,
    endDate,
    cancelAtPeriodEnd: false,
    updatedAt: now
  }

  const result = await GET_DB().collection(SUBSCRIPTION_COLLECTION_NAME).findOneAndUpdate(
    { userId: userObjectId },
    {
      $set: updateFields,
      $setOnInsert: { createdAt: now }
    },
    { upsert: true, returnDocument: 'after', session }
  )

  return result
}

const markExpired = async (userId) => {
  const now = Date.now()
  return await GET_DB().collection(SUBSCRIPTION_COLLECTION_NAME).findOneAndUpdate(
    {
      userId: new ObjectId(userId.toString()),
      tier: PLAN_TIERS.PRO,
      endDate: { $ne: null, $lt: now }
    },
    {
      $set: {
        tier: PLAN_TIERS.FREE,
        plan: PLAN_IDS.FREE,
        status: SUBSCRIPTION_STATUS.EXPIRED,
        updatedAt: now
      }
    },
    { returnDocument: 'after' }
  )
}

const renewSubscription = async (userId, { periodEndMs = null, durationMs = null } = {}, { session } = {}) => {
  const now = Date.now()
  const existing = await findByUserId(userId, { session })
  if (!existing) return null

  let nextEndDate = periodEndMs && Number.isFinite(periodEndMs) ? Number(periodEndMs) : null
  if (!nextEndDate) {
    const baseTime = existing.endDate && Number(existing.endDate) > now ? Number(existing.endDate) : now
    const fallbackDuration = durationMs || (existing.billingCycle === 'yearly' ? 365 : 30) * 24 * 60 * 60 * 1000
    nextEndDate = baseTime + fallbackDuration
  }

  return await GET_DB().collection(SUBSCRIPTION_COLLECTION_NAME).findOneAndUpdate(
    { userId: new ObjectId(userId.toString()) },
    {
      $set: {
        tier: PLAN_TIERS.PRO,
        status: SUBSCRIPTION_STATUS.ACTIVE,
        endDate: existing.plan === PLAN_IDS.PRO_LIFETIME ? null : nextEndDate,
        cancelAtPeriodEnd: false,
        updatedAt: now
      }
    },
    { returnDocument: 'after', session }
  )
}

const markCancelAtPeriodEnd = async (userId, cancelAtPeriodEnd = true, { session } = {}) => {
  return await GET_DB().collection(SUBSCRIPTION_COLLECTION_NAME).findOneAndUpdate(
    { userId: new ObjectId(userId.toString()) },
    {
      $set: {
        cancelAtPeriodEnd: Boolean(cancelAtPeriodEnd),
        updatedAt: Date.now()
      }
    },
    { returnDocument: 'after', session }
  )
}

const revokeSubscription = async (userId, nextStatus = SUBSCRIPTION_STATUS.CANCELED, { session } = {}) => {
  return await GET_DB().collection(SUBSCRIPTION_COLLECTION_NAME).findOneAndUpdate(
    { userId: new ObjectId(userId.toString()) },
    {
      $set: {
        tier: PLAN_TIERS.FREE,
        plan: PLAN_IDS.FREE,
        status: nextStatus,
        cancelAtPeriodEnd: false,
        updatedAt: Date.now()
      }
    },
    { returnDocument: 'after', session }
  )
}

const countActivePro = async () => {
  const now = Date.now()
  return await GET_DB().collection(SUBSCRIPTION_COLLECTION_NAME).countDocuments({
    tier: PLAN_TIERS.PRO,
    status: SUBSCRIPTION_STATUS.ACTIVE,
    $or: [{ endDate: null }, { endDate: { $gte: now } }]
  })
}

export const subscriptionModel = {
  SUBSCRIPTION_COLLECTION_NAME,
  SUBSCRIPTION_COLLECTION_SCHEMA,
  findByUserId,
  findByExternalSubscriptionId,
  findManyByUserIds,
  upsertProSubscription,
  markExpired,
  renewSubscription,
  markCancelAtPeriodEnd,
  revokeSubscription,
  countActivePro
}
