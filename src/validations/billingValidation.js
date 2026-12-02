import Joi from 'joi'
import { StatusCodes } from 'http-status-codes'
import ApiError from '~/utils/ApiError'
import { OBJECT_ID_RULE, OBJECT_ID_RULE_MESSAGE } from '~/utils/validators'
import {
  COUPON_CURRENCIES,
  DISCOUNT_TYPES,
  PAID_PLAN_IDS,
  PAYMENT_PROVIDERS,
  SUPPORTED_CURRENCIES
} from '~/utils/plans'

const validateCoupon = async (req, res, next) => {
  const schema = Joi.object({
    code: Joi.string().required().min(2).max(32).trim(),
    plan: Joi.string().required().valid(...PAID_PLAN_IDS),
    currency: Joi.string().required().valid(...Object.values(SUPPORTED_CURRENCIES))
  })
  try {
    req.body = await schema.validateAsync(req.body, { abortEarly: false })
    next()
  } catch (error) {
    next(new ApiError(StatusCodes.UNPROCESSABLE_ENTITY, error.message))
  }
}

const createCheckout = async (req, res, next) => {
  const schema = Joi.object({
    plan: Joi.string().required().valid(...PAID_PLAN_IDS),
    currency: Joi.string().required().valid(...Object.values(SUPPORTED_CURRENCIES)),
    provider: Joi.string().required().valid(
      PAYMENT_PROVIDERS.PAYOS,
      PAYMENT_PROVIDERS.POLAR,
      PAYMENT_PROVIDERS.DODO,
      'intl',
      PAYMENT_PROVIDERS.DEMO
    ),
    couponCode: Joi.string().allow('', null).max(32).trim().default('')
  })
  try {
    req.body = await schema.validateAsync(req.body, { abortEarly: false })
    next()
  } catch (error) {
    next(new ApiError(StatusCodes.UNPROCESSABLE_ENTITY, error.message))
  }
}

const orderIdParam = async (req, res, next) => {
  const schema = Joi.object({
    orderId: Joi.string().required().pattern(OBJECT_ID_RULE).message(OBJECT_ID_RULE_MESSAGE)
  })
  try {
    await schema.validateAsync(req.params, { abortEarly: false })
    next()
  } catch (error) {
    next(new ApiError(StatusCodes.UNPROCESSABLE_ENTITY, error.message))
  }
}

const demoConfirm = async (req, res, next) => {
  const paramSchema = Joi.object({
    orderId: Joi.string().required().pattern(OBJECT_ID_RULE).message(OBJECT_ID_RULE_MESSAGE)
  })
  const bodySchema = Joi.object({
    action: Joi.string().valid('complete', 'cancel').default('complete')
  })
  try {
    await paramSchema.validateAsync(req.params, { abortEarly: false })
    req.body = await bodySchema.validateAsync(req.body || {}, { abortEarly: false })
    next()
  } catch (error) {
    next(new ApiError(StatusCodes.UNPROCESSABLE_ENTITY, error.message))
  }
}

const createCoupon = async (req, res, next) => {
  const schema = Joi.object({
    code: Joi.string().required().min(3).max(32).trim().uppercase().pattern(/^[A-Z0-9_-]+$/),
    name: Joi.string().required().min(2).max(100).trim(),
    description: Joi.string().allow('', null).max(256).trim().default(''),
    discountType: Joi.string().required().valid(...Object.values(DISCOUNT_TYPES)),
    discountValue: Joi.number().positive().required().when('discountType', {
      is: DISCOUNT_TYPES.PERCENTAGE,
      then: Joi.number().min(1).max(100).required()
    }),
    maxDiscountAmount: Joi.number().positive().allow(null).default(null),
    currency: Joi.string().valid(...Object.values(COUPON_CURRENCIES)).default(COUPON_CURRENCIES.ALL),
    applicablePlans: Joi.array().items(Joi.string().valid(...PAID_PLAN_IDS)).default([]),
    minOrderValue: Joi.number().min(0).default(0),
    validFrom: Joi.number().integer().positive().required(),
    validUntil: Joi.number().integer().positive().required(),
    usageLimit: Joi.number().integer().min(1).allow(null).default(null),
    perUserLimit: Joi.number().integer().min(1).default(1),
    isActive: Joi.boolean().default(true),
    isFeatured: Joi.boolean().default(false)
  })
  try {
    req.body = await schema.validateAsync(req.body, { abortEarly: false })
    next()
  } catch (error) {
    next(new ApiError(StatusCodes.UNPROCESSABLE_ENTITY, error.message))
  }
}

const updateCoupon = async (req, res, next) => {
  const paramSchema = Joi.object({
    couponId: Joi.string().required().pattern(OBJECT_ID_RULE).message(OBJECT_ID_RULE_MESSAGE)
  })
  const bodySchema = Joi.object({
    code: Joi.string().min(3).max(32).trim().uppercase().pattern(/^[A-Z0-9_-]+$/),
    name: Joi.string().min(2).max(100).trim(),
    description: Joi.string().allow('', null).max(256).trim(),
    discountType: Joi.string().valid(...Object.values(DISCOUNT_TYPES)),
    discountValue: Joi.number().positive(),
    maxDiscountAmount: Joi.number().positive().allow(null),
    currency: Joi.string().valid(...Object.values(COUPON_CURRENCIES)),
    applicablePlans: Joi.array().items(Joi.string().valid(...PAID_PLAN_IDS)),
    minOrderValue: Joi.number().min(0),
    validFrom: Joi.number().integer().positive(),
    validUntil: Joi.number().integer().positive(),
    usageLimit: Joi.number().integer().min(1).allow(null),
    perUserLimit: Joi.number().integer().min(1),
    isActive: Joi.boolean(),
    isFeatured: Joi.boolean()
  }).min(1)

  try {
    await paramSchema.validateAsync(req.params, { abortEarly: false })
    req.body = await bodySchema.validateAsync(req.body, { abortEarly: false })
    next()
  } catch (error) {
    next(new ApiError(StatusCodes.UNPROCESSABLE_ENTITY, error.message))
  }
}

const couponIdParam = async (req, res, next) => {
  const schema = Joi.object({
    couponId: Joi.string().required().pattern(OBJECT_ID_RULE).message(OBJECT_ID_RULE_MESSAGE)
  })
  try {
    await schema.validateAsync(req.params, { abortEarly: false })
    next()
  } catch (error) {
    next(new ApiError(StatusCodes.UNPROCESSABLE_ENTITY, error.message))
  }
}

export const billingValidation = {
  validateCoupon,
  createCheckout,
  orderIdParam,
  demoConfirm,
  createCoupon,
  updateCoupon,
  couponIdParam
}
