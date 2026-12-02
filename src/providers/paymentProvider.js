import crypto from 'crypto'
import { StatusCodes } from 'http-status-codes'
import { env } from '~/config/environment'
import { logger } from '~/utils/logger'
import ApiError from '~/utils/ApiError'
import { PLAN_IDS } from '~/utils/plans'

const PAYOS_API_BASE = 'https://api-merchant.payos.vn'
const LEMONSQUEEZY_API_BASE = 'https://api.lemonsqueezy.com/v1'

export const isPayosConfigured = () => Boolean(
  env.PAYOS_CLIENT_ID &&
  env.PAYOS_API_KEY &&
  env.PAYOS_CHECKSUM_KEY
)

export const isLemonSqueezyConfigured = () => Boolean(
  env.LEMONSQUEEZY_API_KEY &&
  env.LEMONSQUEEZY_STORE_ID &&
  env.LEMONSQUEEZY_WEBHOOK_SECRET
)

/**
 * Cho phép chế độ checkout thử nghiệm (Sandbox/Demo):
 * - Bật tự động ở môi trường dev nếu chưa cấu hình khóa merchant thật, hoặc khi PAYMENT_DEMO_MODE='true'
 * - Tắt hoàn toàn ở production nếu không bật PAYMENT_DEMO_MODE='true' rõ ràng
 */
export const isDemoPaymentAllowed = () => {
  if (env.PAYMENT_DEMO_MODE === 'true') return true
  if (env.PAYMENT_DEMO_MODE === 'false') return false
  return env.BUILD_MODE === 'dev'
}

/**
 * Tạo chuỗi chữ ký HMAC-SHA256 theo đúng chuẩn PayOS:
 * Sắp xếp key theo bảng chữ cái a-z, nối thành "key=value&..." rồi ký bằng checksumKey.
 */
export const computePayosSignature = (dataObj, checksumKey) => {
  if (!dataObj || !checksumKey) return ''
  const sortedKeys = Object.keys(dataObj).sort()
  const queryString = sortedKeys.map((key) => {
    let val = dataObj[key]
    if (val === null || val === undefined || val === 'null' || val === 'undefined') {
      val = ''
    } else if (Array.isArray(val) || typeof val === 'object') {
      val = JSON.stringify(val)
    }
    return `${key}=${val}`
  }).join('&')

  return crypto
    .createHmac('sha256', checksumKey)
    .update(queryString)
    .digest('hex')
}

const safeEqualHex = (sigA, sigB) => {
  if (!sigA || !sigB || sigA.length !== sigB.length) return false
  try {
    return crypto.timingSafeEqual(Buffer.from(sigA, 'hex'), Buffer.from(sigB, 'hex'))
  } catch {
    return false
  }
}

export const verifyPayosWebhookSignature = (webhookBody, checksumKey = env.PAYOS_CHECKSUM_KEY) => {
  if (!checksumKey || !webhookBody?.data || !webhookBody?.signature) return false
  const expected = computePayosSignature(webhookBody.data, checksumKey)
  return safeEqualHex(expected, String(webhookBody.signature).toLowerCase())
}

export const verifyLemonSqueezyWebhookSignature = (rawBody, signatureHeader, webhookSecret = env.LEMONSQUEEZY_WEBHOOK_SECRET) => {
  if (!webhookSecret || !rawBody || !signatureHeader) return false
  const hmac = crypto.createHmac('sha256', webhookSecret)
  const digest = hmac.update(rawBody).digest('hex')
  return safeEqualHex(digest, String(signatureHeader).trim().toLowerCase())
}

/**
 * Tạo link thanh toán + mã VietQR qua PayOS API v2
 */
