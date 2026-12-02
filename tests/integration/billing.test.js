/**
 * Integration test: Billing, Time-bound Coupons, Multi-currency Checkout (VND / USD) & Pro Gating
 * Chạy: npm run build && npm run test:e2e
 */
const { test, describe, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { hasDbConfig, startServer, stopServer, api, signToken, pickBoardAndOutsider, getDb, NM } = require('./helpers.js')

let ctx = null
let adminToken = null
let clientToken = null
let createdCouponIds = []
let createdOrderIds = []
let createdUserId = null

const d = hasDbConfig ? describe : describe.skip
d('Billing, Coupons & Pro Feature Gating', () => {
  before(async () => {
    await startServer()
    ctx = await pickBoardAndOutsider()
    if (!ctx) throw new Error('No suitable users found in DB for testing')

    const { db, client } = await getDb()
    const { ObjectId } = require(NM + 'mongodb')
    // Tạo user test riêng (client) để tránh làm bẩn dữ liệu subscription của user thật
    const now = Date.now()
    const inserted = await db.collection('users').insertOne({
      email: `billing-test-${now}@example.com`,
      password: 'hashed-test-password',
      username: `billingtest${now}`,
      displayName: 'Billing Tester',
      role: 'client',
      isActive: true,
      createdAt: now,
      updatedAt: null,
      _destroy: false
    })
    createdUserId = inserted.insertedId

    // Nâng tạm owner thành admin hoặc dùng user role=admin (nếu owner chưa admin thì set tạm rồi restore, hoặc tìm admin)
    await db.collection('users').updateOne(
      { _id: new ObjectId(ctx.owner._id) },
      { $set: { role: 'admin' } }
    )
    await client.close()

    adminToken = signToken({ _id: ctx.owner._id.toString(), email: ctx.owner.email }, 'ACCESS_TOKEN_SECRET_SIGNATURE')
    clientToken = signToken({ _id: createdUserId.toString(), email: `billing-test-${now}@example.com` }, 'ACCESS_TOKEN_SECRET_SIGNATURE')
  })

  after(async () => {
    const { db, client } = await getDb()
    const { ObjectId } = require(NM + 'mongodb')
    if (ctx?.owner?._id && ctx.owner.role !== 'admin') {
      await db.collection('users').updateOne(
        { _id: new ObjectId(ctx.owner._id) },
        { $set: { role: ctx.owner.role || 'client' } }
      )
    }
    if (createdCouponIds.length > 0) {
      const objIds = createdCouponIds.map(id => new ObjectId(id))
      await db.collection('coupons').deleteMany({ _id: { $in: objIds } })
      await db.collection('coupon_redemptions').deleteMany({ couponId: { $in: objIds } })
    }
    if (createdOrderIds.length > 0) {
      await db.collection('orders').deleteMany({ _id: { $in: createdOrderIds.map(id => new ObjectId(id)) } })
    }
    if (createdUserId) {
      await db.collection('subscriptions').deleteMany({ userId: new ObjectId(createdUserId) })
      await db.collection('ai_usage').deleteMany({ userId: new ObjectId(createdUserId) })
      await db.collection('users').deleteMany({ _id: new ObjectId(createdUserId) })
    }
    await client.close()
    stopServer()
    if (ctx?.cleanup) await ctx.cleanup()
  })

  test('GET /v1/billing/plans công khai trả về các gói cước', async () => {
    const res = await api('GET', '/billing/plans', {})
    assert.equal(res.status, 200)
    assert.ok(Array.isArray(res.data.plans))
    assert.ok(res.data.plans.some(p => p.id === 'pro_yearly' && p.prices.VND === 699000 && p.prices.USD === 35.99))
  })

  test('client thường gọi /v1/billing/admin/coupons -> 403', async () => {
    const res = await api('GET', '/billing/admin/coupons', {}, clientToken)
    assert.equal(res.status, 403)
  })

  test('client Free gọi /v1/boards/ai-generate -> 403 PRO_REQUIRED', async () => {
    const res = await api('POST', '/boards/ai-generate', { prompt: 'Tạo bảng học tập' }, clientToken)
    assert.equal(res.status, 403)
    assert.equal(res.data.code, 'PRO_REQUIRED')
  })

  test('admin tạo coupon theo thời điểm, user kiểm tra giảm giá, checkout USD demo và nâng cấp Pro thành công', async () => {
    const now = Date.now()
    const code = `TESTPRO${now}`
    const createCouponRes = await api('POST', '/billing/admin/coupons', {
      code,
      name: 'E2E Campaign',
      discountType: 'percentage',
      discountValue: 50,
      currency: 'ALL',
      validFrom: now - 60000,
      validUntil: now + 3600000,
      usageLimit: 5,
      perUserLimit: 1,
      isActive: true
    }, adminToken)

    assert.equal(createCouponRes.status, 201)
    createdCouponIds.push(createCouponRes.data._id)

    // 1. Validate coupon cho gói Pro Năm bằng USD ($35.99 -> giảm 50% còn $17.99 hoặc $18)
    const valRes = await api('POST', '/billing/coupons/validate', {
      code,
      plan: 'pro_yearly',
      currency: 'USD'
    }, clientToken)
    assert.equal(valRes.status, 200)
    assert.equal(valRes.data.valid, true)
    assert.equal(valRes.data.originalPrice, 35.99)
    assert.equal(valRes.data.finalPrice, 17.99)

    // 2. Tạo đơn checkout quốc tế ('intl' -> Demo fallback trên dev nếu chưa cấu hình Polar/Dodo)
    const checkoutRes = await api('POST', '/billing/checkout', {
      plan: 'pro_yearly',
      currency: 'USD',
      provider: 'intl',
      couponCode: code
    }, clientToken)
    assert.equal(checkoutRes.status, 201)
    const orderId = checkoutRes.data.order._id
    createdOrderIds.push(orderId)

    // 3. Xác nhận thanh toán demo -> kích hoạt Pro & tăng lượt dùng coupon
    const confirmRes = await api('POST', `/billing/orders/${orderId}/demo-confirm`, { action: 'complete' }, clientToken)
    assert.equal(confirmRes.status, 200)
    assert.equal(confirmRes.data.order.status, 'completed')

    // 4. Kiểm tra /v1/billing/me -> user đã là Pro
    const meRes = await api('GET', '/billing/me', {}, clientToken)
    assert.equal(meRes.status, 200)
    assert.equal(meRes.data.subscription.isPro, true)
    assert.equal(meRes.data.subscription.plan, 'pro_yearly')

    // 5. Dùng lại cùng coupon -> bị từ chối vì perUserLimit = 1
    const reuseRes = await api('POST', '/billing/coupons/validate', {
      code,
      plan: 'pro_monthly',
      currency: 'VND'
    }, clientToken)
    assert.equal(reuseRes.status, 400)
    assert.equal(reuseRes.data.code, 'COUPON_USER_LIMIT_REACHED')

    // 6. Webhook provider lạ -> 404; webhook thật khi chưa cấu hình -> 503
    const unknownHook = await api('POST', '/billing/webhooks/unknown-gateway', { test: true })
    assert.equal(unknownHook.status, 404)
  })
})
