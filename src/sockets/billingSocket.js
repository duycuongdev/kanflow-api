/**
 * Socket thông báo thay đổi trạng thái gói cước Pro tới tất cả tab / thiết bị đang đăng nhập của User
 * (tận dụng phòng cá nhân room = userId đã join sẵn qua inviteUserToBoardSocket).
 */

let ioInstance = null

export const setBillingSocketServerInstance = (io) => {
  ioInstance = io
}

export const emitSubscriptionUpdatedToUser = (userId, payload) => {
  if (!ioInstance || !userId) return
  ioInstance.to(userId.toString()).emit('BE_SUBSCRIPTION_UPDATED', payload)
}
