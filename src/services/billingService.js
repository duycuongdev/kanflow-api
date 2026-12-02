import { randomUUID } from 'crypto'
import { StatusCodes } from 'http-status-codes'
import { ObjectId } from 'mongodb'
import ApiError from '~/utils/ApiError'
import { env } from '~/config/environment'
import { GET_DB } from '~/config/mongodb'
import { logger } from '~/utils/logger'
import { withTransaction } from '~/utils/withTransaction'
import { boardModel } from '~/models/boardModel'
import { couponModel } from '~/models/couponModel'
import { orderModel } from '~/models/orderModel'
import { aiUsageModel } from '~/models/aiUsageModel'
import { subscriptionModel } from '~/models/subscriptionModel'
import { userModel } from '~/models/userModel'
import { paymentProvider } from '~/providers/paymentProvider'
import { subscriptionService } from '~/services/subscriptionService'
import { emitSubscriptionUpdatedToUser } from '~/sockets/billingSocket'
import { WEBSITE_DOMAINS } from '~/utils/constants'
import {
  COUPON_ERROR_CODES,
  ORDER_STATUS,
  PAYMENT_PROVIDERS,
  PLANS_CATALOG,
  PLAN_LIMITS,
  SUPPORTED_CURRENCIES,
  calculateCouponPricing
} from '~/utils/plans'

const buildFriendlyCouponError = (validation) => {
  const messages = {
    [COUPON_ERROR_CODES.NOT_FOUND]: 'Promo code does not exist.',
    [COUPON_ERROR_CODES.INACTIVE]: 'Promo code is currently inactive.',
    [COUPON_ERROR_CODES.NOT_STARTED]: 'Promo code has not started yet.',
    [COUPON_ERROR_CODES.EXPIRED]: 'Promo code has expired.',
    [COUPON_ERROR_CODES.USAGE_LIMIT_REACHED]: 'Promo code has reached its total usage limit.',
    [COUPON_ERROR_CODES.USER_LIMIT_REACHED]: 'You have already used this promo code.',
    [COUPON_ERROR_CODES.CURRENCY_MISMATCH]: `Promo code only applies to ${validation.expectedCurrency} checkout.`,
    [COUPON_ERROR_CODES.PLAN_NOT_ELIGIBLE]: 'Promo code does not apply to the selected plan.',
    [COUPON_ERROR_CODES.MIN_ORDER_NOT_MET]: 'Order value does not meet the minimum requirement for this promo code.',
    [COUPON_ERROR_CODES.INVALID_PLAN]: 'Selected subscription plan is invalid.',
    [COUPON_ERROR_CODES.INVALID_CURRENCY]: 'Unsupported currency.'
  }
  return messages[validation?.reason] || 'Invalid promo code.'
}

