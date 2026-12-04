import { randomUUID } from 'crypto'
import { StatusCodes } from 'http-status-codes'
import { ObjectId } from 'mongodb'
import ApiError from '~/utils/ApiError'
import { GET_DB } from '~/config/mongodb'
import { logger } from '~/utils/logger'
import { withTransaction } from '~/utils/withTransaction'
import { boardModel } from '~/models/boardModel'
import { couponModel } from '~/models/couponModel'
import { orderModel } from '~/models/orderModel'
import { aiUsageModel } from '~/models/aiUsageModel'
import { subscriptionModel } from '~/models/subscriptionModel'
import { webhookEventModel } from '~/models/webhookEventModel'
import { userModel } from '~/models/userModel'
import {
  PAYMENT_EVENTS,
  getPaymentAdapter,
  getActiveInternationalProvider,
  getProvidersStatus,
  isDemoPaymentAllowed
} from '~/providers/paymentProvider'
import { subscriptionService } from '~/services/subscriptionService'
import { emitSubscriptionUpdatedToUser } from '~/sockets/billingSocket'
import { WEBSITE_DOMAINS, WHITELIST_DOMAINS } from '~/utils/constants'
import {
  COUPON_ERROR_CODES,
  INTL_PROVIDERS,
  ORDER_STATUS,
  PAYMENT_PROVIDERS,
  PLANS_CATALOG,
  PLAN_LIMITS,
  SUBSCRIPTION_STATUS,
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
    providers: getProvidersStatus(),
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

const createCheckout = async (user, { plan, currency, provider, couponCode = '' }, { requestOrigin = null } = {}) => {
  // 'intl' tự chọn nhà cung cấp MoR quốc tế đang cấu hình (Polar / Dodo)
  const targetProvider = provider === 'intl' ? getActiveInternationalProvider() : provider

  // Kiểm tra cổng thanh toán hợp lệ theo tiền tệ
  if (targetProvider === PAYMENT_PROVIDERS.PAYOS && currency !== SUPPORTED_CURRENCIES.VND) {
    throw new ApiError(StatusCodes.BAD_REQUEST, 'PayOS only supports VND checkout.')
  }
  if (INTL_PROVIDERS.includes(targetProvider) && currency !== SUPPORTED_CURRENCIES.USD) {
    throw new ApiError(StatusCodes.BAD_REQUEST, 'International MoR checkout is configured for USD.')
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
  const safeRequestOrigin = requestOrigin && WHITELIST_DOMAINS.includes(requestOrigin) ? requestOrigin : null
  const baseDomain = safeRequestOrigin || WEBSITE_DOMAINS || 'http://localhost:5173'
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

  // Xác định chế độ thanh toán thật qua Adapter vs Sandbox/Demo
  const adapter = getPaymentAdapter(targetProvider)
  let resolvedProvider = targetProvider
  let useLiveGateway = false

  if (targetProvider === PAYMENT_PROVIDERS.DEMO) {
    if (!isDemoPaymentAllowed()) {
      throw new ApiError(StatusCodes.FORBIDDEN, 'Demo checkout is disabled in production.')
    }
  } else if (adapter?.isConfigured()) {
    useLiveGateway = true
  } else if (isDemoPaymentAllowed()) {
    resolvedProvider = PAYMENT_PROVIDERS.DEMO
  } else {
    throw new ApiError(
      StatusCodes.SERVICE_UNAVAILABLE,
      `Payment gateway (${targetProvider}) is not configured yet.`
    )
  }

  const order = await orderModel.createNew({
    orderNumber,
    payosOrderCode: targetProvider === PAYMENT_PROVIDERS.PAYOS ? payosOrderCode : null,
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
      requestedProvider: targetProvider,
      order,
      checkoutUrl: null,
      qrCode: `DEMO-KANFLOW-${orderNumber}-${currency}-${pricing.finalPrice}`
    }
  }

  const gatewayRes = await adapter.createCheckout({
    planId: plan,
    payosOrderCode,
    orderNumber,
    amount: pricing.finalPrice,
    description: `Kanflow ${orderNumber}`,
    userId: user._id.toString(),
    userEmail: user.email,
    buyerEmail: user.email,
    userName: user.displayName || user.username,
    returnUrl: `${returnUrl}&orderId=${order._id.toString()}`,
    cancelUrl: `${cancelUrl}&orderId=${order._id.toString()}`
  })

  const updatedOrder = await orderModel.update(order._id, {
    checkoutUrl: gatewayRes.checkoutUrl,
    qrCode: gatewayRes.qrCode || null,
    paymentLinkId: gatewayRes.paymentLinkId || null,
    providerPayload: gatewayRes.bankInfo ? gatewayRes : null
  })

  return {
    mode: 'live',
    requestedProvider: targetProvider,
    order: updatedOrder,
    checkoutUrl: gatewayRes.checkoutUrl,
    qrCode: gatewayRes.qrCode || null,
    bankInfo: gatewayRes.bankInfo || null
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
  if (!isDemoPaymentAllowed()) {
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

const emitEntitlementSyncToUser = async (userId) => {
  if (!userId) return
  const userDoc = await userModel.findOneById(userId)
  if (!userDoc) return
  const entitlements = await subscriptionService.getUserEntitlements(userDoc)
  emitSubscriptionUpdatedToUser(userId, { subscription: entitlements })
}

/**
 * Xử lý sự kiện thanh toán & vòng đời Subscription đã chuẩn hóa từ bất kỳ Adapter nào
 * (PayOS / Polar / Dodo). Mọi mutation đều idempotent.
 */
const processNormalizedWebhookEvent = async (event) => {
  let order = null
  if (event.payosOrderCode) {
    order = await orderModel.findOneByPayosOrderCode(event.payosOrderCode)
  } else if (event.orderNumber) {
    order = await orderModel.findOneByOrderNumber(event.orderNumber)
  }

  let targetUserId = order?.userId?.toString() || event.userId || null
  if (!targetUserId && event.externalSubscriptionId) {
    const existingSub = await subscriptionModel.findByExternalSubscriptionId(event.externalSubscriptionId)
    if (existingSub?.userId) targetUserId = existingSub.userId.toString()
  }

  switch (event.type) {
  case PAYMENT_EVENTS.PAYMENT_COMPLETED: {
    if (!order) return { matched: false }
    if (event.currency === 'VND' && Number(event.amount || 0) < Number(order.finalPrice || 0)) {
      logger.warn(`[Webhook ${event.provider}] Underpaid amount for order ${order.orderNumber}`)
      return { matched: false, reason: 'amount_mismatch' }
    }
    await finalizeCompletedOrder(order._id, {
      providerTransactionId: event.providerTransactionId,
      externalSubscriptionId: event.externalSubscriptionId,
      providerPayload: event.rawData
    })
    return { matched: true, orderNumber: order.orderNumber }
  }

  case PAYMENT_EVENTS.PAYMENT_FAILED: {
    if (order && order.status === ORDER_STATUS.PENDING) {
      await orderModel.update(order._id, { status: ORDER_STATUS.FAILED, providerPayload: event.rawData })
    }
    return { matched: Boolean(order), orderNumber: order?.orderNumber }
  }

  case PAYMENT_EVENTS.SUBSCRIPTION_CREATED:
  case PAYMENT_EVENTS.SUBSCRIPTION_ACTIVATED: {
    if (order && order.status !== ORDER_STATUS.COMPLETED) {
      await finalizeCompletedOrder(order._id, {
        providerTransactionId: event.providerTransactionId,
        externalSubscriptionId: event.externalSubscriptionId,
        providerPayload: event.rawData
      })
      return { matched: true, orderNumber: order.orderNumber }
    }
    if (targetUserId && event.externalSubscriptionId) {
      await subscriptionModel.renewSubscription(targetUserId, { periodEndMs: event.periodEndMs })
      await emitEntitlementSyncToUser(targetUserId)
      return { matched: true, userId: targetUserId }
    }
    return { matched: false }
  }

  case PAYMENT_EVENTS.SUBSCRIPTION_RENEWED: {
    if (!targetUserId) return { matched: false }
    await subscriptionModel.renewSubscription(targetUserId, { periodEndMs: event.periodEndMs })
    await emitEntitlementSyncToUser(targetUserId)
    return { matched: true, userId: targetUserId }
  }

  case PAYMENT_EVENTS.SUBSCRIPTION_CANCELED: {
    if (!targetUserId) return { matched: false }
    await subscriptionModel.markCancelAtPeriodEnd(targetUserId, true)
    await emitEntitlementSyncToUser(targetUserId)
    return { matched: true, userId: targetUserId }
  }

  case PAYMENT_EVENTS.SUBSCRIPTION_EXPIRED:
  case PAYMENT_EVENTS.PAYMENT_REFUNDED: {
    if (order) {
      await orderModel.update(order._id, { status: ORDER_STATUS.CANCELED })
    }
    if (!targetUserId) return { matched: Boolean(order) }
    const nextStatus = event.type === PAYMENT_EVENTS.SUBSCRIPTION_EXPIRED
      ? SUBSCRIPTION_STATUS.EXPIRED
      : SUBSCRIPTION_STATUS.CANCELED
    await subscriptionModel.revokeSubscription(targetUserId, nextStatus)
    await emitEntitlementSyncToUser(targetUserId)
    return { matched: true, userId: targetUserId }
  }

  default:
    return { matched: false, ignored: true }
  }
}

/**
 * Entry point duy nhất cho mọi Webhook cổng thanh toán (/v1/billing/webhooks/:provider)
 */
const handleProviderWebhook = async (providerName, { rawBody, headers, body }) => {
  const adapter = getPaymentAdapter(providerName)
  if (!adapter) {
    throw new ApiError(StatusCodes.NOT_FOUND, `Unknown payment provider: ${providerName}`)
  }

  if (!adapter.isConfigured()) {
    throw new ApiError(StatusCodes.SERVICE_UNAVAILABLE, `${providerName} webhook is not configured.`)
  }

  const isValid = adapter.verifyWebhook({ rawBody, headers, body })
  if (!isValid) {
    logger.warn(`[Webhook ${providerName}] Invalid signature rejected`)
    throw new ApiError(StatusCodes.UNAUTHORIZED, 'Invalid webhook signature.')
  }

  const normalizedEvent = adapter.parseEvent({ body, headers })
  const isFirstTime = await webhookEventModel.tryClaimEvent({
    provider: providerName,
    eventId: normalizedEvent.eventId,
    eventType: normalizedEvent.type
  })

  if (!isFirstTime) {
    return { received: true, duplicate: true, eventId: normalizedEvent.eventId }
  }

  const outcome = await processNormalizedWebhookEvent(normalizedEvent)
  return {
    received: true,
    duplicate: false,
    provider: providerName,
    eventType: normalizedEvent.type,
    ...outcome
  }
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
  handleProviderWebhook,
  adminGetOverview,
  adminListCoupons,
  adminCreateCoupon,
  adminUpdateCoupon,
  adminDeleteCoupon
}
