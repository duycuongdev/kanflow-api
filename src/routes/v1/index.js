import express from 'express'
import { StatusCodes } from 'http-status-codes'
import swaggerUi from 'swagger-ui-express'
import { boardRouter } from './boardRoute'
import { columnRouter } from './columnRouter'
import { cardRouter } from './cardRouter'
import { userRoute } from './userRoute'
import { invitationRoute } from './invitationRoute'
import { focusSessionRoute } from './focusSessionRoute'
import { scheduleRoute } from './scheduleRoute'
import { aiRouter } from './aiRoute'
import { billingRoute } from './billingRoute'
import { GET_DB } from '~/config/mongodb'
import { openApiSpec } from '~/docs/openApi'

const Router = express.Router()

// check api
Router.get('/status', (req, res) => {
  res.status(StatusCodes.OK).json({ message: 'APIs V1 are ready to use' })
})

// Tài liệu API: Swagger UI tại /v1/docs | JSON spec tại /v1/docs.json
Router.get('/docs.json', (req, res) => {
  res.status(StatusCodes.OK).json(openApiSpec)
})
Router.use('/docs', swaggerUi.serve, swaggerUi.setup(openApiSpec, {
  customSiteTitle: 'Kanflow API Docs',
  customCss: '.swagger-ui .topbar { display: none }'
}))

/**
 * Health check cho monitoring (UptimeRobot, Render Health Check Path, ...)
 * - Ping thật xuống MongoDB để biết DB còn sống không (không chỉ "server còn chạy")
 * - 200 khi mọi thứ OK, 503 SERVICE_UNAVAILABLE khi DB chập chờn để monitoring cảnh báo
 */
Router.get('/health', async (req, res) => {
  const payload = {
    status: 'ok',
    db: 'up',
    uptime: Math.round(process.uptime()),
    timestamp: new Date().toISOString()
  }
  try {
    await GET_DB().command({ ping: 1 })
    res.status(StatusCodes.OK).json(payload)
  } catch (error) {
    res.status(StatusCodes.SERVICE_UNAVAILABLE).json({
      ...payload,
      status: 'degraded',
      db: 'down',
      error: error?.message || 'database ping failed'
    })
  }
})

// boards api
Router.use('/boards', boardRouter )

// columns api
Router.use('/columns', columnRouter )

// cards api
Router.use('/cards', cardRouter )

// user api
Router.use('/users', userRoute )

// invitation api
Router.use('/invitations', invitationRoute )

// focus session api (thống kê focus + bảng xếp hạng)
Router.use('/focus-sessions', focusSessionRoute)

// schedule api (bảng lịch cá nhân)
Router.use('/schedules', scheduleRoute)

// AI Assistant api
Router.use('/ai', aiRouter)

// Billing, Subscriptions, Coupons & Payments api
Router.use('/billing', billingRoute)

export const APIs_V1 = Router
