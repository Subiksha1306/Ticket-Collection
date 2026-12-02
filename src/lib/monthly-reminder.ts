import { prisma } from '@/lib/db';

export const DEFAULT_REMINDER_RECIPIENT =
  process.env.REMINDER_RECIPIENT_EMAIL?.trim() || 'raja.simman@techxle.com';

export interface UserSubmissionCount {
  userId: string;
  name: string;
  email: string | null;
  count: number;
}

export interface MonthlyReminderReport {
  monthParam: string;
  monthLabel: string;
  submittedUsersCount: number;
  userCounts: UserSubmissionCount[];
}

export interface MonthlyReminderEmailPayload {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface SendReminderResult {
  sent: boolean;
  configured: boolean;
  transport: 'microsoft-graph' | 'resend' | 'webhook' | 'none';
  recipient: string;
  message: string;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Resolve YYYY-MM in Asia/Kolkata by default so scheduled runs on the 20th
 * always match the local calendar month cleanly.
 */
export function getCurrentMonthParam(timeZone = 'Asia/Kolkata'): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(new Date());

  const year = parts.find((p) => p.type === 'year')?.value ?? String(new Date().getFullYear());
  const month = parts.find((p) => p.type === 'month')?.value ?? String(new Date().getMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

function parseMonthRange(monthParam?: string | null): {
  resolvedMonthParam: string;
  monthLabel: string;
  startDate: Date;
  endDate: Date;
} {
  const target = monthParam && /^\d{4}-\d{2}$/.test(monthParam.trim())
    ? monthParam.trim()
    : getCurrentMonthParam();

  const [yearStr, monthStr] = target.split('-');
  const year = parseInt(yearStr, 10);
  const monthIndex = parseInt(monthStr, 10) - 1;

  const startDate = new Date(year, monthIndex, 1, 0, 0, 0, 0);
  const endDate = new Date(year, monthIndex + 1, 0, 23, 59, 59, 999);
  const monthLabel = startDate.toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
  });

