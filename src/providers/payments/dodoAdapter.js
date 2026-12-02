import { StatusCodes } from 'http-status-codes'
import { env } from '~/config/environment'
import { logger } from '~/utils/logger'
import ApiError from '~/utils/ApiError'
import { PLAN_IDS } from '~/utils/plans'
import { PAYMENT_EVENTS, verifyStandardWebhookSignature } from './constants'

const getApiBase = () => (env.DODO_ENV === 'live'
  ? 'https://live.dodopayments.com'
  : 'https://test.dodopayments.com')

const getProductIdForPlan = (planId) => {
  const map = {
    [PLAN_IDS.PRO_MONTHLY]: env.DODO_PRODUCT_PRO_MONTHLY,
    [PLAN_IDS.PRO_YEARLY]: env.DODO_PRODUCT_PRO_YEARLY,
    [PLAN_IDS.PRO_LIFETIME]: env.DODO_PRODUCT_PRO_LIFETIME
  }
  return map[planId] || null
}

const isConfigured = () => Boolean(
  env.DODO_PAYMENTS_API_KEY &&
  env.DODO_PAYMENTS_WEBHOOK_KEY
)

const createCheckout = async ({
  planId,
  orderNumber,
  userId,
  userEmail,
  userName,
  returnUrl
}) => {
  const productId = getProductIdForPlan(planId)
  if (!isConfigured() || !productId) {
    throw new ApiError(
      StatusCodes.SERVICE_UNAVAILABLE,
      'Dodo Payments is not configured or missing product ID for this plan.'
    )
  }

  const payload = {
    product_cart: [{ product_id: productId, quantity: 1 }],
    customer: {
      email: userEmail,
      name: userName || userEmail
    },
    return_url: returnUrl,
    metadata: {
      user_id: userId.toString(),
      order_number: orderNumber,
      plan_id: planId
    }
  }

  const response = await fetch(`${getApiBase()}/checkouts`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${env.DODO_PAYMENTS_API_KEY}`
    },
    body: JSON.stringify(payload)
  })

  const result = await response.json()
  if (!response.ok || !result?.checkout_url) {
    logger.error('[DodoPayments] Failed to create checkout:', result)
    throw new ApiError(
      StatusCodes.BAD_GATEWAY,
      result?.message || 'Could not initialize Dodo Payments checkout.'
    )
  }

  return {
    checkoutUrl: result.checkout_url,
    qrCode: null,
    paymentLinkId: result.session_id || null
  }
}

const verifyWebhook = ({ rawBody, headers }, overrideKey = null) => {
  return verifyStandardWebhookSignature({
    rawBody,
    headers,
    secret: overrideKey || env.DODO_PAYMENTS_WEBHOOK_KEY
  })
}

const parseEvent = ({ body, headers = {} }) => {
  const eventType = body?.type
  const data = body?.data || {}
  const metadata = data.metadata || {}
  const webhookId = headers['webhook-id'] || headers['Webhook-Id']

  const base = {
    provider: 'dodo',
    eventId: webhookId || `dodo:${eventType}:${data.payment_id || data.subscription_id || Date.now()}`,
    orderNumber: metadata.order_number || null,
    userId: metadata.user_id || null,
    planId: metadata.plan_id || null,
    externalSubscriptionId: data.subscription_id || null,
    providerTransactionId: data.payment_id || data.subscription_id || null,
    periodEndMs: data.next_billing_date ? Date.parse(data.next_billing_date) : null,
    cancelAtPeriodEnd: Boolean(data.cancel_at_next_billing_date),
    rawData: data
  }

  switch (eventType) {
  case 'payment.succeeded':
    return { ...base, type: PAYMENT_EVENTS.PAYMENT_COMPLETED }
  case 'payment.failed':
    return { ...base, type: PAYMENT_EVENTS.PAYMENT_FAILED }
  case 'refund.succeeded':
    return { ...base, type: PAYMENT_EVENTS.PAYMENT_REFUNDED }
  case 'subscription.active':
    return { ...base, type: PAYMENT_EVENTS.SUBSCRIPTION_ACTIVATED }
  case 'subscription.renewed':
    return { ...base, type: PAYMENT_EVENTS.SUBSCRIPTION_RENEWED }
  case 'subscription.cancelled':
  case 'subscription.canceled':
    return { ...base, type: PAYMENT_EVENTS.SUBSCRIPTION_CANCELED }
  case 'subscription.expired':
  case 'subscription.failed':
  case 'subscription.on_hold':
    return { ...base, type: PAYMENT_EVENTS.SUBSCRIPTION_EXPIRED }
  default:
    return { ...base, type: PAYMENT_EVENTS.IGNORED }
  }
}

export const dodoAdapter = {
  name: 'dodo',
  isRecurringCapable: true,
  isConfigured,
  createCheckout,
  verifyWebhook,
  parseEvent
}
