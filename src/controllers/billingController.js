import { StatusCodes } from 'http-status-codes'
import { billingService } from '~/services/billingService'

const getPlans = async (req, res, next) => {
  try {
    const result = await billingService.getPlansAndCampaign()
    res.status(StatusCodes.OK).json(result)
  } catch (error) { next(error) }
}

const getMyBilling = async (req, res, next) => {
  try {
    const result = await billingService.getMyBillingSummary(req.currentUser)
    res.status(StatusCodes.OK).json(result)
  } catch (error) { next(error) }
}

const validateCoupon = async (req, res, next) => {
  try {
    const result = await billingService.validateCoupon(req.currentUser, req.body)
    res.status(StatusCodes.OK).json(result)
  } catch (error) { next(error) }
}

const createCheckout = async (req, res, next) => {
  try {
    const result = await billingService.createCheckout(req.currentUser, req.body)
    res.status(StatusCodes.CREATED).json(result)
  } catch (error) { next(error) }
}

const getOrder = async (req, res, next) => {
  try {
    const order = await billingService.getOrderDetails(req.jwtDecoded._id, req.params.orderId)
    res.status(StatusCodes.OK).json(order)
  } catch (error) { next(error) }
}

const confirmDemoOrder = async (req, res, next) => {
  try {
    const result = await billingService.confirmDemoOrder(req.currentUser, req.params.orderId, req.body.action)
    res.status(StatusCodes.OK).json(result)
  } catch (error) { next(error) }
}

const handlePayosWebhook = async (req, res, next) => {
  try {
    const result = await billingService.handlePayosWebhook(req.body)
    res.status(StatusCodes.OK).json(result)
  } catch (error) { next(error) }
}

const handleLemonSqueezyWebhook = async (req, res, next) => {
  try {
    const signature = req.headers['x-signature']
    const rawBody = req.rawBody || Buffer.from(JSON.stringify(req.body || {}))
    const result = await billingService.handleLemonSqueezyWebhook(rawBody, signature)
    res.status(StatusCodes.OK).json(result)
  } catch (error) { next(error) }
}

const adminGetOverview = async (req, res, next) => {
  try {
    const result = await billingService.adminGetOverview()
    res.status(StatusCodes.OK).json(result)
  } catch (error) { next(error) }
}

const adminListCoupons = async (req, res, next) => {
  try {
    const result = await billingService.adminListCoupons()
    res.status(StatusCodes.OK).json(result)
  } catch (error) { next(error) }
}

const adminCreateCoupon = async (req, res, next) => {
  try {
    const created = await billingService.adminCreateCoupon(req.jwtDecoded._id, req.body)
    res.status(StatusCodes.CREATED).json(created)
  } catch (error) { next(error) }
}

const adminUpdateCoupon = async (req, res, next) => {
  try {
    const updated = await billingService.adminUpdateCoupon(req.params.couponId, req.body)
    res.status(StatusCodes.OK).json(updated)
  } catch (error) { next(error) }
}

const adminDeleteCoupon = async (req, res, next) => {
  try {
    const result = await billingService.adminDeleteCoupon(req.params.couponId)
    res.status(StatusCodes.OK).json(result)
  } catch (error) { next(error) }
}

export const billingController = {
  getPlans,
  getMyBilling,
  validateCoupon,
  createCheckout,
  getOrder,
  confirmDemoOrder,
  handlePayosWebhook,
  handleLemonSqueezyWebhook,
  adminGetOverview,
  adminListCoupons,
  adminCreateCoupon,
  adminUpdateCoupon,
  adminDeleteCoupon
}