const createPayosPaymentLink = async ({
  payosOrderCode,
  amount,
  description,
  returnUrl,
  cancelUrl,
  buyerEmail
}) => {
  if (!isPayosConfigured()) {
    throw new ApiError(StatusCodes.SERVICE_UNAVAILABLE, 'PayOS is not configured on this server.')
  }

  // PayOS giới hạn description tối đa 25 ký tự
  const cleanDescription = String(description || 'Kanflow Pro').slice(0, 25)
  const signaturePayload = {
    amount: Math.round(Number(amount)),
    cancelUrl,
    description: cleanDescription,
    orderCode: Number(payosOrderCode),
    returnUrl
  }
  const signature = computePayosSignature(signaturePayload, env.PAYOS_CHECKSUM_KEY)

  const response = await fetch(`${PAYOS_API_BASE}/v2/payment-requests`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-client-id': env.PAYOS_CLIENT_ID,
      'x-api-key': env.PAYOS_API_KEY
    },
    body: JSON.stringify({
      ...signaturePayload,
      buyerEmail,
      signature
    })
  })

  const result = await response.json()
  if (!response.ok || result?.code !== '00' || !result?.data) {
    logger.error('[PayOS] Failed to create payment link:', result)
    throw new ApiError(
      StatusCodes.BAD_GATEWAY,
      result?.desc || 'Could not create PayOS payment link.'
    )
  }

  return {
    checkoutUrl: result.data.checkoutUrl,
    qrCode: result.data.qrCode || null,
    paymentLinkId: result.data.paymentLinkId || null,
    accountNumber: result.data.accountNumber || null,
    accountName: result.data.accountName || null,
    bin: result.data.bin || null
  }
}

const getLemonVariantIdForPlan = (planId) => {
  const mapping = {
    [PLAN_IDS.PRO_MONTHLY]: env.LEMONSQUEEZY_VARIANT_PRO_MONTHLY,
    [PLAN_IDS.PRO_YEARLY]: env.LEMONSQUEEZY_VARIANT_PRO_YEARLY,
    [PLAN_IDS.PRO_LIFETIME]: env.LEMONSQUEEZY_VARIANT_PRO_LIFETIME
  }
  return mapping[planId] || null
}

/**
 * Tạo trang thanh toán quốc tế qua Lemon Squeezy Checkouts API
 */
const createLemonSqueezyCheckout = async ({
  planId,
  finalPriceUsd,
  orderNumber,
  userId,
  userEmail,
  userName,
  returnUrl
}) => {
  const variantId = getLemonVariantIdForPlan(planId)
  if (!isLemonSqueezyConfigured() || !variantId) {
    throw new ApiError(
      StatusCodes.SERVICE_UNAVAILABLE,
      'Lemon Squeezy is not configured or missing variant ID for this plan.'
    )
  }

  // Lemon Squeezy custom_price nhận đơn vị xu (cents)
  const customPriceCents = Math.max(50, Math.round(Number(finalPriceUsd) * 100))

  const payload = {
    data: {
      type: 'checkouts',
      attributes: {
        custom_price: customPriceCents,
        product_options: {
          enabled_variants: [Number(variantId)],
          redirect_url: returnUrl
        },
        checkout_data: {
          email: userEmail,
          name: userName || userEmail,
          custom: {
            user_id: userId.toString(),
            order_number: orderNumber,
            plan_id: planId
          }
        }
      },
      relationships: {
        store: {
          data: { type: 'stores', id: String(env.LEMONSQUEEZY_STORE_ID) }
        },
        variant: {
          data: { type: 'variants', id: String(variantId) }
        }
      }
    }
  }

  const response = await fetch(`${LEMONSQUEEZY_API_BASE}/checkouts`, {
    method: 'POST',
    headers: {
      'Accept': 'application/vnd.api+json',
      'Content-Type': 'application/vnd.api+json',
      'Authorization': `Bearer ${env.LEMONSQUEEZY_API_KEY}`
    },
    body: JSON.stringify(payload)
  })

  const result = await response.json()
  const checkoutUrl = result?.data?.attributes?.url
  if (!response.ok || !checkoutUrl) {
    logger.error('[LemonSqueezy] Failed to create checkout:', result)
    throw new ApiError(
      StatusCodes.BAD_GATEWAY,
      result?.errors?.[0]?.detail || 'Could not initialize Lemon Squeezy checkout.'
    )
  }

  return {
    checkoutUrl,
    paymentLinkId: result?.data?.id || null
  }
}

export const paymentProvider = {
  isPayosConfigured,
  isLemonSqueezyConfigured,
  isDemoPaymentAllowed,
  computePayosSignature,
  verifyPayosWebhookSignature,
  verifyLemonSqueezyWebhookSignature,
  createPayosPaymentLink,
  createLemonSqueezyCheckout
}
