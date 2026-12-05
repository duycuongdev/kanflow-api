import express from 'express'
import { StatusCodes } from 'http-status-codes'
import { env } from '~/config/environment'
import { authMiddleware } from '~/middlewares/authMiddleware'
import { planMiddleware } from '~/middlewares/planMiddleware'
import { billingValidation } from '~/validations/billingValidation'
import { billingController } from '~/controllers/billingController'

const Router = express.Router()

// Tắt tạm thời các endpoint thanh toán khi chưa bật BILLING_ENABLED=true
Router.use((req, res, next) => {
  if (env.BILLING_ENABLED !== 'true') {
    return res.status(StatusCodes.SERVICE_UNAVAILABLE).json({
      message: 'Billing and payments are currently disabled.'
    })
  }
  next()
})

// Công khai: Lấy danh sách gói cước & chiến dịch khuyến mãi đang chạy
Router.route('/plans')
  .get(billingController.getPlans)

// Webhook cổng thanh toán (payos | polar | dodo - xác thực chữ ký theo từng adapter)
Router.route('/webhooks/:provider')
  .post(billingController.handleWebhook)

// Người dùng đã đăng nhập: xem thông tin gói hiện tại, kiểm tra coupon, khởi tạo thanh toán
Router.route('/me')
  .get(authMiddleware.isAuthorized, billingController.getMyBilling)

Router.route('/coupons/validate')
  .post(authMiddleware.isAuthorized, billingValidation.validateCoupon, billingController.validateCoupon)

Router.route('/checkout')
  .post(authMiddleware.isAuthorized, billingValidation.createCheckout, billingController.createCheckout)

Router.route('/orders/:orderId')
  .get(authMiddleware.isAuthorized, billingValidation.orderIdParam, billingController.getOrder)

Router.route('/orders/:orderId/demo-confirm')
  .post(authMiddleware.isAuthorized, billingValidation.demoConfirm, billingController.confirmDemoOrder)

// Quản trị viên (Admin): theo dõi doanh thu & quản lý mã giảm giá theo từng thời điểm
Router.route('/admin/overview')
  .get(authMiddleware.isAuthorized, planMiddleware.requireAdmin, billingController.adminGetOverview)

Router.route('/admin/coupons')
  .get(authMiddleware.isAuthorized, planMiddleware.requireAdmin, billingController.adminListCoupons)
  .post(authMiddleware.isAuthorized, planMiddleware.requireAdmin, billingValidation.createCoupon, billingController.adminCreateCoupon)

Router.route('/admin/coupons/:couponId')
  .put(authMiddleware.isAuthorized, planMiddleware.requireAdmin, billingValidation.updateCoupon, billingController.adminUpdateCoupon)
  .delete(authMiddleware.isAuthorized, planMiddleware.requireAdmin, billingValidation.couponIdParam, billingController.adminDeleteCoupon)

export const billingRoute = Router
