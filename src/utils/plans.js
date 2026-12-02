// Định nghĩa các gói dịch vụ, giới hạn tài nguyên Free/Pro và bộ tính toán mã giảm giá thuần (pure functions)

export const PLAN_TIERS = {
  FREE: 'free',
  PRO: 'pro'
}

export const PLAN_IDS = {
  FREE: 'free',
  PRO_MONTHLY: 'pro_monthly',
  PRO_YEARLY: 'pro_yearly',
  PRO_LIFETIME: 'pro_lifetime'
}

export const PAID_PLAN_IDS = [
  PLAN_IDS.PRO_MONTHLY,
  PLAN_IDS.PRO_YEARLY,
  PLAN_IDS.PRO_LIFETIME
]

export const SUPPORTED_CURRENCIES = {
  VND: 'VND',
  USD: 'USD'
}

export const COUPON_CURRENCIES = {
  ALL: 'ALL',
  VND: 'VND',
  USD: 'USD'
}

export const DISCOUNT_TYPES = {
  PERCENTAGE: 'percentage',
  FIXED: 'fixed'
}

export const PAYMENT_PROVIDERS = {
  PAYOS: 'payos',
  POLAR: 'polar',
  DODO: 'dodo',
  DEMO: 'demo',
  FREE_COUPON: 'free_coupon',
  ADMIN: 'admin'
}

export const INTL_PROVIDERS = [
  PAYMENT_PROVIDERS.POLAR,
  PAYMENT_PROVIDERS.DODO
]

export const ORDER_STATUS = {
  PENDING: 'pending',
  COMPLETED: 'completed',
  FAILED: 'failed',
  CANCELED: 'canceled',
  EXPIRED: 'expired'
}

export const SUBSCRIPTION_STATUS = {
  ACTIVE: 'active',
  EXPIRED: 'expired',
  CANCELED: 'canceled'
}

// Mã định danh các tính năng trả phí (dùng thống nhất giữa Backend và Frontend)
export const PRO_FEATURES = {
  UNLIMITED_BOARDS: 'UNLIMITED_BOARDS',
  UNLIMITED_AI: 'UNLIMITED_AI',
  AI_BOARD_GENERATE: 'AI_BOARD_GENERATE',
  EXPORT_BOARD: 'EXPORT_BOARD',
  UNLIMITED_FOCUS_QUEUE: 'UNLIMITED_FOCUS_QUEUE',
  LARGE_ATTACHMENTS: 'LARGE_ATTACHMENTS'
}

export const PLAN_LIMITS = {
  [PLAN_TIERS.FREE]: {
    maxActiveBoards: 5,
    aiDailyLimit: 5,
    aiBoardGenerateAllowed: false,
    exportBoardAllowed: false,
    focusQueueMaxCards: 3,
    maxAttachmentSizeBytes: 5 * 1024 * 1024, // 5 MB
    maxAttachmentSizeMB: 5
  },
  [PLAN_TIERS.PRO]: {
    maxActiveBoards: null, // Không giới hạn
    aiDailyLimit: null, // Không giới hạn
    aiBoardGenerateAllowed: true,
    exportBoardAllowed: true,
    focusQueueMaxCards: null, // Không giới hạn
    maxAttachmentSizeBytes: 25 * 1024 * 1024, // 25 MB
    maxAttachmentSizeMB: 25
  }
}

const DAY_MS = 24 * 60 * 60 * 1000

export const PLANS_CATALOG = {
  [PLAN_IDS.FREE]: {
    id: PLAN_IDS.FREE,
    tier: PLAN_TIERS.FREE,
    billingCycle: null,
    durationMs: null,
    prices: { VND: 0, USD: 0 },
    popular: false
  },
  [PLAN_IDS.PRO_MONTHLY]: {
    id: PLAN_IDS.PRO_MONTHLY,
    tier: PLAN_TIERS.PRO,
    billingCycle: 'monthly',
    durationMs: 30 * DAY_MS,
    prices: { VND: 79000, USD: 3.99 },
    popular: false
  },
  [PLAN_IDS.PRO_YEARLY]: {
    id: PLAN_IDS.PRO_YEARLY,
    tier: PLAN_TIERS.PRO,
    billingCycle: 'yearly',
    durationMs: 365 * DAY_MS,
    prices: { VND: 699000, USD: 35.99 },
    savingsPercent: 26,
    popular: true
  },
  [PLAN_IDS.PRO_LIFETIME]: {
    id: PLAN_IDS.PRO_LIFETIME,
    tier: PLAN_TIERS.PRO,
    billingCycle: 'lifetime',
    durationMs: null, // Trọn đời
    prices: { VND: 1490000, USD: 69 },
    popular: false,
    earlyBird: true
  }
}

/**
 * Làm tròn số tiền theo chuẩn từng loại tiền tệ:
 * - VND: số nguyên đồng
 * - USD: tối đa 2 chữ số thập phân
 */
export const roundCurrencyAmount = (amount, currency) => {
  const num = Number(amount) || 0
  if (currency === SUPPORTED_CURRENCIES.VND) {
    return Math.max(0, Math.round(num))
  }
  return Math.max(0, Math.round(num * 100) / 100)
}

export const getPlanById = (planId) => PLANS_CATALOG[planId] || null

export const getPlanPrice = (planId, currency) => {
  const plan = getPlanById(planId)
  if (!plan || !plan.prices || plan.prices[currency] === undefined) {
    return null
  }
  return plan.prices[currency]
}

