/**
 * Unit tests cho bộ tính giá coupon, kiểm tra thời hạn/giới hạn và xác thực chữ ký PayOS / Lemon Squeezy.
 * Chạy: npm run build && npm test
 */
const { test, describe } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')

const {
  PLAN_IDS,
  SUPPORTED_CURRENCIES,
  COUPON_CURRENCIES,
  DISCOUNT_TYPES,
  COUPON_ERROR_CODES,
  roundCurrencyAmount,
  calculateCouponPricing
} = require('../build/src/utils/plans.js')

const {
  computePayosSignature,
  verifyPayosWebhookSignature,
  verifyLemonSqueezyWebhookSignature
} = require('../build/src/providers/paymentProvider.js')

const { billingValidation } = require('../build/src/validations/billingValidation.js')

const runMiddleware = (middleware, req) => new Promise((resolve) => {
  let nextArg = null
  const res = { status: () => res, json: () => res }
  middleware(req, res, (arg) => { nextArg = arg; resolve(nextArg) })
})

describe('roundCurrencyAmount', () => {
  test('VND làm tròn số nguyên dương >= 0', () => {
    assert.equal(roundCurrencyAmount(55929.7, 'VND'), 55930)
    assert.equal(roundCurrencyAmount(-500, 'VND'), 0)
  })

  test('USD làm tròn tối đa 2 chữ số thập phân', () => {
    assert.equal(roundCurrencyAmount(25.193, 'USD'), 25.19)
    assert.equal(roundCurrencyAmount(25.196, 'USD'), 25.2)
    assert.equal(roundCurrencyAmount(-2, 'USD'), 0)
  })
})

describe('calculateCouponPricing (thời điểm, giới hạn & đa tiền tệ)', () => {
  const now = 1796000000000
  const baseCoupon = {
    _id: '6a5d5c8ca9256eacdc52f200',
    code: 'SALE30',
    name: 'Flash Sale 30%',
    discountType: DISCOUNT_TYPES.PERCENTAGE,
    discountValue: 30,
    maxDiscountAmount: null,
    currency: COUPON_CURRENCIES.ALL,
    applicablePlans: [],
    minOrderValue: 0,
    validFrom: now - 3600000,
    validUntil: now + 3600000,
    usageLimit: 100,
    usedCount: 10,
    perUserLimit: 1,
    isActive: true,
    _destroy: false
  }

  test('không nhập mã giảm giá -> trả nguyên giá', () => {
    const res = calculateCouponPricing({ planId: PLAN_IDS.PRO_MONTHLY, currency: SUPPORTED_CURRENCIES.VND, now })
    assert.equal(res.valid, true)
    assert.equal(res.originalPrice, 79000)
    assert.equal(res.discountAmount, 0)
    assert.equal(res.finalPrice, 79000)
  })

  test('giảm 30% cho cả VND và USD', () => {
    const vnd = calculateCouponPricing({
      planId: PLAN_IDS.PRO_YEARLY,
      currency: SUPPORTED_CURRENCIES.VND,
      coupon: baseCoupon,
      now
    })
    assert.equal(vnd.valid, true)
    assert.equal(vnd.discountAmount, 209700)
    assert.equal(vnd.finalPrice, 489300)

    const usd = calculateCouponPricing({
      planId: PLAN_IDS.PRO_YEARLY,
      currency: SUPPORTED_CURRENCIES.USD,
      coupon: baseCoupon,
      now
    })
    assert.equal(usd.valid, true)
    assert.equal(usd.discountAmount, 10.8)
    assert.equal(usd.finalPrice, 25.19)
  })

  test('chặn trần maxDiscountAmount khi giảm theo %', () => {
    const cappedCoupon = { ...baseCoupon, discountValue: 50, maxDiscountAmount: 100000 }
    const res = calculateCouponPricing({
      planId: PLAN_IDS.PRO_YEARLY,
      currency: SUPPORTED_CURRENCIES.VND,
      coupon: cappedCoupon,
      now
    })
    assert.equal(res.valid, true)
    assert.equal(res.discountAmount, 100000)
    assert.equal(res.finalPrice, 599000)
  })

  test('mã giảm số tiền cố định vượt giá gốc -> clamp finalPrice = 0', () => {
    const freeVoucher = {
      ...baseCoupon,
      discountType: DISCOUNT_TYPES.FIXED,
      discountValue: 100000,
      currency: COUPON_CURRENCIES.VND
    }
    const res = calculateCouponPricing({
      planId: PLAN_IDS.PRO_MONTHLY,
      currency: SUPPORTED_CURRENCIES.VND,
      coupon: freeVoucher,
      now
    })
    assert.equal(res.valid, true)
    assert.equal(res.discountAmount, 79000)
    assert.equal(res.finalPrice, 0)
  })

  test('mã chưa tới thời điểm validFrom -> NOT_STARTED', () => {
    const futureCoupon = { ...baseCoupon, validFrom: now + 60000, validUntil: now + 120000 }
    const res = calculateCouponPricing({
      planId: PLAN_IDS.PRO_MONTHLY,
      currency: SUPPORTED_CURRENCIES.VND,
      coupon: futureCoupon,
      now
    })
    assert.equal(res.valid, false)
    assert.equal(res.reason, COUPON_ERROR_CODES.NOT_STARTED)
  })

  test('mã đã hết hạn validUntil -> EXPIRED', () => {
    const expiredCoupon = { ...baseCoupon, validFrom: now - 120000, validUntil: now - 1000 }
    const res = calculateCouponPricing({
      planId: PLAN_IDS.PRO_MONTHLY,
      currency: SUPPORTED_CURRENCIES.VND,
      coupon: expiredCoupon,
      now
    })
    assert.equal(res.valid, false)
    assert.equal(res.reason, COUPON_ERROR_CODES.EXPIRED)
  })

  test('mã đã hết tổng lượt dùng -> USAGE_LIMIT_REACHED', () => {
    const exhausted = { ...baseCoupon, usageLimit: 50, usedCount: 50 }
    const res = calculateCouponPricing({
      planId: PLAN_IDS.PRO_MONTHLY,
      currency: SUPPORTED_CURRENCIES.USD,
      coupon: exhausted,
      now
    })
    assert.equal(res.valid, false)
    assert.equal(res.reason, COUPON_ERROR_CODES.USAGE_LIMIT_REACHED)
  })

  test('người dùng đã dùng hết lượt perUserLimit -> USER_LIMIT_REACHED', () => {
    const res = calculateCouponPricing({
      planId: PLAN_IDS.PRO_MONTHLY,
      currency: SUPPORTED_CURRENCIES.USD,
      coupon: baseCoupon,
      userCompletedUses: 1,
      now
    })
    assert.equal(res.valid, false)
    assert.equal(res.reason, COUPON_ERROR_CODES.USER_LIMIT_REACHED)
  })

  test('sai loại tiền tệ (VND vs USD) -> CURRENCY_MISMATCH', () => {
    const vndOnly = { ...baseCoupon, currency: COUPON_CURRENCIES.VND }
    const res = calculateCouponPricing({
      planId: PLAN_IDS.PRO_YEARLY,
      currency: SUPPORTED_CURRENCIES.USD,
      coupon: vndOnly,
      now
    })
    assert.equal(res.valid, false)
    assert.equal(res.reason, COUPON_ERROR_CODES.CURRENCY_MISMATCH)
  })

  test('không áp dụng cho gói đang chọn -> PLAN_NOT_ELIGIBLE', () => {
    const yearlyOnly = { ...baseCoupon, applicablePlans: [PLAN_IDS.PRO_YEARLY] }
    const res = calculateCouponPricing({
      planId: PLAN_IDS.PRO_MONTHLY,
      currency: SUPPORTED_CURRENCIES.VND,
      coupon: yearlyOnly,
      now
    })
    assert.equal(res.valid, false)
    assert.equal(res.reason, COUPON_ERROR_CODES.PLAN_NOT_ELIGIBLE)
  })
})