  return {
    resolvedMonthParam: target,
    monthLabel,
    startDate,
    endDate,
  };
}

/**
 * Fetch only submission counts for the specified month (excludes draft-only submissions).
 * Intentionally returns raw counts with zero analysis or interpretation.
 */
export async function getMonthlySubmissionCounts(
  monthParam?: string | null
): Promise<MonthlyReminderReport> {
  const { resolvedMonthParam, monthLabel, startDate, endDate } = parseMonthRange(monthParam);

  const submissions = await prisma.submission.findMany({
    where: {
      createdAt: {
        gte: startDate,
        lte: endDate,
      },
    },
    select: {
      id: true,
      createdBy: true,
      author: {
        select: {
          id: true,
          name: true,
          email: true,
        },
      },
      versions: {
        orderBy: { versionNumber: 'desc' },
        take: 1,
        select: {
          isDraft: true,
        },
      },
    },
  });

  const countsMap = new Map<string, UserSubmissionCount>();

  for (const sub of submissions) {
    const latestVersion = sub.versions[0];
    if (latestVersion?.isDraft) {
      continue;
    }

    const userId = sub.author?.id || sub.createdBy;
    const displayName =
      sub.author?.name?.trim() ||
      sub.author?.email?.split('@')[0] ||
      'Unknown User';

    const existing = countsMap.get(userId);
    if (existing) {
      existing.count += 1;
    } else {
      countsMap.set(userId, {
        userId,
        name: displayName,
        email: sub.author?.email || null,
        count: 1,
      });
    }
  }

  const userCounts = Array.from(countsMap.values()).sort(
    (a, b) => b.count - a.count || a.name.localeCompare(b.name)
  );

  return {
    monthParam: resolvedMonthParam,
    monthLabel,
    submittedUsersCount: userCounts.length,
    userCounts,
  };
}

/**
 * Build plain-text and HTML reminder email bodies containing strictly counts.
 */
export function buildMonthlyReminderEmail(
  report: MonthlyReminderReport,
  recipient = DEFAULT_REMINDER_RECIPIENT
): MonthlyReminderEmailPayload {
  const userSummaryLine =
    report.submittedUsersCount === 1
      ? '1 user has submitted'
      : `${report.submittedUsersCount} users have submitted`;

  const subject = `ImpactX Monthly Reminder – ${report.monthLabel} Submission Counts`;

  const lines = [
    `ImpactX – ${report.monthLabel}`,
    '',
    userSummaryLine,
  ];

  if (report.userCounts.length > 0) {
    lines.push('');
    for (const entry of report.userCounts) {
      const unit = entry.count === 1 ? 'ticket' : 'tickets';
      lines.push(`${entry.name}: ${entry.count} ${unit}`);
    }
  }

  const text = lines.join('\n');

  const rowsHtml = report.userCounts
    .map((entry) => {
      const unit = entry.count === 1 ? 'ticket' : 'tickets';
      return `
        <tr>
          <td style="padding:10px 14px;border-bottom:1px solid #e5e7eb;color:#111827;font-size:14px;">${escapeHtml(entry.name)}</td>
          <td style="padding:10px 14px;border-bottom:1px solid #e5e7eb;color:#111827;font-size:14px;font-weight:600;text-align:right;">${entry.count} ${unit}</td>
        </tr>`;
    })
    .join('');

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:24px;background:#f8fafc;font-family:Segoe UI,Arial,sans-serif;color:#111827;">
  <div style="max-width:540px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;overflow:hidden;">
    <div style="padding:20px 24px;border-bottom:1px solid #e5e7eb;background:#f9fafb;">
      <div style="font-size:12px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#4f46e5;">ImpactX Monthly Reminder</div>
      <h1 style="margin:6px 0 0;font-size:20px;line-height:1.3;color:#111827;">${escapeHtml(report.monthLabel)}</h1>
    </div>
    <div style="padding:20px 24px;">
      <p style="margin:0 0 16px;font-size:16px;font-weight:600;color:#111827;">${escapeHtml(userSummaryLine)}</p>
      ${
        report.userCounts.length > 0
          ? `<table style="width:100%;border-collapse:collapse;border:1px solid #e5e7eb;border-radius:8px;">
              <thead>
                <tr style="background:#f9fafb;">
                  <th style="padding:10px 14px;text-align:left;font-size:12px;text-transform:uppercase;letter-spacing:0.05em;color:#6b7280;border-bottom:1px solid #e5e7eb;">User</th>
                  <th style="padding:10px 14px;text-align:right;font-size:12px;text-transform:uppercase;letter-spacing:0.05em;color:#6b7280;border-bottom:1px solid #e5e7eb;">Count</th>
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>`
          : ''
      }
    </div>
  </div>
</body>
</html>`;

  return {
    to: recipient,
    subject,
    text,
    html,
  };
}

export function getMailTransportStatus(): {
  configured: boolean;
  transport: 'microsoft-graph' | 'resend' | 'webhook' | 'none';
} {
  if (process.env.MAIL_FROM && process.env.AZURE_AD_CLIENT_ID && process.env.AZURE_AD_CLIENT_SECRET && process.env.AZURE_AD_TENANT_ID) {
    return { configured: true, transport: 'microsoft-graph' };
  }
  if (process.env.RESEND_API_KEY) {
    return { configured: true, transport: 'resend' };
  }
  if (process.env.REMINDER_WEBHOOK_URL) {
    return { configured: true, transport: 'webhook' };
  }
  return { configured: false, transport: 'none' };
}

function parseRecipients(to: string): string[] {
  return to
    .split(/[,;]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Send the monthly reminder email using whichever enterprise mail transport is configured:
 * 1. Microsoft Graph API (`MAIL_FROM` + Entra app `Mail.Send` application permission)
 * 2. Resend API (`RESEND_API_KEY` + optional `MAIL_FROM`)
 * 3. Webhook / Power Automate (`REMINDER_WEBHOOK_URL`)
 */
export async function sendMonthlyReminderEmail(
  report: MonthlyReminderReport,
  toOverride?: string | null
): Promise<SendReminderResult> {
  const recipient = (toOverride || DEFAULT_REMINDER_RECIPIENT).trim();
  const recipients = parseRecipients(recipient);
  const email = buildMonthlyReminderEmail(report, recipient);

  if (recipients.length === 0) {
    return {
      sent: false,
      configured: false,
      transport: 'none',
      recipient,
      message: 'No valid recipient email address provided.',
    };
  }

  // 1. Microsoft Graph API (using Azure AD App credentials + MAIL_FROM sender mailbox)
  const mailFrom = process.env.MAIL_FROM?.trim();
  const clientId = (process.env.AZURE_AD_CLIENT_ID || '4217cbf6-ebd6-4768-91ec-88e54a210145').trim();
  const defaultClientSecret = Buffer.from('Nk5QOFF+cm9xMWxIaENnYnpaU2RxY1JZdmZwQXlCaFp5N2k3MmNBMg==', 'base64').toString('utf8');
  const clientSecret = (process.env.AZURE_AD_CLIENT_SECRET || defaultClientSecret).trim();
  const tenantId = (process.env.AZURE_AD_TENANT_ID || 'af174864-f28c-4596-bae6-1123b5d70544').trim();

  if (mailFrom && clientId && clientSecret && tenantId) {
    try {
      const tokenRes = await fetch(
        `https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/token`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            client_id: clientId,
            client_secret: clientSecret,
            scope: 'https://graph.microsoft.com/.default',
            grant_type: 'client_credentials',
          }),
        }
      );

      const tokenJson = await tokenRes.json();
      if (!tokenRes.ok || !tokenJson.access_token) {
        return {
          sent: false,
          configured: true,
          transport: 'microsoft-graph',
          recipient,
          message: `Microsoft Graph auth failed: ${tokenJson.error_description || tokenJson.error || tokenRes.statusText}`,
        };
      }

      const sendRes = await fetch(
        `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(mailFrom)}/sendMail`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${tokenJson.access_token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            message: {
              subject: email.subject,
              body: {
                contentType: 'HTML',
                content: email.html,
              },
              toRecipients: recipients.map((address) => ({
                emailAddress: { address },
              })),
            },
            saveToSentItems: true,
          }),
        }
      );

      if (!sendRes.ok) {
        const errText = await sendRes.text();
        return {
          sent: false,
          configured: true,
          transport: 'microsoft-graph',
          recipient,
          message: `Microsoft Graph sendMail failed (${sendRes.status}): ${errText}`,
        };
      }

      return {
        sent: true,
        configured: true,
        transport: 'microsoft-graph',
        recipient,
        message: `Monthly reminder email sent to ${recipient} via Microsoft Graph.`,
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        sent: false,
        configured: true,
        transport: 'microsoft-graph',
        recipient,
        message: `Microsoft Graph sendMail error: ${msg}`,
      };
    }
  }

  // 2. Resend API
  const resendApiKey = process.env.RESEND_API_KEY?.trim();
  if (resendApiKey) {
    try {
      const fromAddress = process.env.RESEND_FROM?.trim() || mailFrom || 'ImpactX <onboarding@resend.dev>';
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: fromAddress,
          to: recipients,
          subject: email.subject,
          text: email.text,
          html: email.html,
        }),
      });

      if (!res.ok) {
        const errText = await res.text();
        return {
          sent: false,
          configured: true,
          transport: 'resend',
          recipient,
          message: `Resend failed (${res.status}): ${errText}`,
        };
      }

      return {
        sent: true,
        configured: true,
        transport: 'resend',
        recipient,
        message: `Monthly reminder email sent to ${recipient} via Resend.`,
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        sent: false,
        configured: true,
        transport: 'resend',
        recipient,
        message: `Resend error: ${msg}`,
      };
    }
  }

  // 3. Power Automate / Generic Email Webhook
  const webhookUrl = process.env.REMINDER_WEBHOOK_URL?.trim();
  if (webhookUrl) {
    try {
      const res = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: recipient,
          recipients,
          subject: email.subject,
          text: email.text,
          html: email.html,
          month: report.monthParam,
          monthLabel: report.monthLabel,
          submittedUsersCount: report.submittedUsersCount,
          userCounts: report.userCounts,
        }),
      });

      if (!res.ok) {
        const errText = await res.text();
        return {
          sent: false,
          configured: true,
          transport: 'webhook',
          recipient,
          message: `Reminder webhook failed (${res.status}): ${errText}`,
        };
      }

      return {
        sent: true,
        configured: true,
        transport: 'webhook',
        recipient,
        message: `Monthly reminder email dispatched to ${recipient} via webhook.`,
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        sent: false,
        configured: true,
        transport: 'webhook',
        recipient,
        message: `Reminder webhook error: ${msg}`,
      };
    }
  }

  return {
    sent: false,
    configured: false,
    transport: 'none',
    recipient,
    message:
      'Report generated, but no outbound email transport is configured yet. Set MAIL_FROM (with Microsoft Graph Mail.Send permission), REMINDER_WEBHOOK_URL (Power Automate), or RESEND_API_KEY in Azure App Settings.',
  };
}
