import { StatusCodes } from 'http-status-codes'
import { env } from '~/config/environment'
import { logger } from '~/utils/logger'
import ApiError from '~/utils/ApiError'
import { PLAN_IDS } from '~/utils/plans'
import { PAYMENT_EVENTS, verifyStandardWebhookSignature } from './constants'

const getApiBase = () => (env.POLAR_SANDBOX === 'true'
  ? 'https://sandbox-api.polar.sh/v1'
  : 'https://api.polar.sh/v1')

const getProductIdForPlan = (planId) => {
  const map = {
    [PLAN_IDS.PRO_MONTHLY]: env.POLAR_PRODUCT_PRO_MONTHLY,
    [PLAN_IDS.PRO_YEARLY]: env.POLAR_PRODUCT_PRO_YEARLY,
    [PLAN_IDS.PRO_LIFETIME]: env.POLAR_PRODUCT_PRO_LIFETIME
  }
  return map[planId] || null
}

const isConfigured = () => Boolean(
  env.POLAR_ACCESS_TOKEN &&
  env.POLAR_WEBHOOK_SECRET
)

const createCheckout = async ({
  planId,
  orderNumber,
  userId,
  userEmail,
  returnUrl
}) => {
  const productId = getProductIdForPlan(planId)
  if (!isConfigured() || !productId) {
    throw new ApiError(
      StatusCodes.SERVICE_UNAVAILABLE,
      'Polar is not configured or missing product ID for this plan.'
    )
  }

  let embedOrigin = null
  try {
    if (returnUrl) embedOrigin = new URL(returnUrl).origin
  } catch {
    embedOrigin = null
  }

  const payload = {
    products: [productId],
    success_url: returnUrl,
    ...(embedOrigin ? { embed_origin: embedOrigin } : {}),
    customer_email: userEmail,
    external_customer_id: userId.toString(),
    metadata: {
      user_id: userId.toString(),
      order_number: orderNumber,
      plan_id: planId
    }
  }

  const response = await fetch(`${getApiBase()}/checkouts/`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${env.POLAR_ACCESS_TOKEN}`
    },
    body: JSON.stringify(payload)
  })

  const result = await response.json()
  if (!response.ok || !result?.url) {
    logger.error('[Polar] Failed to create checkout:', result)
    throw new ApiError(
      StatusCodes.BAD_GATEWAY,
      result?.detail || 'Could not initialize Polar checkout.'
    )
  }

  return {
    checkoutUrl: result.url,
    qrCode: null,
    paymentLinkId: result.id || null
  }
}

const verifyWebhook = ({ rawBody, headers }, overrideSecret = null) => {
  return verifyStandardWebhookSignature({
    rawBody,
    headers,
    secret: overrideSecret || env.POLAR_WEBHOOK_SECRET
  })
}

const parseEvent = ({ body, headers = {} }) => {
  const eventType = body?.type
  const data = body?.data || {}
  const metadata = data.metadata || {}
  const webhookId = headers['webhook-id'] || headers['Webhook-Id']

  const base = {
    provider: 'polar',
    eventId: webhookId || `polar:${eventType}:${data.id || Date.now()}`,
    orderNumber: metadata.order_number || null,
    userId: metadata.user_id || data.customer?.external_id || null,
    planId: metadata.plan_id || null,
    externalSubscriptionId: data.subscription_id || (eventType?.startsWith('subscription.') ? data.id : null),
    providerTransactionId: data.id ? String(data.id) : null,
    periodEndMs: data.current_period_end ? Date.parse(data.current_period_end) : null,
    cancelAtPeriodEnd: Boolean(data.cancel_at_period_end),
    rawData: data
  }

  switch (eventType) {
  case 'order.paid':
    return {
      ...base,
      type: data.billing_reason === 'subscription_cycle'
        ? PAYMENT_EVENTS.SUBSCRIPTION_RENEWED
        : PAYMENT_EVENTS.PAYMENT_COMPLETED
    }
  case 'order.refunded':
    return { ...base, type: PAYMENT_EVENTS.PAYMENT_REFUNDED }
  case 'subscription.created':
    return { ...base, type: PAYMENT_EVENTS.SUBSCRIPTION_CREATED }
  case 'subscription.active':
    return { ...base, type: PAYMENT_EVENTS.SUBSCRIPTION_ACTIVATED }
  case 'subscription.cycled':
    return { ...base, type: PAYMENT_EVENTS.SUBSCRIPTION_RENEWED }
  case 'subscription.canceled':
    return { ...base, type: PAYMENT_EVENTS.SUBSCRIPTION_CANCELED }
  case 'subscription.revoked':
    return { ...base, type: PAYMENT_EVENTS.SUBSCRIPTION_EXPIRED }
  default:
    return { ...base, type: PAYMENT_EVENTS.IGNORED }
  }
}

export const polarAdapter = {
  name: 'polar',
  isRecurringCapable: true,
  isConfigured,
  createCheckout,
  verifyWebhook,
  parseEvent
}