const generateOrderIdentifiers = () => {
  const now = new Date()
  const datePart = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}${String(now.getUTCDate()).padStart(2, '0')}`
  const randomSuffix = randomUUID().slice(0, 6).toUpperCase()
  const orderNumber = `KF-${datePart}-${randomSuffix}`

  // PayOS orderCode là số nguyên dương <= 9007199254740991
  const payosOrderCode = Number(`${Math.floor(Date.now() / 10)}${Math.floor(10 + Math.random() * 89)}`)
  return { orderNumber, payosOrderCode }
}

/**
 * Hoàn tất một đơn hàng đang chờ trong transaction:
 * - Đánh dấu order -> completed (chống double-processing bằng atomic status check)
 * - Ghi nhận lượt dùng coupon idempotent (nếu có dùng coupon)
 * - Kích hoạt/gia hạn gói Pro cho user
 * - Phát sự kiện realtime BE_SUBSCRIPTION_UPDATED về FE
 */
const finalizeCompletedOrder = async (orderId, { providerTransactionId = null, externalSubscriptionId = null, providerPayload = null } = {}) => {
  const result = await withTransaction(async (session) => {
    const completedOrder = await orderModel.markCompletedAtomic(
      orderId,
      { providerTransactionId, providerPayload },
      { session }
    )

    if (!completedOrder) {
      // Đơn hàng đã được xử lý trước đó (webhook retry) -> trả về trạng thái hiện tại, không cộng trùng
      const existingOrder = await orderModel.findOneById(orderId, { session })
      return { alreadyCompleted: true, order: existingOrder, subscription: null }
    }

    if (completedOrder.couponId && completedOrder.couponCode) {
      await couponModel.recordRedemptionIdempotent(
        {
          couponId: completedOrder.couponId,
          code: completedOrder.couponCode,
          userId: completedOrder.userId,
          orderId: completedOrder._id
        },
        { session }
      )
    }

    const subscription = await subscriptionService.activatePlanFromOrder(
      completedOrder,
      { externalSubscriptionId },
      { session }
    )

    return { alreadyCompleted: false, order: completedOrder, subscription }
  })

  if (!result.alreadyCompleted && result.order?.userId) {
    const userDoc = await userModel.findOneById(result.order.userId)
    const entitlements = await subscriptionService.getUserEntitlements(userDoc)
    emitSubscriptionUpdatedToUser(result.order.userId, {
      orderId: result.order._id.toString(),
      orderNumber: result.order.orderNumber,
      subscription: entitlements
    })
  }

  return result
}

const getPlansAndCampaign = async () => {
  const featuredCoupon = await couponModel.findCurrentFeaturedCampaign()
  return {
    plans: Object.values(PLANS_CATALOG),
    limits: PLAN_LIMITS,
    providers: {
      payosConfigured: paymentProvider.isPayosConfigured(),
      lemonSqueezyConfigured: paymentProvider.isLemonSqueezyConfigured(),
      demoEnabled: paymentProvider.isDemoPaymentAllowed()
    },
    featuredCoupon: featuredCoupon ? {
      code: featuredCoupon.code,
      name: featuredCoupon.name,
      description: featuredCoupon.description,
      discountType: featuredCoupon.discountType,
      discountValue: featuredCoupon.discountValue,
      maxDiscountAmount: featuredCoupon.maxDiscountAmount ?? null,
      currency: featuredCoupon.currency,
      applicablePlans: featuredCoupon.applicablePlans || [],
      validFrom: featuredCoupon.validFrom,
      validUntil: featuredCoupon.validUntil
    } : null
  }
}

const getMyBillingSummary = async (user) => {
  const entitlements = await subscriptionService.getUserEntitlements(user)
  const [activeOwnedBoards, aiUsedToday, orders] = await Promise.all([
    GET_DB().collection(boardModel.BOARD_COLLECTION_NAME).countDocuments({
      ownerIds: { $all: [new ObjectId(user._id.toString())] },
      _destroy: { $ne: true }
    }),
    aiUsageModel.getDailyUsageCount(user._id),
    orderModel.findByUserId(user._id, 20)
  ])

  return {
    subscription: entitlements,
    usage: {
      activeOwnedBoards,
      aiUsedToday
    },
    orders
  }
}

const validateCoupon = async (user, { code, plan, currency }) => {
  const normalizedCode = String(code || '').trim().toUpperCase()
  if (!normalizedCode) {
    throw new ApiError(StatusCodes.BAD_REQUEST, 'Please enter a promo code.')
  }

  const coupon = await couponModel.findOneByCode(normalizedCode)
  if (!coupon) {
    throw new ApiError(StatusCodes.NOT_FOUND, buildFriendlyCouponError({ reason: COUPON_ERROR_CODES.NOT_FOUND }), {
      code: COUPON_ERROR_CODES.NOT_FOUND
    })
  }

  const userUses = await couponModel.countUserRedemptions(coupon._id, user._id)
  const pricing = calculateCouponPricing({
    planId: plan,
    currency,
    coupon,
    userCompletedUses: userUses
  })

  if (!pricing.valid) {
    throw new ApiError(StatusCodes.BAD_REQUEST, buildFriendlyCouponError(pricing), {
      code: pricing.reason
    })
  }

  return pricing
}

const createCheckout = async (user, { plan, currency, provider, couponCode = '' }) => {
  // Kiểm tra cổng thanh toán hợp lệ theo tiền tệ
  if (provider === PAYMENT_PROVIDERS.PAYOS && currency !== SUPPORTED_CURRENCIES.VND) {
    throw new ApiError(StatusCodes.BAD_REQUEST, 'PayOS only supports VND checkout.')
  }
  if (provider === PAYMENT_PROVIDERS.LEMONSQUEEZY && currency !== SUPPORTED_CURRENCIES.USD) {
    throw new ApiError(StatusCodes.BAD_REQUEST, 'Lemon Squeezy checkout is configured for USD.')
  }

  let coupon = null
  let userUses = 0
  if (couponCode && String(couponCode).trim()) {
    const normalizedCode = String(couponCode).trim().toUpperCase()
    coupon = await couponModel.findOneByCode(normalizedCode)
    if (!coupon) {
      throw new ApiError(StatusCodes.NOT_FOUND, buildFriendlyCouponError({ reason: COUPON_ERROR_CODES.NOT_FOUND }), {
        code: COUPON_ERROR_CODES.NOT_FOUND
      })
    }
    userUses = await couponModel.countUserRedemptions(coupon._id, user._id)
  }

  const pricing = calculateCouponPricing({
    planId: plan,
    currency,
    coupon,
    userCompletedUses: userUses
  })

  if (!pricing.valid) {
    throw new ApiError(StatusCodes.BAD_REQUEST, buildFriendlyCouponError(pricing), {
      code: pricing.reason
    })
  }

  const { orderNumber, payosOrderCode } = generateOrderIdentifiers()
  const baseDomain = WEBSITE_DOMAINS || 'http://localhost:5173'
  const returnUrl = `${baseDomain}/pricing?status=success&order=${orderNumber}`
  const cancelUrl = `${baseDomain}/pricing?status=canceled&order=${orderNumber}`

  // Trường hợp mã giảm 100% (giá cuối = 0): hoàn tất nâng cấp ngay lập tức không cần qua cổng thanh toán
  if (pricing.finalPrice === 0) {
    const order = await orderModel.createNew({
      orderNumber,
      payosOrderCode: null,
      userId: user._id.toString(),
      userEmail: user.email,
      plan,
      currency,
      originalPrice: pricing.originalPrice,
      discountAmount: pricing.discountAmount,
      finalPrice: 0,
      couponCode: coupon ? coupon.code : null,
      couponId: coupon ? coupon._id.toString() : null,
      paymentProvider: PAYMENT_PROVIDERS.FREE_COUPON,
      status: ORDER_STATUS.PENDING
    })

    const finalized = await finalizeCompletedOrder(order._id, {
      providerTransactionId: `COUPON-${orderNumber}`
    })

    return {
      mode: 'instant_free',
      order: finalized.order,
      checkoutUrl: null,
      qrCode: null
    }
  }

  // Xác định chế độ thanh toán thật vs Sandbox/Demo
  let resolvedProvider = provider
  let useLiveGateway = false

  if (provider === PAYMENT_PROVIDERS.PAYOS) {
    if (paymentProvider.isPayosConfigured()) {
      useLiveGateway = true
    } else if (paymentProvider.isDemoPaymentAllowed()) {
      resolvedProvider = PAYMENT_PROVIDERS.DEMO
    } else {
      throw new ApiError(StatusCodes.SERVICE_UNAVAILABLE, 'PayOS payment gateway is not configured yet.')
    }
  } else if (provider === PAYMENT_PROVIDERS.LEMONSQUEEZY) {
    if (paymentProvider.isLemonSqueezyConfigured()) {
      useLiveGateway = true
    } else if (paymentProvider.isDemoPaymentAllowed()) {
      resolvedProvider = PAYMENT_PROVIDERS.DEMO
    } else {
      throw new ApiError(StatusCodes.SERVICE_UNAVAILABLE, 'International payment gateway is not configured yet.')
    }
  } else if (provider === PAYMENT_PROVIDERS.DEMO) {
    if (!paymentProvider.isDemoPaymentAllowed()) {
      throw new ApiError(StatusCodes.FORBIDDEN, 'Demo checkout is disabled in production.')
    }
  }

  const order = await orderModel.createNew({
    orderNumber,
    payosOrderCode: provider === PAYMENT_PROVIDERS.PAYOS ? payosOrderCode : null,
    userId: user._id.toString(),
    userEmail: user.email,
    plan,
    currency,
    originalPrice: pricing.originalPrice,
    discountAmount: pricing.discountAmount,
    finalPrice: pricing.finalPrice,
    couponCode: coupon ? coupon.code : null,
    couponId: coupon ? coupon._id.toString() : null,
    paymentProvider: resolvedProvider,
    status: ORDER_STATUS.PENDING,
    expiresAt: Date.now() + 30 * 60 * 1000
  })

  if (!useLiveGateway) {
    return {
      mode: 'demo',
      requestedProvider: provider,
      order,
      checkoutUrl: null,
      qrCode: `DEMO-KANFLOW-${orderNumber}-${currency}-${pricing.finalPrice}`
    }
  }

  if (provider === PAYMENT_PROVIDERS.PAYOS) {
    const payosRes = await paymentProvider.createPayosPaymentLink({
      payosOrderCode,
      amount: pricing.finalPrice,
      description: `Kanflow ${orderNumber}`,
      returnUrl: `${returnUrl}&orderId=${order._id.toString()}`,
      cancelUrl: `${cancelUrl}&orderId=${order._id.toString()}`,
      buyerEmail: user.email
    })

    const updatedOrder = await orderModel.update(order._id, {
      checkoutUrl: payosRes.checkoutUrl,
      qrCode: payosRes.qrCode,
      paymentLinkId: payosRes.paymentLinkId,
      providerPayload: payosRes
    })

    return {
      mode: 'live',
      requestedProvider: provider,
      order: updatedOrder,
      checkoutUrl: payosRes.checkoutUrl,
      qrCode: payosRes.qrCode,
      bankInfo: {
        accountNumber: payosRes.accountNumber,
        accountName: payosRes.accountName,
        bin: payosRes.bin
      }
    }
  }

  const lsRes = await paymentProvider.createLemonSqueezyCheckout({
    planId: plan,
    finalPriceUsd: pricing.finalPrice,
    orderNumber,
    userId: user._id.toString(),
    userEmail: user.email,
    userName: user.displayName || user.username,
    returnUrl: `${returnUrl}&orderId=${order._id.toString()}`
  })

  const updatedOrder = await orderModel.update(order._id, {
    checkoutUrl: lsRes.checkoutUrl,
    paymentLinkId: lsRes.paymentLinkId
  })

  return {
    mode: 'live',
    requestedProvider: provider,
    order: updatedOrder,
    checkoutUrl: lsRes.checkoutUrl,
    qrCode: null
  }
}

const getOrderDetails = async (userId, orderId) => {
  const order = await orderModel.findOneById(orderId)
  if (!order || order.userId.toString() !== userId.toString()) {
    throw new ApiError(StatusCodes.NOT_FOUND, 'Order not found!')
  }
  return order
}

const confirmDemoOrder = async (user, orderId, action = 'complete') => {
  if (!paymentProvider.isDemoPaymentAllowed()) {
    throw new ApiError(StatusCodes.FORBIDDEN, 'Demo payment confirmation is only available in development/demo mode.')
  }

  const order = await orderModel.findOneById(orderId)
  if (!order || order.userId.toString() !== user._id.toString()) {
    throw new ApiError(StatusCodes.NOT_FOUND, 'Order not found!')
  }

  if (order.paymentProvider !== PAYMENT_PROVIDERS.DEMO) {
    throw new ApiError(StatusCodes.BAD_REQUEST, 'This order is managed by a live payment provider webhook.')
  }

  if (action === 'cancel') {
    const canceled = await orderModel.update(orderId, { status: ORDER_STATUS.CANCELED })
    return { order: canceled }
  }

  const finalized = await finalizeCompletedOrder(orderId, {
    providerTransactionId: `DEMO-${order.orderNumber}`
  })
  return { order: finalized.order }
}

/**
 * Xử lý Webhook từ PayOS (Việt Nam)
 */
const handlePayosWebhook = async (webhookBody) => {
  if (!paymentProvider.isPayosConfigured()) {
    throw new ApiError(StatusCodes.SERVICE_UNAVAILABLE, 'PayOS webhook not configured.')
  }

  const isValid = paymentProvider.verifyPayosWebhookSignature(webhookBody)
  if (!isValid) {
    logger.warn('[PayOS Webhook] Invalid HMAC signature rejected')
    throw new ApiError(StatusCodes.UNAUTHORIZED, 'Invalid webhook signature.')
  }

  const data = webhookBody.data || {}
  const payosOrderCode = Number(data.orderCode)
  const order = await orderModel.findOneByPayosOrderCode(payosOrderCode)
  if (!order) {
    // Trả OK để PayOS không retry vô ích cho test ping webhook
    return { received: true, matched: false }
  }

  // PayOS code === '00' & webhookBody.success === true nghĩa là đã nhận tiền thành công
  if (webhookBody.success && webhookBody.code === '00' && Number(data.amount) >= Number(order.finalPrice)) {
    await finalizeCompletedOrder(order._id, {
      providerTransactionId: data.reference || String(payosOrderCode),
      providerPayload: data
    })
  } else if (webhookBody.code && webhookBody.code !== '00') {
    await orderModel.update(order._id, { status: ORDER_STATUS.FAILED, providerPayload: data })
  }

  return { received: true, matched: true, orderNumber: order.orderNumber }
}

/**
 * Xử lý Webhook từ Lemon Squeezy (Quốc tế)
 */
const handleLemonSqueezyWebhook = async (rawBody, signatureHeader) => {
  if (!paymentProvider.isLemonSqueezyConfigured()) {
    throw new ApiError(StatusCodes.SERVICE_UNAVAILABLE, 'Lemon Squeezy webhook not configured.')
  }

  const isValid = paymentProvider.verifyLemonSqueezyWebhookSignature(rawBody, signatureHeader)
  if (!isValid) {
    logger.warn('[LemonSqueezy Webhook] Invalid HMAC X-Signature rejected')
    throw new ApiError(StatusCodes.UNAUTHORIZED, 'Invalid webhook signature.')
  }

  const payload = JSON.parse(rawBody.toString('utf8'))
  const eventName = payload?.meta?.event_name
  const customData = payload?.meta?.custom_data || {}
  const orderNumber = customData.order_number
  const attrs = payload?.data?.attributes || {}

  if (!orderNumber) {
    return { received: true, matched: false, eventName }
  }

  const order = await orderModel.findOneByOrderNumber(orderNumber)
  if (!order) {
    return { received: true, matched: false, eventName }
  }

  if (eventName === 'order_created' && attrs.status === 'paid') {
    await finalizeCompletedOrder(order._id, {
      providerTransactionId: String(payload?.data?.id || ''),
      externalSubscriptionId: attrs.first_order_item?.subscription_id ? String(attrs.first_order_item.subscription_id) : null,
      providerPayload: { eventName, status: attrs.status, total: attrs.total }
    })
  } else if (eventName === 'order_refunded') {
    await orderModel.update(order._id, { status: ORDER_STATUS.CANCELED })
    if (env.BUILD_MODE !== 'test') {
      logger.info(`[LemonSqueezy] Order ${orderNumber} marked refunded/canceled`)
    }
  }

  return { received: true, matched: true, eventName, orderNumber }
}

// ======================== ADMIN SERVICES ========================

const adminGetOverview = async () => {
  const [revenueData, activeProCount, coupons] = await Promise.all([
    orderModel.getRevenueOverview(),
    subscriptionModel.countActivePro(),
    couponModel.findAllActiveAndUpcoming()
  ])

  const now = Date.now()
  const activeCouponsCount = coupons.filter(c => c.isActive && now >= c.validFrom && now <= c.validUntil).length

  return {
    activeProCount,
    activeCouponsCount,
    totalCouponsCount: coupons.length,
    revenueByCurrency: revenueData.byCurrency,
    recentOrders: revenueData.recentOrders
  }
}

const adminListCoupons = async () => {
  return await couponModel.findAllActiveAndUpcoming()
}

const adminCreateCoupon = async (adminUserId, reqBody) => {
  const normalizedCode = String(reqBody.code).trim().toUpperCase()
  const existing = await couponModel.findOneByCode(normalizedCode)
  if (existing) {
    throw new ApiError(StatusCodes.CONFLICT, `Promo code "${normalizedCode}" already exists!`)
  }

  if (reqBody.validUntil <= reqBody.validFrom) {
    throw new ApiError(StatusCodes.UNPROCESSABLE_ENTITY, 'End date must be after start date.')
  }
  if (reqBody.discountType === 'fixed' && reqBody.currency === 'ALL') {
    throw new ApiError(StatusCodes.UNPROCESSABLE_ENTITY, 'Fixed amount discount must specify either VND or USD.')
  }

  return await couponModel.createNew({
    ...reqBody,
    code: normalizedCode,
    createdBy: adminUserId.toString()
  })
}

const adminUpdateCoupon = async (couponId, reqBody) => {
  const existing = await couponModel.findOneById(couponId)
  if (!existing || existing._destroy) {
    throw new ApiError(StatusCodes.NOT_FOUND, 'Promo code not found!')
  }

  const nextFrom = reqBody.validFrom !== undefined ? Number(reqBody.validFrom) : Number(existing.validFrom)
  const nextUntil = reqBody.validUntil !== undefined ? Number(reqBody.validUntil) : Number(existing.validUntil)
  if (nextUntil <= nextFrom) {
    throw new ApiError(StatusCodes.UNPROCESSABLE_ENTITY, 'End date must be after start date.')
  }

  if (reqBody.code) {
    const normalizedCode = String(reqBody.code).trim().toUpperCase()
    const duplicate = await couponModel.findOneByCode(normalizedCode)
    if (duplicate && duplicate._id.toString() !== couponId.toString()) {
      throw new ApiError(StatusCodes.CONFLICT, `Promo code "${normalizedCode}" already exists!`)
    }
  }

  return await couponModel.update(couponId, reqBody)
}

const adminDeleteCoupon = async (couponId) => {
  const deleted = await couponModel.softDelete(couponId)
  if (!deleted) {
    throw new ApiError(StatusCodes.NOT_FOUND, 'Promo code not found!')
  }
  return { deleted: true, _id: couponId }
}

export const billingService = {
  getPlansAndCampaign,
  getMyBillingSummary,
  validateCoupon,
  createCheckout,
  getOrderDetails,
  confirmDemoOrder,
  handlePayosWebhook,
  handleLemonSqueezyWebhook,
  adminGetOverview,
  adminListCoupons,
  adminCreateCoupon,
  adminUpdateCoupon,
  adminDeleteCoupon
}