describe('Webhook HMAC-SHA256 Signatures', () => {
  test('xác thực chữ ký PayOS webhook đúng và từ chối payload bị sửa', () => {
    const secret = 'test-payos-checksum-key-123'
    const data = { orderCode: 123456, amount: 79000, reference: 'FT12345' }
    const signature = computePayosSignature(data, secret)

    assert.equal(verifyPayosWebhookSignature({ data, signature }, secret), true)
    assert.equal(verifyPayosWebhookSignature({ data: { ...data, amount: 1000 }, signature }, secret), false)
  })

  test('xác thực chữ ký Lemon Squeezy X-Signature đúng và từ chối chữ ký giả mạo', () => {
    const secret = 'lemon-secret-xyz'
    const rawBody = Buffer.from(JSON.stringify({ meta: { event_name: 'order_created' } }))
    const validSig = crypto.createHmac('sha256', secret).update(rawBody).digest('hex')

    assert.equal(verifyLemonSqueezyWebhookSignature(rawBody, validSig, secret), true)
    assert.equal(verifyLemonSqueezyWebhookSignature(rawBody, '0'.repeat(validSig.length), secret), false)
  })
})

describe('billingValidation', () => {
  test('validate createCoupon hợp lệ -> next()', async () => {
    const now = Date.now()
    const err = await runMiddleware(billingValidation.createCoupon, {
      body: {
        code: 'tet2027',
        name: 'Tet Promo',
        discountType: 'percentage',
        discountValue: 25,
        currency: 'ALL',
        validFrom: now,
        validUntil: now + 86400000
      }
    })
    assert.equal(err, undefined)
  })

  test('createCoupon phần trăm > 100 -> 422', async () => {
    const now = Date.now()
    const err = await runMiddleware(billingValidation.createCoupon, {
      body: {
        code: 'OVER100',
        name: 'Invalid',
        discountType: 'percentage',
        discountValue: 150,
        validFrom: now,
        validUntil: now + 86400000
      }
    })
    assert.equal(err.statusCode, 422)
  })
})
