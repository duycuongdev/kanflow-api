import crypto from 'crypto'

/**
 * Các sự kiện vòng đời thanh toán & subscription chuẩn hóa (Provider-agnostic).
 * Dù dùng PayOS, Polar, Dodo hay Paddle trong tương lai, service chỉ xử lý bộ sự kiện thống nhất này.
 */
export const PAYMENT_EVENTS = {
  PAYMENT_COMPLETED: 'PAYMENT_COMPLETED',
  PAYMENT_FAILED: 'PAYMENT_FAILED',
  PAYMENT_REFUNDED: 'PAYMENT_REFUNDED',
  SUBSCRIPTION_CREATED: 'SUBSCRIPTION_CREATED',
  SUBSCRIPTION_ACTIVATED: 'SUBSCRIPTION_ACTIVATED',
  SUBSCRIPTION_RENEWED: 'SUBSCRIPTION_RENEWED',
  SUBSCRIPTION_CANCELED: 'SUBSCRIPTION_CANCELED',
  SUBSCRIPTION_EXPIRED: 'SUBSCRIPTION_EXPIRED',
  IGNORED: 'IGNORED'
}

export const safeEqualBuffer = (bufA, bufB) => {
  if (!bufA || !bufB || bufA.length !== bufB.length) return false
  try {
    return crypto.timingSafeEqual(bufA, bufB)
  } catch {
    return false
  }
}

/**
 * Xác thực chữ ký theo chuẩn Standard Webhooks (dùng chung cho Polar.sh & Dodo Payments):
 * - Headers: webhook-id, webhook-timestamp, webhook-signature
 * - Chuỗi ký: `${webhookId}.${webhookTimestamp}.${rawBody}`
 * - Secret dạng `whsec_<base64>` được giải mã base64 trước khi tạo HMAC-SHA256
 */
export const verifyStandardWebhookSignature = ({
  rawBody,
  headers = {},
  secret,
  toleranceSeconds = 300,
  nowSeconds = Math.floor(Date.now() / 1000)
}) => {
  if (!rawBody || !secret) return false

  const webhookId = headers['webhook-id'] || headers['Webhook-Id']
  const webhookTimestamp = headers['webhook-timestamp'] || headers['Webhook-Timestamp']
  const webhookSignature = headers['webhook-signature'] || headers['Webhook-Signature']

  if (!webhookId || !webhookTimestamp || !webhookSignature) return false

  const tsNum = Number(webhookTimestamp)
  if (!Number.isFinite(tsNum) || Math.abs(nowSeconds - tsNum) > toleranceSeconds) {
    return false
  }

  const secretKey = String(secret).startsWith('whsec_')
    ? Buffer.from(String(secret).slice(6), 'base64')
    : Buffer.from(String(secret), 'utf8')

  const rawText = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody)
  const signedContent = `${webhookId}.${webhookTimestamp}.${rawText}`
  const expectedDigest = crypto
    .createHmac('sha256', secretKey)
    .update(signedContent)
    .digest('base64')
  const expectedBuf = Buffer.from(expectedDigest, 'utf8')

  // Header có thể chứa nhiều chữ ký phân tách bằng dấu cách (vd: "v1,abc= v1,xyz=")
  const candidates = String(webhookSignature).trim().split(/\s+/)
  return candidates.some((entry) => {
    const [version, sigValue] = entry.split(',')
    if (version !== 'v1' || !sigValue) return false
    return safeEqualBuffer(expectedBuf, Buffer.from(sigValue, 'utf8'))
  })
}
