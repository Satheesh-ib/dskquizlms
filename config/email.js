'use strict';
const nodemailer = require('nodemailer');
require('dotenv').config();

// ── Transporter ──────────────────────────────────────────────────────────────
// In STUB mode (no SMTP configured) all emails are logged to console.
// Set SMTP_HOST in .env to enable real delivery.

const isStub = !process.env.SMTP_HOST;

let transporter;

if (isStub) {
  // Stub: log emails to console — safe for development without SMTP
  transporter = {
    sendMail: async (options) => {
      console.log('\n[Email STUB] ─────────────────────────────────────');
      console.log('  To:      ', options.to);
      console.log('  Subject: ', options.subject);
      console.log('  Body:    ', (options.text || '').substring(0, 200));
      console.log('────────────────────────────────────────────────────\n');
      return { messageId: `stub-${Date.now()}` };
    }
  };
  console.log('[Email] Running in STUB mode — set SMTP_HOST in .env for real delivery');
} else {
  const smtpPort = parseInt(process.env.SMTP_PORT || '587');
  transporter = nodemailer.createTransport({
    host:             process.env.SMTP_HOST,
    port:             smtpPort,
    secure:           smtpPort === 465,          // true = TLS wrapper (GoDaddy 465)
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
    connectionTimeout : 10000,   // 10 s — GoDaddy can be slow to connect
    greetingTimeout   : 10000,
    socketTimeout     : 15000,
    tls: {
      // GoDaddy uses a valid cert — keep rejection on in production
      rejectUnauthorized: true,
    },
  });

  transporter.verify((err) => {
    if (err) console.error('[Email] SMTP verify failed:', err.message);
    else     console.log('[Email] SMTP transporter ready (' + process.env.SMTP_USER + ')');
  });
}

// ── Send helper ───────────────────────────────────────────────────────────────
const PLATFORM_NAME = process.env.SMTP_FROM_NAME || process.env.PLATFORM_NAME || 'DSK Sustainability Tech';
const PLATFORM_FROM = process.env.SMTP_FROM      || 'alerts@dsksustainabilitytech.com';

async function sendMail({ to, subject, html, text, from }) {
  try {
    const info = await transporter.sendMail({
      from:    from || `"${PLATFORM_NAME}" <${PLATFORM_FROM}>`,
      to, subject, html, text,
    });
    return { success: true, messageId: info.messageId };
  } catch (err) {
    console.error('[Email] Send failed to', to, '—', err.message);
    return { success: false, error: err.message };
  }
}

