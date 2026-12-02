// Facade giữ tương thích import, ủy quyền hoàn toàn cho PaymentProvider Adapter Registry
export {
  PAYMENT_EVENTS,
  verifyStandardWebhookSignature,
  getPaymentAdapter,
  getActiveInternationalProvider,
  getProvidersStatus,
  isDemoPaymentAllowed,
  payosAdapter,
  polarAdapter,
  dodoAdapter
} from './payments'
