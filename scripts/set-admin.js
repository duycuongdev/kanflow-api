/**
 * Tiện ích nâng quyền tài khoản thành Admin (dùng để cấp quyền quản trị tạo mã giảm giá).
 * Chạy: node scripts/set-admin.js email@domain.com
 */
const path = require('node:path')
const NM = path.join(__dirname, '..', 'node_modules') + path.sep
require(NM + 'dotenv').config({ path: path.join(__dirname, '..', '.env') })
const { MongoClient } = require(NM + 'mongodb')

const run = async () => {
  const email = process.argv[2]
  if (!email) {
    process.stderr.write('Usage: node scripts/set-admin.js <email>\n')
    process.exit(1)
  }

  const client = new MongoClient(process.env.MONGODB_URI)
  await client.connect()
  try {
    const db = client.db(process.env.DATABASE_NAME)
    const result = await db.collection('users').findOneAndUpdate(
      { email: String(email).trim() },
      { $set: { role: 'admin', updatedAt: Date.now() } },
      { returnDocument: 'after' }
    )
    if (!result) {
      process.stderr.write(`User not found with email: ${email}\n`)
      process.exit(1)
    }
    process.stdout.write(`Promoted ${result.email} (${result._id}) to admin.\n`)
  } finally {
    await client.close()
  }
}

run().catch((err) => {
  process.stderr.write(`${err.message}\n`)
  process.exit(1)
})