export const COUPON_ERROR_CODES = {
  INVALID_PLAN: 'INVALID_PLAN',
  INVALID_CURRENCY: 'INVALID_CURRENCY',
  NOT_FOUND: 'COUPON_NOT_FOUND',
  INACTIVE: 'COUPON_INACTIVE',
  NOT_STARTED: 'COUPON_NOT_STARTED',
  EXPIRED: 'COUPON_EXPIRED',
  USAGE_LIMIT_REACHED: 'COUPON_USAGE_LIMIT_REACHED',
  USER_LIMIT_REACHED: 'COUPON_USER_LIMIT_REACHED',
  CURRENCY_MISMATCH: 'COUPON_CURRENCY_MISMATCH',
  PLAN_NOT_ELIGIBLE: 'COUPON_PLAN_NOT_ELIGIBLE',
  MIN_ORDER_NOT_MET: 'COUPON_MIN_ORDER_NOT_MET'
}

/**
 * Hàm thuần tính toán giá gốc, số tiền giảm và giá cuối cùng sau khi kiểm tra toàn bộ điều kiện mã giảm giá.
 * Không truy cập DB -> dễ viết unit test bao phủ mọi edge case.
 */
export const calculateCouponPricing = ({
  planId,
  currency,
  coupon = null,
  userCompletedUses = 0,
  now = Date.now()
}) => {
  if (!PAID_PLAN_IDS.includes(planId)) {
    return { valid: false, reason: COUPON_ERROR_CODES.INVALID_PLAN }
  }
  if (![SUPPORTED_CURRENCIES.VND, SUPPORTED_CURRENCIES.USD].includes(currency)) {
    return { valid: false, reason: COUPON_ERROR_CODES.INVALID_CURRENCY }
  }

  const originalPrice = getPlanPrice(planId, currency)

  if (!coupon) {
    return {
      valid: true,
      planId,
      currency,
      originalPrice,
      discountAmount: 0,
      finalPrice: originalPrice,
      coupon: null
    }
  }

  if (coupon._destroy || !coupon.isActive) {
    return { valid: false, reason: COUPON_ERROR_CODES.INACTIVE }
  }

  if (coupon.validFrom && now < Number(coupon.validFrom)) {
    return { valid: false, reason: COUPON_ERROR_CODES.NOT_STARTED, validFrom: Number(coupon.validFrom) }
  }

  if (coupon.validUntil && now > Number(coupon.validUntil)) {
    return { valid: false, reason: COUPON_ERROR_CODES.EXPIRED, validUntil: Number(coupon.validUntil) }
  }

  if (coupon.usageLimit !== null && coupon.usageLimit !== undefined && Number(coupon.usedCount || 0) >= Number(coupon.usageLimit)) {
    return { valid: false, reason: COUPON_ERROR_CODES.USAGE_LIMIT_REACHED }
  }

  const perUserLimit = coupon.perUserLimit !== undefined && coupon.perUserLimit !== null ? Number(coupon.perUserLimit) : 1
  if (userCompletedUses >= perUserLimit) {
    return { valid: false, reason: COUPON_ERROR_CODES.USER_LIMIT_REACHED }
  }

  if (coupon.currency && coupon.currency !== COUPON_CURRENCIES.ALL && coupon.currency !== currency) {
    return { valid: false, reason: COUPON_ERROR_CODES.CURRENCY_MISMATCH, expectedCurrency: coupon.currency }
  }

  if (Array.isArray(coupon.applicablePlans) && coupon.applicablePlans.length > 0 && !coupon.applicablePlans.includes(planId)) {
    return { valid: false, reason: COUPON_ERROR_CODES.PLAN_NOT_ELIGIBLE }
  }

  const minOrderValue = Number(coupon.minOrderValue || 0)
  if (minOrderValue > 0 && originalPrice < minOrderValue) {
    return { valid: false, reason: COUPON_ERROR_CODES.MIN_ORDER_NOT_MET, minOrderValue }
  }

  let rawDiscount = 0
  if (coupon.discountType === DISCOUNT_TYPES.PERCENTAGE) {
    rawDiscount = originalPrice * (Number(coupon.discountValue) / 100)
    if (coupon.maxDiscountAmount !== null && coupon.maxDiscountAmount !== undefined && Number(coupon.maxDiscountAmount) > 0) {
      rawDiscount = Math.min(rawDiscount, Number(coupon.maxDiscountAmount))
    }
  } else if (coupon.discountType === DISCOUNT_TYPES.FIXED) {
    rawDiscount = Number(coupon.discountValue)
  }

  const roundedDiscount = roundCurrencyAmount(rawDiscount, currency)
  const discountAmount = Math.min(originalPrice, Math.max(0, roundedDiscount))
  const finalPrice = roundCurrencyAmount(originalPrice - discountAmount, currency)

  return {
    valid: true,
    planId,
    currency,
    originalPrice,
    discountAmount,
    finalPrice,
    coupon: {
      _id: coupon._id,
      code: coupon.code,
      name: coupon.name,
      discountType: coupon.discountType,
      discountValue: coupon.discountValue,
      maxDiscountAmount: coupon.maxDiscountAmount ?? null,
      currency: coupon.currency || COUPON_CURRENCIES.ALL,
      validUntil: coupon.validUntil
    }
  }
}
