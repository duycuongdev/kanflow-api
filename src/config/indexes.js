import { GET_DB } from '~/config/mongodb'
import { logger } from '~/utils/logger'

/**
 * Khai báo các index cho các collection
 * - Tăng tốc các query $lookup / $match theo boardId, columnId, memberIds...
 * - Unique index email chặn trùng lặp tài khoản ở tầng DB (race condition khi 2 request đăng ký song song)
 * - createIndexes là idempotent (đã tồn tại thì bỏ qua) nên chạy an toàn mỗi lần khởi động
 *
 * LƯU Ý: lỗi tạo index chỉ được log và KHÔNG làm sập server
 * (ví dụ unique index thất bại do dữ liệu cũ đang có email trùng - cần xử lý dữ liệu thủ công)
 */

const INDEX_DEFINITIONS = [
  {
    collection: 'users',
    indexes: [
      { key: { email: 1 }, unique: true, name: 'uniq_email' }
    ]
  },
  {
    collection: 'boards',
    indexes: [
      { key: { ownerIds: 1 }, name: 'idx_ownerIds' },
      { key: { memberIds: 1 }, name: 'idx_memberIds' },
      { key: { _destroy: 1, title: 1 }, name: 'idx_destroy_title' }
    ]
  },
  {
    collection: 'columns',
    indexes: [
      { key: { boardId: 1 }, name: 'idx_boardId' }
    ]
  },
  {
    collection: 'cards',
    indexes: [
      { key: { boardId: 1 }, name: 'idx_boardId' },
      { key: { columnId: 1 }, name: 'idx_columnId' },
      { key: { memberIds: 1, dueDate: 1 }, name: 'idx_memberIds_dueDate' }
    ]
  },
  {
    collection: 'invitations',
    indexes: [
      { key: { inviteeId: 1 }, name: 'idx_inviteeId' },
      { key: { inviterId: 1 }, name: 'idx_inviterId' },
      { key: { 'boardInvitation.boardId': 1 }, name: 'idx_boardInvitation_boardId' }
    ]
  },
  {
    collection: 'refresh_tokens',
    indexes: [
      { key: { tokenHash: 1 }, unique: true, name: 'uniq_tokenHash' },
      { key: { userId: 1 }, name: 'idx_userId' },
      // TTL index: MongoDB tự động xóa document khi quá expiresAt
      { key: { expiresAt: 1 }, expireAfterSeconds: 0, name: 'ttl_expiresAt' }
    ]
  },
  {
    collection: 'focus_sessions',
    indexes: [
      { key: { userId: 1, startedAt: -1 }, name: 'idx_userId_startedAt' },
      { key: { startedAt: -1 }, name: 'idx_startedAt' }
    ]
  },
  {
    collection: 'schedules',
    indexes: [
      { key: { userId: 1, startAt: 1 }, name: 'idx_userId_startAt' },
      { key: { userId: 1, _destroy: 1, startAt: 1, endAt: 1 }, name: 'idx_userId_destroy_startAt_endAt' }
    ]
  },
  {
    collection: 'subscriptions',
    indexes: [
      { key: { userId: 1 }, unique: true, name: 'uniq_subscription_userId' },
      { key: { externalSubscriptionId: 1 }, sparse: true, name: 'idx_externalSubscriptionId' },
      { key: { status: 1, endDate: 1 }, name: 'idx_status_endDate' }
    ]
  },
  {
    collection: 'webhook_events',
    indexes: [
      { key: { provider: 1, eventId: 1 }, unique: true, name: 'uniq_provider_eventId' },
      { key: { expiresAt: 1 }, expireAfterSeconds: 0, name: 'ttl_webhook_expiresAt' }
    ]
  },
  {
    collection: 'coupons',
    indexes: [
      { key: { code: 1 }, unique: true, name: 'uniq_coupon_code' },
      { key: { isActive: 1, isFeatured: 1, validFrom: 1, validUntil: 1 }, name: 'idx_coupon_campaign' }
    ]
  },
  {
    collection: 'coupon_redemptions',
    indexes: [
      { key: { orderId: 1 }, unique: true, name: 'uniq_redemption_orderId' },
      { key: { couponId: 1, userId: 1 }, name: 'idx_couponId_userId' }
    ]
  },
  {
    collection: 'orders',
    indexes: [
      { key: { orderNumber: 1 }, unique: true, name: 'uniq_orderNumber' },
      // Chỉ áp dụng unique khi payosOrderCode là số; tránh lỗi E11000 dup key { payosOrderCode: null } cho đơn Polar/Dodo/Coupon
      {
        key: { payosOrderCode: 1 },
        unique: true,
        partialFilterExpression: { payosOrderCode: { $type: 'number' } },
        name: 'uniq_payosOrderCode'
      },
      { key: { userId: 1, createdAt: -1 }, name: 'idx_order_userId_createdAt' }
    ]
  },
  {
    collection: 'ai_usage',
    indexes: [
      { key: { userId: 1, dateKey: 1 }, unique: true, name: 'uniq_ai_usage_user_date' },
      { key: { expiresAt: 1 }, expireAfterSeconds: 0, name: 'ttl_ai_usage_expiresAt' }
    ]
  }
]

export const CREATE_DB_INDEXES = async () => {
  const db = GET_DB()

  for (const { collection, indexes } of INDEX_DEFINITIONS) {
    try {
      if (collection === 'orders') {
        const existing = await db.collection(collection).indexes().catch(() => [])
        const oldPayosIdx = existing.find((idx) => idx.name === 'uniq_payosOrderCode' && !idx.partialFilterExpression)
        if (oldPayosIdx) {
          await db.collection(collection).dropIndex('uniq_payosOrderCode')
          logger.info('[DB Indexes] Dropped legacy sparse uniq_payosOrderCode index before recreating partial index')
        }
      }
      const created = await db.collection(collection).createIndexes(indexes)
      logger.info(`[DB Indexes] ${collection}: ${created.numIndexesAfter ?? 'ok'} indexes ensured`)
    } catch (error) {
      // Không chặn startup: index chỉ là tối ưu / ràng buộc, lỗi thường do dữ liệu cũ vi phạm unique
      logger.error(`[DB Indexes] FAILED on ${collection}:`, error?.message || error)
    }
  }
}
