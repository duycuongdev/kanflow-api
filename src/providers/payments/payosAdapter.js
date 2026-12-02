import crypto from 'crypto'
import { StatusCodes } from 'http-status-codes'
import { env } from '~/config/environment'
import { logger } from '~/utils/logger'
import ApiError from '~/utils/ApiError'
import { PAYMENT_EVENTS, safeEqualBuffer } from './constants'

const PAYOS_API_BASE = 'https://api-merchant.payos.vn'

const isConfigured = () => Boolean(
  env.PAYOS_CLIENT_ID &&
  env.PAYOS_API_KEY &&
  env.PAYOS_CHECKSUM_KEY
)

/**
 * Tạo chữ ký HMAC-SHA256 chuẩn PayOS:
 * Sắp xếp key theo bảng chữ cái a-z, nối thành "key=value&..." và ký bằng PAYOS_CHECKSUM_KEY.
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

const createCheckout = async ({
  payosOrderCode,
  amount,
  description,
  returnUrl,
  cancelUrl,
  buyerEmail
}) => {
  if (!isConfigured()) {
    throw new ApiError(StatusCodes.SERVICE_UNAVAILABLE, 'PayOS is not configured on this server.')
  }

  // PayOS giới hạn mô tả tối đa 25 ký tự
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
    bankInfo: {
      accountNumber: result.data.accountNumber || null,
      accountName: result.data.accountName || null,
      bin: result.data.bin || null
    }
  }
}

const verifyWebhook = ({ body }, overrideKey = null) => {
  const key = overrideKey || env.PAYOS_CHECKSUM_KEY
  if (!key || !body?.data || !body?.signature) return false
  const expected = computePayosSignature(body.data, key)
  return safeEqualBuffer(
    Buffer.from(expected, 'hex'),
    Buffer.from(String(body.signature).toLowerCase(), 'hex')
  )
}

/**
 * Chuẩn hóa webhook PayOS thành sự kiện nội bộ.
 * PayOS là thanh toán một lần (không tự trừ tiền định kỳ), nên chỉ phát PAYMENT_COMPLETED / PAYMENT_FAILED.
 */
const parseEvent = ({ body }) => {
  const data = body?.data || {}
  const payosOrderCode = data.orderCode ? Number(data.orderCode) : null
  const isSuccess = body?.success === true && body?.code === '00'

  return {
    provider: 'payos',
    eventId: `payos:${payosOrderCode || 'ping'}:${data.reference || body?.code || '00'}`,
    type: isSuccess ? PAYMENT_EVENTS.PAYMENT_COMPLETED : PAYMENT_EVENTS.PAYMENT_FAILED,
    payosOrderCode,
    orderNumber: null,
    externalSubscriptionId: null,
    amount: Number(data.amount || 0),
    currency: 'VND',
    providerTransactionId: data.reference || (payosOrderCode ? String(payosOrderCode) : null),
    rawData: data
  }
}

export const payosAdapter = {
  name: 'payos',
  isRecurringCapable: false,
  isConfigured,
  createCheckout,
  verifyWebhook,
  parseEvent
}
