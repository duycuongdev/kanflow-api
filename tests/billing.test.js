/**
 * Unit tests cho bộ tính giá coupon, PaymentProvider Adapters (PayOS / Polar / Dodo),
 * xác thực Standard Webhooks HMAC-SHA256 và chuẩn hóa vòng đời subscription.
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
  PAYMENT_EVENTS,
  verifyStandardWebhookSignature,
  payosAdapter,
  polarAdapter,
  dodoAdapter
} = require('../build/src/providers/paymentProvider.js')

const { computePayosSignature } = require('../build/src/providers/payments/payosAdapter.js')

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

describe('PaymentProvider Adapters (PayOS / Polar / Dodo) & Webhook Signatures', () => {
  test('PayOS Adapter: xác thực checksum HMAC-SHA256 đúng và chuẩn hóa event', () => {
    const secret = 'test-payos-checksum-key-123'
    const data = { orderCode: 123456, amount: 79000, reference: 'FT12345' }
    const signature = computePayosSignature(data, secret)

    assert.equal(payosAdapter.verifyWebhook({ body: { data, signature } }, secret), true)
    assert.equal(payosAdapter.verifyWebhook({ body: { data: { ...data, amount: 1000 }, signature } }, secret), false)

    const okEvt = payosAdapter.parseEvent({ body: { code: '00', success: true, data } })
    assert.equal(okEvt.type, PAYMENT_EVENTS.PAYMENT_COMPLETED)
    assert.equal(okEvt.payosOrderCode, 123456)

    const failEvt = payosAdapter.parseEvent({ body: { code: '01', success: false, data } })
    assert.equal(failEvt.type, PAYMENT_EVENTS.PAYMENT_FAILED)
  })

  test('Standard Webhooks (Polar & Dodo): xác thực chữ ký hợp lệ, chống sửa payload và chống replay', () => {
    const rawSecretBytes = Buffer.from('super-secret-standard-webhook-key')
    const whsec = `whsec_${rawSecretBytes.toString('base64')}`
    const rawBody = Buffer.from(JSON.stringify({ type: 'subscription.renewed', data: { subscription_id: 'sub_123' } }))
    const nowSec = Math.floor(Date.now() / 1000)
    const msgId = 'msg_abc123'
    const signed = `${msgId}.${nowSec}.${rawBody.toString('utf8')}`
    const validSig = `v1,${crypto.createHmac('sha256', rawSecretBytes).update(signed).digest('base64')}`

    const headers = {
      'webhook-id': msgId,
      'webhook-timestamp': String(nowSec),
      'webhook-signature': validSig
    }

    assert.equal(verifyStandardWebhookSignature({ rawBody, headers, secret: whsec, nowSeconds: nowSec }), true)
    // Tampered body
    assert.equal(verifyStandardWebhookSignature({ rawBody: Buffer.from('{"tampered":true}'), headers, secret: whsec, nowSeconds: nowSec }), false)
    // Replay > 5 phút
    assert.equal(verifyStandardWebhookSignature({ rawBody, headers, secret: whsec, nowSeconds: nowSec + 600 }), false)
  })

  test('Polar Adapter: parse đúng vòng đời order + subscription', () => {
    assert.equal(polarAdapter.parseEvent({ body: { type: 'order.paid', data: { id: 'o1', billing_reason: 'purchase' } } }).type, PAYMENT_EVENTS.PAYMENT_COMPLETED)
    assert.equal(polarAdapter.parseEvent({ body: { type: 'order.paid', data: { id: 'o2', billing_reason: 'subscription_cycle' } } }).type, PAYMENT_EVENTS.SUBSCRIPTION_RENEWED)
    assert.equal(polarAdapter.parseEvent({ body: { type: 'subscription.active', data: { id: 's1' } } }).type, PAYMENT_EVENTS.SUBSCRIPTION_ACTIVATED)
    assert.equal(polarAdapter.parseEvent({ body: { type: 'subscription.cycled', data: { id: 's1' } } }).type, PAYMENT_EVENTS.SUBSCRIPTION_RENEWED)
    assert.equal(polarAdapter.parseEvent({ body: { type: 'subscription.canceled', data: { id: 's1' } } }).type, PAYMENT_EVENTS.SUBSCRIPTION_CANCELED)
    assert.equal(polarAdapter.parseEvent({ body: { type: 'subscription.revoked', data: { id: 's1' } } }).type, PAYMENT_EVENTS.SUBSCRIPTION_EXPIRED)
    assert.equal(polarAdapter.parseEvent({ body: { type: 'order.refunded', data: { id: 'o1' } } }).type, PAYMENT_EVENTS.PAYMENT_REFUNDED)
  })

  test('Dodo Adapter: parse đúng vòng đời payment + subscription', () => {
    assert.equal(dodoAdapter.parseEvent({ body: { type: 'payment.succeeded', data: { payment_id: 'p1' } } }).type, PAYMENT_EVENTS.PAYMENT_COMPLETED)
    assert.equal(dodoAdapter.parseEvent({ body: { type: 'subscription.active', data: { subscription_id: 's2' } } }).type, PAYMENT_EVENTS.SUBSCRIPTION_ACTIVATED)
    assert.equal(dodoAdapter.parseEvent({ body: { type: 'subscription.renewed', data: { subscription_id: 's2' } } }).type, PAYMENT_EVENTS.SUBSCRIPTION_RENEWED)
    assert.equal(dodoAdapter.parseEvent({ body: { type: 'subscription.cancelled', data: { subscription_id: 's2' } } }).type, PAYMENT_EVENTS.SUBSCRIPTION_CANCELED)
    assert.equal(dodoAdapter.parseEvent({ body: { type: 'subscription.expired', data: { subscription_id: 's2' } } }).type, PAYMENT_EVENTS.SUBSCRIPTION_EXPIRED)
    assert.equal(dodoAdapter.parseEvent({ body: { type: 'refund.succeeded', data: { payment_id: 'p1' } } }).type, PAYMENT_EVENTS.PAYMENT_REFUNDED)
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
