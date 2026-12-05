import { StatusCodes } from 'http-status-codes'
import { ObjectId } from 'mongodb'
import ApiError from '~/utils/ApiError'
import { env } from '~/config/environment'
import { GET_DB } from '~/config/mongodb'
import { boardModel } from '~/models/boardModel'
import { subscriptionModel } from '~/models/subscriptionModel'
import { aiUsageModel } from '~/models/aiUsageModel'
import {
  PLAN_IDS,
  PLAN_LIMITS,
  PLAN_TIERS,
  PRO_FEATURES,
  SUBSCRIPTION_STATUS,
  getPlanById
} from '~/utils/plans'

const GUEST_DEMO_EMAIL = 'guest@duycuong.dev'

const isAdminUser = (user) => {
  if (!user) return false
  if (user.role === 'admin') return true
  if (env.ADMIN_EMAILS) {
    const adminList = env.ADMIN_EMAILS.split(',').map(e => e.trim().toLowerCase()).filter(Boolean)
    if (user.email && adminList.includes(user.email.toLowerCase())) {
      return true
    }
  }
  return false
}

/**
 * Tính toán quyền lợi thực tế (entitlements) của người dùng từ bảng subscriptions.
 * Tự động hạ cấp về Free nếu gói có thời hạn đã hết hạn.
 */
const getUserEntitlements = async (user) => {
  const isAdmin = isAdminUser(user)

  // Tắt tạm thời luồng thanh toán: mở toàn bộ tính năng cho người dùng cho đến khi bật BILLING_ENABLED=true
  if (env.BILLING_ENABLED !== 'true') {
    return {
      tier: PLAN_TIERS.PRO,
      plan: PLAN_IDS.PRO_LIFETIME,
      status: SUBSCRIPTION_STATUS.ACTIVE,
      isPro: true,
      isAdmin,
      billingCycle: null,
      currency: null,
      paymentProvider: null,
      cancelAtPeriodEnd: false,
      autoRenew: false,
      daysRemaining: null,
      needsRenewalReminder: false,
      startDate: null,
      endDate: null,
      limits: PLAN_LIMITS[PLAN_TIERS.PRO]
    }
  }

  const sub = user?._id ? await subscriptionModel.findByUserId(user._id) : null
  const now = Date.now()

  let effectiveTier = PLAN_TIERS.FREE
  let effectivePlan = PLAN_IDS.FREE
  let effectiveStatus = SUBSCRIPTION_STATUS.ACTIVE
  let effectiveSub = sub

  if (sub && sub.tier === PLAN_TIERS.PRO && sub.status === SUBSCRIPTION_STATUS.ACTIVE) {
    if (sub.endDate && Number(sub.endDate) < now) {
      effectiveSub = await subscriptionModel.markExpired(user._id) || sub
      effectiveStatus = SUBSCRIPTION_STATUS.EXPIRED
    } else {
      effectiveTier = PLAN_TIERS.PRO
      effectivePlan = sub.plan || PLAN_IDS.PRO_MONTHLY
      effectiveStatus = SUBSCRIPTION_STATUS.ACTIVE
    }
  } else if (sub?.status) {
    effectiveStatus = sub.status
  }

  // Tài khoản Admin luôn có đầy đủ quyền Pro để quản trị & kiểm thử hệ thống
  const isPro = effectiveTier === PLAN_TIERS.PRO || isAdmin
  const endDate = effectiveSub?.endDate ? Number(effectiveSub.endDate) : null
  const isLifetime = effectivePlan === PLAN_IDS.PRO_LIFETIME || (isPro && !endDate)
  const autoRenew = Boolean(
    isPro &&
    !isLifetime &&
    effectiveSub?.paymentProvider &&
    effectiveSub.paymentProvider !== 'payos' &&
    effectiveSub?.externalSubscriptionId &&
    !effectiveSub?.cancelAtPeriodEnd
  )
  const daysRemaining = isPro && endDate
    ? Math.max(0, Math.ceil((endDate - now) / (24 * 60 * 60 * 1000)))
    : null
  const needsRenewalReminder = Boolean(
    isPro &&
    !isLifetime &&
    endDate &&
    daysRemaining !== null &&
    daysRemaining <= 7 &&
    (!autoRenew || effectiveSub?.cancelAtPeriodEnd)
  )

  return {
    tier: isPro ? PLAN_TIERS.PRO : PLAN_TIERS.FREE,
    plan: isPro && effectivePlan === PLAN_IDS.FREE ? PLAN_IDS.PRO_LIFETIME : effectivePlan,
    status: effectiveStatus,
    isPro,
    isAdmin,
    billingCycle: effectiveSub?.billingCycle || null,
    currency: effectiveSub?.currency || null,
    paymentProvider: effectiveSub?.paymentProvider || null,
    cancelAtPeriodEnd: Boolean(effectiveSub?.cancelAtPeriodEnd),
    autoRenew,
    daysRemaining,
    needsRenewalReminder,
    startDate: effectiveSub?.startDate || null,
    endDate,
    limits: isPro ? PLAN_LIMITS[PLAN_TIERS.PRO] : PLAN_LIMITS[PLAN_TIERS.FREE]
  }
}

