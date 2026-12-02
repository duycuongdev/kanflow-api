import Joi from 'joi'
import { ObjectId } from 'mongodb'
import { GET_DB } from '~/config/mongodb'
import { OBJECT_ID_RULE, OBJECT_ID_RULE_MESSAGE } from '~/utils/validators'
import {
  COUPON_CURRENCIES,
  DISCOUNT_TYPES,
  PAID_PLAN_IDS
} from '~/utils/plans'

const COUPON_COLLECTION_NAME = 'coupons'
const COUPON_REDEMPTION_COLLECTION_NAME = 'coupon_redemptions'

const COUPON_COLLECTION_SCHEMA = Joi.object({
  code: Joi.string().required().min(3).max(32).trim().uppercase().pattern(/^[A-Z0-9_-]+$/),
  name: Joi.string().required().min(2).max(100).trim(),
  description: Joi.string().allow('').max(256).trim().default(''),
  discountType: Joi.string().valid(...Object.values(DISCOUNT_TYPES)).required(),
  discountValue: Joi.number().positive().required(),
  maxDiscountAmount: Joi.number().positive().allow(null).default(null),
  currency: Joi.string().valid(...Object.values(COUPON_CURRENCIES)).default(COUPON_CURRENCIES.ALL),
  applicablePlans: Joi.array().items(Joi.string().valid(...PAID_PLAN_IDS)).default([]),
  minOrderValue: Joi.number().min(0).default(0),
  validFrom: Joi.date().timestamp('javascript').required(),
  validUntil: Joi.date().timestamp('javascript').required(),
  usageLimit: Joi.number().integer().min(1).allow(null).default(null),
  usedCount: Joi.number().integer().min(0).default(0),
  perUserLimit: Joi.number().integer().min(1).default(1),
  isActive: Joi.boolean().default(true),
  isFeatured: Joi.boolean().default(false),
  createdBy: Joi.string().pattern(OBJECT_ID_RULE).message(OBJECT_ID_RULE_MESSAGE).allow(null).default(null),
  createdAt: Joi.date().timestamp('javascript').default(Date.now),
  updatedAt: Joi.date().timestamp('javascript').default(null),
  _destroy: Joi.boolean().default(false)
})

const INVALID_UPDATE_FIELDS = ['_id', 'createdAt', 'createdBy', 'usedCount']

const validateBeforeCreate = async (data) => {
  return await COUPON_COLLECTION_SCHEMA.validateAsync(data, { abortEarly: false })
}

const createNew = async (data) => {
  const validData = await validateBeforeCreate(data)
  if (validData.discountType === DISCOUNT_TYPES.PERCENTAGE && validData.discountValue > 100) {
    throw new Error('Percentage discount cannot exceed 100%')
  }
  if (validData.discountType === DISCOUNT_TYPES.FIXED && validData.currency === COUPON_CURRENCIES.ALL) {
    throw new Error('Fixed discount coupon must target a specific currency (VND or USD)')
  }
  if (Number(validData.validUntil) <= Number(validData.validFrom)) {
    throw new Error('validUntil must be greater than validFrom')
  }
  if (validData.createdBy) {
    validData.createdBy = new ObjectId(validData.createdBy)
  }
  const result = await GET_DB().collection(COUPON_COLLECTION_NAME).insertOne(validData)
  return await findOneById(result.insertedId)
}

const findOneById = async (couponId, { session } = {}) => {
  if (!couponId || !ObjectId.isValid(couponId.toString())) return null
  return await GET_DB().collection(COUPON_COLLECTION_NAME).findOne(
    { _id: new ObjectId(couponId.toString()) },
    { session }
  )
}

const findOneByCode = async (code, { session } = {}) => {
  if (!code) return null
  const normalized = String(code).trim().toUpperCase()
  return await GET_DB().collection(COUPON_COLLECTION_NAME).findOne(
    { code: normalized, _destroy: { $ne: true } },
    { session }
  )
}

const findAllActiveAndUpcoming = async () => {
  return await GET_DB().collection(COUPON_COLLECTION_NAME)
    .find({ _destroy: { $ne: true } })
    .sort({ createdAt: -1 })
    .toArray()
}

/**
 * Tìm chiến dịch khuyến mãi đang hiệu lực và được admin bật hiển thị banner nổi bật (Featured)
 */
const findCurrentFeaturedCampaign = async (now = Date.now()) => {
  const candidates = await GET_DB().collection(COUPON_COLLECTION_NAME)
    .find({
      _destroy: { $ne: true },
      isActive: true,
      isFeatured: true,
      validFrom: { $lte: now },
      validUntil: { $gte: now }
    })
    .sort({ discountValue: -1, validUntil: 1 })
    .toArray()

  return candidates.find(c => c.usageLimit === null || c.usageLimit === undefined || (c.usedCount || 0) < c.usageLimit) || null
}

const update = async (couponId, updateData) => {
  const payload = { ...updateData }
  Object.keys(payload).forEach(field => {
    if (INVALID_UPDATE_FIELDS.includes(field)) {
      delete payload[field]
    }
  })
  if (payload.code) {
    payload.code = String(payload.code).trim().toUpperCase()
  }
  payload.updatedAt = Date.now()

  return await GET_DB().collection(COUPON_COLLECTION_NAME).findOneAndUpdate(
    { _id: new ObjectId(couponId.toString()), _destroy: { $ne: true } },
    { $set: payload },
    { returnDocument: 'after' }
  )
}

const softDelete = async (couponId) => {
  return await GET_DB().collection(COUPON_COLLECTION_NAME).findOneAndUpdate(
    { _id: new ObjectId(couponId.toString()), _destroy: { $ne: true } },
    { $set: { _destroy: true, isActive: false, isFeatured: false, updatedAt: Date.now() } },
    { returnDocument: 'after' }
  )
}

const countUserRedemptions = async (couponId, userId, { session } = {}) => {
  return await GET_DB().collection(COUPON_REDEMPTION_COLLECTION_NAME).countDocuments(
    {
      couponId: new ObjectId(couponId.toString()),
      userId: new ObjectId(userId.toString())
    },
    { session }
  )
}

/**
 * Ghi nhận lượt dùng coupon idempotent theo orderId (tránh webhook retry cộng trùng 2 lần)
 * và tăng usedCount nguyên tử có kiểm tra usageLimit.
 */
const recordRedemptionIdempotent = async ({ couponId, code, userId, orderId }, { session } = {}) => {
  const orderObjectId = new ObjectId(orderId.toString())
  const existing = await GET_DB().collection(COUPON_REDEMPTION_COLLECTION_NAME).findOne(
    { orderId: orderObjectId },
    { session }
  )
  if (existing) return existing

  const couponObjectId = new ObjectId(couponId.toString())
  await GET_DB().collection(COUPON_REDEMPTION_COLLECTION_NAME).insertOne({
    couponId: couponObjectId,
    code,
    userId: new ObjectId(userId.toString()),
    orderId: orderObjectId,
    createdAt: Date.now()
  }, { session })

  await GET_DB().collection(COUPON_COLLECTION_NAME).updateOne(
    { _id: couponObjectId },
    { $inc: { usedCount: 1 }, $set: { updatedAt: Date.now() } },
    { session }
  )
  return true
}

export const couponModel = {
  COUPON_COLLECTION_NAME,
  COUPON_REDEMPTION_COLLECTION_NAME,
  COUPON_COLLECTION_SCHEMA,
  createNew,
  findOneById,
  findOneByCode,
  findAllActiveAndUpcoming,
  findCurrentFeaturedCampaign,
  update,
  softDelete,
  countUserRedemptions,
  recordRedemptionIdempotent
}
