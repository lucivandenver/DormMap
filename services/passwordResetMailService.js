import nodemailer from 'nodemailer';

const defaultSender = 'bplobongabongmunicipality@gmail.com';
const composer = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'windows' });

function configuredSmtp() {
  const host = process.env.EMAIL_HOST?.trim();
  const gmail = !host || host.toLowerCase() === 'smtp.gmail.com';
  const user = ((gmail && process.env.GMAIL_USER) || process.env.EMAIL_USER)?.trim();
  const password = ((gmail && process.env.GMAIL_PASS) || process.env.EMAIL_PASS)?.trim();
  if (!user || !password) return null;

  const port = Number(process.env.EMAIL_PORT || 587);
  const transport = nodemailer.createTransport({
    ...(host ? { host, port, secure: process.env.EMAIL_SECURE === 'true' || port === 465 } : { service: 'gmail' }),
    auth: { user, pass: gmail ? password.replace(/\s+/g, '') : password },
    connectionTimeout: 5000,
    greetingTimeout: 4000,
    socketTimeout: 8000
  });
  const from = process.env.EMAIL_FROM?.trim() || { name: 'DormMap | BPLO Bongabong', address: user };
  return message => transport.sendMail({ ...message, from });
}

export function passwordResetDelivery() {
  const senderAddress = process.env.GMAIL_OAUTH_SENDER?.trim() || defaultSender;
  const clientId = process.env.GMAIL_OAUTH_CLIENT_ID?.trim();
  const clientSecret = process.env.GMAIL_OAUTH_CLIENT_SECRET?.trim();
  const refreshToken = process.env.GMAIL_OAUTH_REFRESH_TOKEN?.trim();
  if (!clientId || !clientSecret || !refreshToken) return configuredSmtp();

  return async ({ to, subject, text, html }) => {
    const signal = AbortSignal.timeout(12000);
    const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
        grant_type: 'refresh_token'
      }),
      signal
    });
    if (!tokenResponse.ok) {
      const { error } = await tokenResponse.json().catch(() => ({}));
      const code = ['invalid_grant', 'invalid_client', 'unauthorized_client'].includes(error)
        ? `GMAIL_OAUTH_${error.toUpperCase()}` : `GMAIL_OAUTH_HTTP_${tokenResponse.status}`;
      throw Object.assign(new Error('Gmail OAuth failed.'), { code });
    }
    const { access_token: accessToken } = await tokenResponse.json();
    if (!accessToken) throw Object.assign(new Error('Google did not return an access token.'), { code: 'GMAIL_OAUTH_FAILED' });

    const { message } = await composer.sendMail({
      from: { name: 'DormMap | BPLO Bongabong', address: senderAddress },
      to: { address: to },
      subject, text, html
    });
    const response = await fetch(`https://gmail.googleapis.com/gmail/v1/users/${encodeURIComponent(senderAddress)}/messages/send`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ raw: message.toString('base64url') }),
      signal
    });
    if (!response.ok) throw Object.assign(new Error('Gmail could not send the email.'), { code: `GMAIL_SEND_HTTP_${response.status}` });
  };
}
