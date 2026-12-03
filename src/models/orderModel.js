import Joi from 'joi'
import { ObjectId } from 'mongodb'
import { GET_DB } from '~/config/mongodb'
import { OBJECT_ID_RULE, OBJECT_ID_RULE_MESSAGE } from '~/utils/validators'
import {
  PAID_PLAN_IDS,
  SUPPORTED_CURRENCIES,
  PAYMENT_PROVIDERS,
  ORDER_STATUS
} from '~/utils/plans'

const ORDER_COLLECTION_NAME = 'orders'

const ORDER_COLLECTION_SCHEMA = Joi.object({
  orderNumber: Joi.string().required().trim(),
  // PayOS yêu cầu mã đơn hàng là số nguyên dương <= 9007199254740991
  payosOrderCode: Joi.number().integer().positive().allow(null).default(null),
  userId: Joi.string().required().pattern(OBJECT_ID_RULE).message(OBJECT_ID_RULE_MESSAGE),
  userEmail: Joi.string().email().required(),
  plan: Joi.string().valid(...PAID_PLAN_IDS).required(),
  currency: Joi.string().valid(...Object.values(SUPPORTED_CURRENCIES)).required(),
  originalPrice: Joi.number().min(0).required(),
  discountAmount: Joi.number().min(0).default(0),
  finalPrice: Joi.number().min(0).required(),
  couponCode: Joi.string().allow(null).default(null),
  couponId: Joi.string().pattern(OBJECT_ID_RULE).message(OBJECT_ID_RULE_MESSAGE).allow(null).default(null),
  paymentProvider: Joi.string().valid(...Object.values(PAYMENT_PROVIDERS)).required(),
  status: Joi.string().valid(...Object.values(ORDER_STATUS)).default(ORDER_STATUS.PENDING),
  checkoutUrl: Joi.string().allow(null, '').default(null),
  qrCode: Joi.string().allow(null, '').default(null),
  paymentLinkId: Joi.string().allow(null, '').default(null),
  providerTransactionId: Joi.string().allow(null, '').default(null),
  providerPayload: Joi.object().allow(null).default(null),
  completedAt: Joi.date().timestamp('javascript').allow(null).default(null),
  expiresAt: Joi.date().timestamp('javascript').allow(null).default(null),
  createdAt: Joi.date().timestamp('javascript').default(Date.now),
  updatedAt: Joi.date().timestamp('javascript').default(null)
})

const createNew = async (data, { session } = {}) => {
  const validData = await ORDER_COLLECTION_SCHEMA.validateAsync(data, { abortEarly: false })
  validData.userId = new ObjectId(validData.userId)
  if (validData.couponId) {
    validData.couponId = new ObjectId(validData.couponId)
  }
  if (validData.payosOrderCode === null || validData.payosOrderCode === undefined) {
    delete validData.payosOrderCode
  }
  const result = await GET_DB().collection(ORDER_COLLECTION_NAME).insertOne(validData, { session })
  return await findOneById(result.insertedId, { session })
}

const findOneById = async (orderId, { session } = {}) => {
  if (!orderId || !ObjectId.isValid(orderId.toString())) return null
  return await GET_DB().collection(ORDER_COLLECTION_NAME).findOne(
    { _id: new ObjectId(orderId.toString()) },
    { session }
  )
}

const findOneByOrderNumber = async (orderNumber, { session } = {}) => {
  if (!orderNumber) return null
  return await GET_DB().collection(ORDER_COLLECTION_NAME).findOne(
    { orderNumber: String(orderNumber).trim() },
    { session }
  )
}

const findOneByPayosOrderCode = async (payosOrderCode, { session } = {}) => {
  if (!payosOrderCode) return null
  return await GET_DB().collection(ORDER_COLLECTION_NAME).findOne(
    { payosOrderCode: Number(payosOrderCode) },
    { session }
  )
}

const findByUserId = async (userId, limit = 20) => {
  return await GET_DB().collection(ORDER_COLLECTION_NAME)
    .find({ userId: new ObjectId(userId.toString()) })
    .sort({ createdAt: -1 })
    .limit(limit)
    .toArray()
}

const update = async (orderId, updateData, { session } = {}) => {
  return await GET_DB().collection(ORDER_COLLECTION_NAME).findOneAndUpdate(
    { _id: new ObjectId(orderId.toString()) },
    { $set: { ...updateData, updatedAt: Date.now() } },
    { returnDocument: 'after', session }
  )
}

/**
 * Chốt đơn thành công nguyên tử: chỉ khớp nếu status hiện tại CHƯA phải completed,
 * đảm bảo webhook gọi nhiều lần hoặc race condition chỉ kích hoạt nâng cấp đúng 1 lần.
 */
const markCompletedAtomic = async (orderId, { providerTransactionId = null, providerPayload = null } = {}, { session } = {}) => {
  const now = Date.now()
  return await GET_DB().collection(ORDER_COLLECTION_NAME).findOneAndUpdate(
    {
      _id: new ObjectId(orderId.toString()),
      status: { $ne: ORDER_STATUS.COMPLETED }
    },
    {
      $set: {
        status: ORDER_STATUS.COMPLETED,
        completedAt: now,
        providerTransactionId,
        providerPayload,
        updatedAt: now
      }
    },
    { returnDocument: 'after', session }
  )
}

const getRevenueOverview = async () => {
  const agg = await GET_DB().collection(ORDER_COLLECTION_NAME).aggregate([
    { $match: { status: ORDER_STATUS.COMPLETED } },
    {
      $group: {
        _id: '$currency',
        totalRevenue: { $sum: '$finalPrice' },
        totalDiscount: { $sum: '$discountAmount' },
        orderCount: { $sum: 1 }
      }
    }
  ]).toArray()

  const recentOrders = await GET_DB().collection(ORDER_COLLECTION_NAME)
    .find({})
    .sort({ createdAt: -1 })
    .limit(20)
    .toArray()

  return { byCurrency: agg, recentOrders }
}

export const orderModel = {
  ORDER_COLLECTION_NAME,
  ORDER_COLLECTION_SCHEMA,
  createNew,
  findOneById,
  findOneByOrderNumber,
  findOneByPayosOrderCode,
  findByUserId,
  update,
  markCompletedAtomic,
  getRevenueOverview
}