// ── Email template builders ───────────────────────────────────────────────────
const templates = {

  quizInvite: ({ candidateName, quizTitle, inviteLink, deadline }) => ({
    subject: `You have been invited to take: ${quizTitle}`,
    html: `
      <h2>Hello ${candidateName},</h2>
      <p>You have been invited to complete an assessment as part of your job application.</p>
      <h3>${quizTitle}</h3>
      <p><strong>Deadline:</strong> ${new Date(deadline).toLocaleString()}</p>
      <p>
        <a href="${inviteLink}" style="background:#1F3864;color:#fff;padding:12px 24px;border-radius:6px;text-decoration:none;display:inline-block;">
          Start Assessment
        </a>
      </p>
      <p style="color:#888;font-size:12px;">This link is unique to you. Do not share it.</p>
    `,
    text: `Hello ${candidateName},\n\nYou are invited to take: ${quizTitle}\nDeadline: ${deadline}\n\nStart here: ${inviteLink}\n\nDo not share this link.`
  }),

  applicationReceived: ({ candidateName, jobTitle, employerName }) => ({
    subject: `Application received — ${jobTitle} at ${employerName}`,
    html: `<h2>Hi ${candidateName},</h2><p>Your application for <strong>${jobTitle}</strong> at <strong>${employerName}</strong> has been received. We'll keep you updated on your progress.</p>`,
    text: `Hi ${candidateName},\n\nYour application for ${jobTitle} at ${employerName} has been received.\n\nWe'll keep you updated.`
  }),

  stageUpdate: ({ candidateName, jobTitle, stageName, message }) => ({
    subject: `Application update — ${jobTitle}`,
    html: `<h2>Hi ${candidateName},</h2><p>Your application for <strong>${jobTitle}</strong> has moved to: <strong>${stageName}</strong>.</p>${message ? `<p>${message}</p>` : ''}`,
    text: `Hi ${candidateName},\n\nYour application for ${jobTitle} has moved to stage: ${stageName}.\n${message || ''}`
  }),

  offerReceived: ({ candidateName, jobTitle, employerName, offerLink, expiresAt }) => ({
    subject: `Offer received — ${jobTitle} at ${employerName}`,
    html: `<h2>Congratulations ${candidateName}!</h2><p>You have received an offer for <strong>${jobTitle}</strong> at <strong>${employerName}</strong>.</p><p><strong>Offer expires:</strong> ${new Date(expiresAt).toLocaleDateString()}</p><p><a href="${offerLink}" style="background:#1F3864;color:#fff;padding:12px 24px;border-radius:6px;text-decoration:none;">View Offer</a></p>`,
    text: `Congratulations ${candidateName}!\n\nYou have an offer for ${jobTitle} at ${employerName}.\nView it here: ${offerLink}\nExpires: ${expiresAt}`
  }),

  interviewScheduled: ({ candidateName, jobTitle, interviewDate, interviewMode, meetLink }) => ({
    subject: `Interview scheduled — ${jobTitle}`,
    html: `<h2>Hi ${candidateName},</h2><p>Your interview for <strong>${jobTitle}</strong> has been scheduled.</p><p><strong>Date/Time:</strong> ${new Date(interviewDate).toLocaleString()}</p><p><strong>Mode:</strong> ${interviewMode}</p>${meetLink ? `<p><a href="${meetLink}">Join Meeting</a></p>` : ''}`,
    text: `Hi ${candidateName},\n\nInterview scheduled for ${jobTitle}.\nDate: ${interviewDate}\nMode: ${interviewMode}\n${meetLink ? 'Join: ' + meetLink : ''}`
  }),

  employerVerified: ({ adminName, companyName }) => ({
    subject: `Your employer account has been verified — ${companyName}`,
    html: `<h2>Hi ${adminName},</h2><p>Your employer account for <strong>${companyName}</strong> has been verified. You can now post jobs and access all recruiter features.</p>`,
    text: `Hi ${adminName},\n\nYour employer account for ${companyName} has been verified. You can now post jobs.`
  }),

  employerRejected: ({ adminName, companyName, reason }) => ({
    subject: `Verification rejected — ${companyName}`,
    html: `<h2>Hi ${adminName},</h2><p>Unfortunately, the verification for <strong>${companyName}</strong> has been rejected.</p><p><strong>Reason:</strong> ${reason}</p><p>Please review the feedback, update your documents, and re-submit for verification. If you have questions, contact our support team.</p>`,
    text: `Hi ${adminName},\n\nVerification for ${companyName} has been rejected.\n\nReason: ${reason}\n\nPlease update your documents and re-apply.`
  }),

  emailVerification: ({ name, verifyLink }) => ({
    subject: `Verify your email address — ${PLATFORM_NAME}`,
    html: `
      <div style="font-family:sans-serif;max-width:520px;margin:0 auto">
        <div style="background:#1F3864;padding:20px 28px;border-radius:10px 10px 0 0">
          <h1 style="color:#fff;margin:0;font-size:20px">${PLATFORM_NAME}</h1>
        </div>
        <div style="border:1px solid #e5e7eb;border-top:none;border-radius:0 0 10px 10px;padding:28px">
          <h2 style="color:#1a56db;margin-top:0">Verify your email address</h2>
          <p>Hi <strong>${name}</strong>,</p>
          <p>Thanks for signing up! Click the button below to confirm your email address. This link expires in <strong>24 hours</strong>.</p>
          <p style="margin:28px 0">
            <a href="${verifyLink}"
               style="background:#1a56db;color:#fff;padding:13px 28px;border-radius:8px;text-decoration:none;font-weight:700;display:inline-block;font-size:15px">
              Verify Email Address
            </a>
          </p>
          <p style="color:#888;font-size:13px">Or copy this link into your browser:<br/>
            <a href="${verifyLink}" style="color:#1a56db;word-break:break-all">${verifyLink}</a>
          </p>
          <p style="color:#aaa;font-size:12px;margin-top:24px">If you didn't create an account, you can safely ignore this email.</p>
          <hr style="border:none;border-top:1px solid #e5e7eb;margin:20px 0">
          <p style="color:#aaa;font-size:11px;margin:0">This email was sent by ${PLATFORM_NAME} · ${PLATFORM_FROM}</p>
        </div>
      </div>`,
    text: `Hi ${name},\n\nVerify your email by visiting:\n${verifyLink}\n\nThis link expires in 24 hours.\n\nIf you didn't sign up, ignore this email.\n\n— ${PLATFORM_NAME}`,
  }),

  jobInvitation: ({ candidateName, jobTitle, companyName, jobLink }) => ({
    subject: `You're invited to apply — ${jobTitle} at ${companyName}`,
    html: `<h2>Hi ${candidateName},</h2><p><strong>${companyName}</strong> has personally invited you to apply for the role of <strong>${jobTitle}</strong>.</p><p>This is a great opportunity — click below to view the job and apply.</p><p><a href="${jobLink}" style="background:#1F3864;color:#fff;padding:12px 24px;border-radius:6px;text-decoration:none;display:inline-block;">View &amp; Apply</a></p><p style="color:#888;font-size:12px;">You received this because an employer found your profile and reached out directly.</p>`,
    text: `Hi ${candidateName},\n\n${companyName} has invited you to apply for: ${jobTitle}.\n\nView & Apply here: ${jobLink}\n\nYou received this because an employer found your profile.`
  }),

  passwordReset: ({ name, resetLink }) => ({
    subject: `Reset your ${PLATFORM_NAME} password`,
    html: `
      <div style="font-family:sans-serif;max-width:520px;margin:0 auto">
        <div style="background:#1F3864;padding:20px 28px;border-radius:10px 10px 0 0">
          <h1 style="color:#fff;margin:0;font-size:20px">${PLATFORM_NAME}</h1>
        </div>
        <div style="border:1px solid #e5e7eb;border-top:none;border-radius:0 0 10px 10px;padding:28px">
          <h2 style="color:#1a56db;margin-top:0">Password Reset Request</h2>
          <p>Hi <strong>${name}</strong>,</p>
          <p>We received a request to reset your password. Click the button below to choose a new one. This link expires in <strong>1 hour</strong>.</p>
          <p style="margin:28px 0">
            <a href="${resetLink}"
               style="background:#1a56db;color:#fff;padding:13px 28px;border-radius:8px;text-decoration:none;font-weight:700;display:inline-block;font-size:15px">
              Reset Password
            </a>
          </p>
          <p style="color:#888;font-size:13px">Or copy this link into your browser:<br/>
            <a href="${resetLink}" style="color:#1a56db;word-break:break-all">${resetLink}</a>
          </p>
          <p style="color:#aaa;font-size:12px;margin-top:24px">If you didn't request a password reset, you can safely ignore this email. Your password will not change.</p>
          <hr style="border:none;border-top:1px solid #e5e7eb;margin:20px 0">
          <p style="color:#aaa;font-size:11px;margin:0">This email was sent by ${PLATFORM_NAME} · ${PLATFORM_FROM}</p>
        </div>
      </div>`,
    text: `Hi ${name},\n\nReset your ${PLATFORM_NAME} password here (expires in 1 hour):\n${resetLink}\n\nIf you didn't request this, ignore this email.\n\n— ${PLATFORM_NAME}`,
  }),

  interviewReminder: ({ candidateName, jobTitle, interviewDate, interviewMode, meetLink }) => ({
    subject: `Reminder: Your interview tomorrow — ${jobTitle}`,
    html: `
      <div style="font-family:sans-serif;max-width:520px;margin:0 auto">
        <h2 style="color:#1a56db">Interview Reminder 📅</h2>
        <p>Hi <strong>${candidateName}</strong>,</p>
        <p>This is a reminder that your <strong>${(interviewMode||'VIDEO').toLowerCase()}</strong> interview
           for <strong>${jobTitle}</strong> is scheduled for:</p>
        <p style="font-size:18px;font-weight:700;color:#1F3864;margin:20px 0">
          ${new Date(interviewDate).toLocaleString('en-GB', { weekday:'long', day:'numeric', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit' })}
        </p>
        ${meetLink ? `<p style="margin:24px 0"><a href="${meetLink}" style="background:#1a56db;color:#fff;padding:13px 28px;border-radius:8px;text-decoration:none;font-weight:700;display:inline-block">Join Meeting</a></p>` : ''}
        <p style="color:#888;font-size:13px">Please be on time and prepared. Best of luck!</p>
      </div>`,
    text: `Hi ${candidateName},\n\nReminder: ${(interviewMode||'VIDEO').toLowerCase()} interview for ${jobTitle}\nDate: ${interviewDate}${meetLink ? '\nJoin: ' + meetLink : ''}\n\nGood luck!`,
  }),

  offerExpiryReminder: ({ candidateName, jobTitle, expiresAt, offerLink }) => ({
    subject: `Offer expiring tomorrow — ${jobTitle}`,
    html: `
      <div style="font-family:sans-serif;max-width:520px;margin:0 auto">
        <h2 style="color:#d97706">⚠️ Offer Expiring Soon</h2>
        <p>Hi <strong>${candidateName}</strong>,</p>
        <p>Your offer for <strong>${jobTitle}</strong> is expiring <strong>tomorrow
           (${new Date(expiresAt).toLocaleDateString('en-GB', { day:'numeric', month:'long', year:'numeric' })})</strong>.</p>
        <p>Please log in to accept or decline before the deadline to avoid losing this opportunity.</p>
        <p style="margin:24px 0"><a href="${offerLink}" style="background:#1F3864;color:#fff;padding:13px 28px;border-radius:8px;text-decoration:none;font-weight:700;display:inline-block">View &amp; Respond to Offer</a></p>
        <p style="color:#aaa;font-size:12px">If you have already responded, please disregard this reminder.</p>
      </div>`,
    text: `Hi ${candidateName},\n\nYour offer for ${jobTitle} expires tomorrow (${expiresAt}).\n\nView & respond: ${offerLink}`,
  }),

  forgotUsername: ({ name, email, username, portalName }) => ({
    subject: `Your ${portalName} login details`,
    html: `
      <div style="font-family:sans-serif;max-width:520px;margin:0 auto">
        <h2 style="color:#1a56db">Account Login Details</h2>
        <p>Hi <strong>${name}</strong>,</p>
        <p>Here are the login details associated with this email address on <strong>${portalName}</strong>:</p>
        <table style="border-collapse:collapse;width:100%;margin:20px 0">
          <tr><td style="padding:10px;background:#f3f4f6;font-weight:600;width:40%">Email / Login</td>
              <td style="padding:10px;background:#f9fafb">${email}</td></tr>
          ${username && username !== email ? `<tr><td style="padding:10px;background:#f3f4f6;font-weight:600">Username</td>
              <td style="padding:10px;background:#f9fafb">${username}</td></tr>` : ''}
          <tr><td style="padding:10px;background:#f3f4f6;font-weight:600">Account type</td>
              <td style="padding:10px;background:#f9fafb">${portalName}</td></tr>
        </table>
        <p style="color:#aaa;font-size:12px;margin-top:24px">If you didn't request this, someone may have entered your email by mistake. You can safely ignore this email.</p>
      </div>`,
    text: `Hi ${name},\n\nYour login email for ${portalName} is: ${email}${username && username !== email ? '\nUsername: ' + username : ''}\n\nIf you didn't request this, ignore this email.`,
  }),

};

module.exports = { sendMail, templates };
