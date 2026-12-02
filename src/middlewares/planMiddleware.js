import { StatusCodes } from 'http-status-codes'
import ApiError from '~/utils/ApiError'
import { subscriptionService } from '~/services/subscriptionService'

/**
 * Middleware yêu cầu quyền Admin để quản lý mã giảm giá, chiến dịch & doanh thu
 */
const requireAdmin = (req, res, next) => {
  if (!subscriptionService.isAdminUser(req.currentUser)) {
    next(new ApiError(StatusCodes.FORBIDDEN, 'Admin permission required!'))
    return
  }
  next()
}

export const planMiddleware = {
  requireAdmin
}
