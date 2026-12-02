import { env } from '~/config/environment'
import { PAYMENT_PROVIDERS } from '~/utils/plans'
import { payosAdapter } from './payosAdapter'
import { polarAdapter } from './polarAdapter'
import { dodoAdapter } from './dodoAdapter'
import { PAYMENT_EVENTS, verifyStandardWebhookSignature } from './constants'

/**
 * PaymentProvider Registry (Adapter Pattern):
 * Dễ dàng thêm nhà cung cấp mới (vd: Paddle, Stripe Managed Payments) bằng cách đăng ký thêm adapter
 * triển khai { createCheckout, verifyWebhook, parseEvent } mà không sửa logic kích hoạt gói.
 */
const ADAPTERS = {
  [PAYMENT_PROVIDERS.PAYOS]: payosAdapter,
  [PAYMENT_PROVIDERS.POLAR]: polarAdapter,
  [PAYMENT_PROVIDERS.DODO]: dodoAdapter
}

export const getPaymentAdapter = (providerName) => ADAPTERS[providerName] || null

export const getActiveInternationalProvider = () => {
  if (env.INTL_PAYMENT_PROVIDER && ADAPTERS[env.INTL_PAYMENT_PROVIDER]) {
    return env.INTL_PAYMENT_PROVIDER
  }
  if (dodoAdapter.isConfigured() && !polarAdapter.isConfigured()) {
    return PAYMENT_PROVIDERS.DODO
  }
  return PAYMENT_PROVIDERS.POLAR
}

export const isDemoPaymentAllowed = () => {
  if (env.PAYMENT_DEMO_MODE === 'true') return true
  if (env.PAYMENT_DEMO_MODE === 'false') return false
  return env.BUILD_MODE === 'dev'
}

export const getProvidersStatus = () => {
  const activeIntlProvider = getActiveInternationalProvider()
  const activeIntlAdapter = getPaymentAdapter(activeIntlProvider)

  return {
    payosConfigured: payosAdapter.isConfigured(),
    polarConfigured: polarAdapter.isConfigured(),
    dodoConfigured: dodoAdapter.isConfigured(),
    activeIntlProvider,
    intlConfigured: Boolean(activeIntlAdapter?.isConfigured()),
    demoEnabled: isDemoPaymentAllowed()
  }
}

export {
  PAYMENT_EVENTS,
  verifyStandardWebhookSignature,
  payosAdapter,
  polarAdapter,
  dodoAdapter
}
