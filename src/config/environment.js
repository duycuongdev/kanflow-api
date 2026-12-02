import 'dotenv/config'

export const env = {
  MONGODB_URI: process.env.MONGODB_URI,
  DATABASE_NAME: process.env.DATABASE_NAME,

  APP_HOST: process.env.APP_HOST,
  LOCAL_DEV_APP_PORT: process.env.LOCAL_DEV_APP_PORT,
  LOCAL_DEV_APP_HOST: process.env.LOCAL_DEV_APP_HOST,

  BUILD_MODE: process.env.BUILD_MODE,

  AUTHOR: process.env.AUTHOR,

  WEBSITE_DOMAIN_DEVELOPMENT: process.env.WEBSITE_DOMAIN_DEVELOPMENT,
  WEBSITE_DOMAIN_PRODUCTION: process.env.WEBSITE_DOMAIN_PRODUCTION,

  BREVO_API_KEY: process.env.BREVO_API_KEY,
  ADMIN_EMAIL_ADDRESS: process.env.ADMIN_EMAIL_ADDRESS,
  ADMIN_EMAIL_NAME: process.env.ADMIN_EMAIL_NAME,
  // 'mock' = không gửi email thật (dùng cho CI/tests)
  EMAIL_MODE: process.env.EMAIL_MODE,

  ACCESS_TOKEN_SECRET_SIGNATURE: process.env.ACCESS_TOKEN_SECRET_SIGNATURE,
  ACCESS_TOKEN_LIFE: process.env.ACCESS_TOKEN_LIFE,
  REFRESH_TOKEN_SECRET_SIGNATURE: process.env.REFRESH_TOKEN_SECRET_SIGNATURE,
  REFRESH_TOKEN_LIFE: process.env.REFRESH_TOKEN_LIFE,

  CLOUDINARY_CLOUD_NAME: process.env.CLOUDINARY_CLOUD_NAME,
  CLOUDINARY_API_KEY: process.env.CLOUDINARY_API_KEY,
  CLOUDINARY_API_SECRET: process.env.CLOUDINARY_API_SECRET,

  GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
  GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,

  GEMINI_API_KEY: process.env.GEMINI_API_KEY,

  // Danh sách email admin (phân tách bởi dấu phẩy) bên cạnh user.role === 'admin'
  ADMIN_EMAILS: process.env.ADMIN_EMAILS,

  // Cổng thanh toán Việt Nam (PayOS / VietQR - không cần Casso)
  PAYOS_CLIENT_ID: process.env.PAYOS_CLIENT_ID,
  PAYOS_API_KEY: process.env.PAYOS_API_KEY,
  PAYOS_CHECKSUM_KEY: process.env.PAYOS_CHECKSUM_KEY,

  // Cổng thanh toán Quốc tế MoR (Polar.sh hoặc Dodo Payments - đều hỗ trợ người bán tại Việt Nam)
  INTL_PAYMENT_PROVIDER: process.env.INTL_PAYMENT_PROVIDER, // 'polar' | 'dodo'

  POLAR_ACCESS_TOKEN: process.env.POLAR_ACCESS_TOKEN,
  POLAR_WEBHOOK_SECRET: process.env.POLAR_WEBHOOK_SECRET,
  POLAR_SANDBOX: process.env.POLAR_SANDBOX,
  POLAR_PRODUCT_PRO_MONTHLY: process.env.POLAR_PRODUCT_PRO_MONTHLY,
  POLAR_PRODUCT_PRO_YEARLY: process.env.POLAR_PRODUCT_PRO_YEARLY,
  POLAR_PRODUCT_PRO_LIFETIME: process.env.POLAR_PRODUCT_PRO_LIFETIME,

  DODO_PAYMENTS_API_KEY: process.env.DODO_PAYMENTS_API_KEY,
  DODO_PAYMENTS_WEBHOOK_KEY: process.env.DODO_PAYMENTS_WEBHOOK_KEY,
  DODO_ENV: process.env.DODO_ENV, // 'test' | 'live'
  DODO_PRODUCT_PRO_MONTHLY: process.env.DODO_PRODUCT_PRO_MONTHLY,
  DODO_PRODUCT_PRO_YEARLY: process.env.DODO_PRODUCT_PRO_YEARLY,
  DODO_PRODUCT_PRO_LIFETIME: process.env.DODO_PRODUCT_PRO_LIFETIME,

  // Cho phép luồng thanh toán giả lập khi test cục bộ ('true' | 'false')
  PAYMENT_DEMO_MODE: process.env.PAYMENT_DEMO_MODE
}
