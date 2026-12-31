export const buildVerificationEmailHtml = ({ recipientName, email, verificationLink }) => `
  <!DOCTYPE html>
  <html>
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Verify your email address</title>
  </head>
  <body style="margin: 0; padding: 0; background-color: #f4f5f7; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; -webkit-font-smoothing: antialiased; color: #172b4d;">
    <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color: #f4f5f7; padding: 40px 15px;">
      <tr>
        <td align="center">
          <table width="100%" max-width="560" border="0" cellspacing="0" cellpadding="0" style="max-width: 560px; background-color: #ffffff; border-radius: 8px; box-shadow: 0 4px 16px rgba(9, 30, 66, 0.08); overflow: hidden; border: 1px solid #ebecf0;">
            <tr>
              <td align="center" style="background: linear-gradient(135deg, #0052cc 0%, #0c66e4 100%); padding: 32px 20px;">
                <table border="0" cellspacing="0" cellpadding="0">
                  <tr>
                    <td align="center">
                      <div style="display: inline-block; background-color: rgba(255, 255, 255, 0.2); padding: 8px 16px; border-radius: 6px;">
                        <span style="font-size: 24px; font-weight: 800; color: #ffffff; letter-spacing: -0.5px;">Trello</span>
                      </div>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding: 36px 32px 24px 32px;">
                <h2 style="margin: 0 0 16px 0; font-size: 22px; font-weight: 700; color: #172b4d;">
                  Verify your email address 🎉
                </h2>
                <p style="margin: 0 0 16px 0; font-size: 15px; line-height: 1.6; color: #42526e;">
                  Hi <strong>${recipientName}</strong>,
                </p>
                <p style="margin: 0 0 24px 0; font-size: 15px; line-height: 1.6; color: #42526e;">
                  Thank you for signing up for Trello! To finish setting up your account and get started with your boards, please verify that <strong>${email}</strong> belongs to you.
                </p>
                <table border="0" cellspacing="0" cellpadding="0" style="margin: 28px 0 10px 0;">
                  <tr>
                    <td align="center" style="border-radius: 6px;" bgcolor="#0052cc">
                      <a href="${verificationLink}" target="_self" style="font-size: 15px; font-family: inherit; color: #ffffff; text-decoration: none; border-radius: 6px; padding: 14px 32px; display: inline-block; font-weight: 600; letter-spacing: 0.2px;">
                        Verify Email Address
                      </a>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding: 0 32px;">
                <div style="border-top: 1px solid #ebecf0;"></div>
              </td>
            </tr>
            <tr>
              <td align="center" style="padding: 24px 32px; background-color: #fafbfc;">
                <p style="margin: 0 0 6px 0; font-size: 12px; color: #8993a4;">
                  This message was sent from Trello Workspace.
                </p>
                <p style="margin: 0; font-size: 12px; color: #8993a4;">
                  © ${new Date().getFullYear()} Trello. All rights reserved.
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
  </html>
`

export const buildResetPasswordEmailHtml = ({ recipientName, email, resetLink }) => `
  <!DOCTYPE html>
  <html>
  <head><meta charset="utf-8"><title>Reset your password</title></head>
  <body style="margin: 0; padding: 0; background-color: #f4f5f7; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; color: #172b4d;">
    <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color: #f4f5f7; padding: 40px 15px;">
      <tr><td align="center">
        <table width="100%" max-width="560" border="0" cellspacing="0" cellpadding="0" style="max-width: 560px; background-color: #ffffff; border-radius: 8px; overflow: hidden; border: 1px solid #ebecf0;">
          <tr>
            <td align="center" style="background: linear-gradient(135deg, #0052cc 0%, #0c66e4 100%); padding: 32px 20px;">
              <span style="font-size: 24px; font-weight: 800; color: #ffffff; letter-spacing: -0.5px;">Trello</span>
            </td>
          </tr>
          <tr>
            <td style="padding: 36px 32px 24px 32px;">
              <h2 style="margin: 0 0 16px 0; font-size: 22px; font-weight: 700;">Reset your password 🔑</h2>
              <p style="margin: 0 0 16px 0; font-size: 15px; line-height: 1.6; color: #42526e;">
                Hi <strong>${recipientName}</strong>,
              </p>
              <p style="margin: 0 0 24px 0; font-size: 15px; line-height: 1.6; color: #42526e;">
                We received a request to reset the password for your account (<strong>${email}</strong>).
                Click the button below to choose a new password. This link is valid for <strong>15 minutes</strong>.
              </p>
              <table border="0" cellspacing="0" cellpadding="0" style="margin: 28px 0 10px 0;">
                <tr>
                  <td align="center" style="border-radius: 6px;" bgcolor="#0052cc">
                    <a href="${resetLink}" target="_self" style="font-size: 15px; color: #ffffff; text-decoration: none; border-radius: 6px; padding: 14px 32px; display: inline-block; font-weight: 600;">
                      Reset Password
                    </a>
                  </td>
                </tr>
              </table>
              <p style="margin: 16px 0 0 0; font-size: 13px; color: #8993a4;">
                If you did not request a password reset, you can safely ignore this email — your password will not change.
              </p>
            </td>
          </tr>
          <tr>
            <td align="center" style="padding: 24px 32px; background-color: #fafbfc;">
              <p style="margin: 0; font-size: 12px; color: #8993a4;">
                © ${new Date().getFullYear()} Trello. All rights reserved.
              </p>
            </td>
          </tr>
        </table>
      </td></tr>
    </table>
  </body>
  </html>
`
