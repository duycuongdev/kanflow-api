import express from 'express'
import exitHook from 'async-exit-hook'
import { CONNECT_DB, CLOSE_DB } from '~/config/mongodb'
import { logger } from '~/utils/logger'
import { CREATE_DB_INDEXES } from '~/config/indexes'
import { env } from '~/config/environment'
import { APIs_V1 } from '~/routes/v1'
import { errorHandlingMiddleware } from './middlewares/errorHandlingMiddleware'
import { rateLimiterMiddleware } from './middlewares/rateLimiterMiddleware'
import cors from 'cors'
import { corsOptions } from './config/cors'
import cookieParser from 'cookie-parser'
import socketIo from 'socket.io'
import http from 'http'
import { inviteUserToBoardSocket } from './sockets/inviteUserToBoardSocket'
import { boardSocket, setSocketServerInstance } from './sockets/boardSocket'
import { setScheduleSocketServerInstance } from './sockets/scheduleSocket'
import { setBillingSocketServerInstance } from './sockets/billingSocket'
import { socketAuthMiddleware } from './sockets/socketAuthMiddleware'

const START_SERVER = () => {
  const app = express()

  // Ẩn thông tin framework ExpressJS để chống fingerprinting
  app.disable('x-powered-by')

  // Bật trust proxy để Express đọc đúng IP client khi chạy sau Render/Cloudflare reverse proxy
  app.set('trust proxy', 1)

  // Cấu hình HTTP Security Headers cơ bản (chống MIME sniffing, Clickjacking, XSS)
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('X-XSS-Protection', '1; mode=block')
    next()
  })
  app.use(cookieParser())

  // Fix cái vụ Cache from disk của ExpressJS
  // https://stackoverflow.com/a/53240717/8324172
  app.use((req, res, next) => {
    res.set('Cache-Control', 'no-store')
    next()
  })

  app.use(cors(corsOptions))
  // Route AI (/v1/ai/chat) nhận attachment dạng base64 (PDF/ảnh) nên cần giới hạn body lớn hơn.
  // Đặt parser riêng 20MB TRƯỚC parser chung: parser này sẽ tiêu thụ body trước, parser chung (100KB) không chạy lại
  app.use('/v1/ai', express.json({ limit: '20mb' }))
  // Lưu rawBody cho xác thực HMAC-SHA256 webhook thanh toán (Lemon Squeezy / PayOS)
  app.use(express.json({
    verify: (req, _res, buf) => {
      if (req.originalUrl && req.originalUrl.includes('/billing/webhooks')) {
        req.rawBody = buf
      }
    }
  }))

  // Áp dụng apiLimiter cho toàn bộ router /v1
  app.use('/v1', rateLimiterMiddleware.apiLimiter, APIs_V1)

  // API trả về cho UptimeRobot để check health (tránh lỗi 404)
  app.get('/', (req, res) => {
    res.status(200).json({ message: 'API is running!' })
  })

  // midleware xử lý lỗi tập chung
  app.use(errorHandlingMiddleware)

  // create new server nested in express app
  const server = http.createServer(app)

  // create new socket.io server
  const io = new socketIo.Server(server, { cors: corsOptions })
  // Đăng ký io instance cho service layer (vd: kick member bị remove khỏi board room)
  setSocketServerInstance(io)
  // Đăng ký io instance cho schedule layer (bắn thay đổi bảng lịch tới phòng cá nhân user)
  setScheduleSocketServerInstance(io)
  // Đăng ký io instance cho billing layer (bắn thông báo kích hoạt gói Pro realtime)
  setBillingSocketServerInstance(io)
  // Bắt buộc xác thực JWT ở bước handshake: connection không hợp lệ sẽ bị từ chối ngay
  io.use(socketAuthMiddleware)
  io.on('connection', (socket) => {
    inviteUserToBoardSocket(socket)
    boardSocket(socket, io)
  })

  if (env.BUILD_MODE === 'production') {
    const port = process.env.PORT || 8000
    server.listen(port, () => {
      logger.info(`Hello ${env.AUTHOR}, Back-end server is running successfully at Port ${port}`)
    })
  } else {
    server.listen(env.LOCAL_DEV_APP_PORT, env.LOCAL_DEV_APP_HOST, () => {
      logger.info(`Hello ${env.AUTHOR}, Back-end server is running successfully at Host ${env.LOCAL_DEV_APP_HOST} and Port: ${env.LOCAL_DEV_APP_PORT}`)
    })
  }

  // thực hiện tác vụ cleanup trước khi dừng server lại
  exitHook(() => {
    logger.info('Disconnecting...')
    CLOSE_DB()
    logger.info('Disconnected')

  })
}

// chỉ khi kết nối Database thành công mới start server backend lên
// immediately-invoked / anonymous async function (IIFF)
(async () => {
  try {
    logger.info('Connecting to MongoDB Cloud Atlas...')
    await CONNECT_DB()
    logger.info('Connected to MongoDB Cloud Atlas')

    // Đảm bảo các index cần thiết tồn tại (idempotent, lỗi không chặn khởi động)
    await CREATE_DB_INDEXES()

    START_SERVER()
  } catch (error) {
    logger.error(error)
    process.exit(0)
  }
})()