const buildProRequiredError = (feature, message, meta = {}) => {
  return new ApiError(StatusCodes.FORBIDDEN, message, {
    code: 'PRO_REQUIRED',
    feature,
    meta
  })
}

/**
 * Kiểm tra giới hạn số bảng đang hoạt động đối với gói Free (tối đa 5 bảng sở hữu).
 * Tài khoản demo dùng chung (guest@duycuong.dev) được miễn kiểm tra cộng dồn để khách tham quan tạo bảng tự do.
 */
const assertCanCreateBoard = async (user) => {
  if (!user?._id) return
  if (user.email === GUEST_DEMO_EMAIL) return

  const entitlements = await getUserEntitlements(user)
  if (entitlements.isPro) return

  const limit = entitlements.limits.maxActiveBoards
  const activeOwnedCount = await GET_DB().collection(boardModel.BOARD_COLLECTION_NAME).countDocuments({
    ownerIds: { $all: [new ObjectId(user._id.toString())] },
    _destroy: { $ne: true }
  })

  if (activeOwnedCount >= limit) {
    throw buildProRequiredError(
      PRO_FEATURES.UNLIMITED_BOARDS,
      `Free plan allows up to ${limit} active boards. Upgrade to Kanflow Pro for unlimited boards.`,
      { currentCount: activeOwnedCount, limit }
    )
  }
}

/**
 * Kiểm tra giới hạn lượt chat AI mỗi ngày của gói Free (tối đa 5 lượt/ngày).
 * Nếu người dùng tự nhập Gemini API Key cá nhân -> không bị giới hạn.
 */
const assertCanUseAi = async (user, customApiKey = '') => {
  if (!user?._id) return
  if (customApiKey && String(customApiKey).trim().length > 0) return

  const entitlements = await getUserEntitlements(user)
  if (entitlements.isPro) return

  const limit = entitlements.limits.aiDailyLimit
  const usedToday = await aiUsageModel.getDailyUsageCount(user._id)

  if (usedToday >= limit) {
    throw buildProRequiredError(
      PRO_FEATURES.UNLIMITED_AI,
      `Free plan includes ${limit} AI Assistant requests per day. Upgrade to Kanflow Pro for unlimited AI Copilot.`,
      { usedToday, limit }
    )
  }
}

const recordAiUsageIfNeeded = async (user, customApiKey = '') => {
  if (!user?._id) return
  if (customApiKey && String(customApiKey).trim().length > 0) return

  const entitlements = await getUserEntitlements(user)
  if (entitlements.isPro) return

  await aiUsageModel.incrementDailyUsage(user._id)
}

/**
 * Kiểm tra quyền sử dụng các tính năng chỉ dành cho gói Pro (vd: AI Generate Board)
 */
const assertProFeature = async (user, feature, message) => {
  if (!user?._id) return
  const entitlements = await getUserEntitlements(user)
  if (!entitlements.isPro) {
    throw buildProRequiredError(feature, message)
  }
}

/**
 * Kiểm tra giới hạn kích thước tệp đính kèm theo gói (Free 5MB, Pro 25MB)
 */
const assertAttachmentAllowed = async (user, fileSize) => {
  if (!user?._id || !fileSize) return
  const entitlements = await getUserEntitlements(user)
  const maxBytes = entitlements.limits.maxAttachmentSizeBytes
  if (fileSize > maxBytes) {
    throw buildProRequiredError(
      PRO_FEATURES.LARGE_ATTACHMENTS,
      `Free plan supports attachments up to ${entitlements.limits.maxAttachmentSizeMB}MB. Upgrade to Kanflow Pro for up to 25MB per file.`,
      { fileSize, maxBytes, maxMB: entitlements.limits.maxAttachmentSizeMB }
    )
  }
}

/**
 * Kích hoạt/gia hạn gói Pro sau khi đơn hàng thanh toán thành công
 */
const activatePlanFromOrder = async (order, { externalSubscriptionId = null } = {}, { session } = {}) => {
  const plan = getPlanById(order.plan)
  if (!plan) {
    throw new Error(`Invalid plan id on order: ${order.plan}`)
  }

  return await subscriptionModel.upsertProSubscription(
    order.userId,
    {
      plan: plan.id,
      billingCycle: plan.billingCycle,
      durationMs: plan.durationMs,
      currency: order.currency,
      paymentProvider: order.paymentProvider,
      externalSubscriptionId,
      lastOrderId: order._id.toString()
    },
    { session }
  )
}

export const subscriptionService = {
  isAdminUser,
  getUserEntitlements,
  assertCanCreateBoard,
  assertCanUseAi,
  recordAiUsageIfNeeded,
  assertProFeature,
  assertAttachmentAllowed,
  activatePlanFromOrder
}
