import { NextResponse } from 'next/server';
import { getSession, isAdmin } from '@/lib/auth';
import {
  buildMonthlyReminderEmail,
  DEFAULT_REMINDER_RECIPIENT,
  getMailTransportStatus,
  getMonthlySubmissionCounts,
  sendMonthlyReminderEmail,
} from '@/lib/monthly-reminder';

function isAuthorizedCronRequest(request: Request): boolean {
  const cronSecret = process.env.CRON_SECRET?.trim();
  if (!cronSecret) return false;

  const authHeader = request.headers.get('authorization') || '';
  if (!authHeader.startsWith('Bearer ')) return false;
  const token = authHeader.slice(7).trim();
  return token.length > 0 && token === cronSecret;
}

async function authorizeRequest(request: Request): Promise<boolean> {
  if (isAuthorizedCronRequest(request)) return true;
  const session = await getSession();
  return Boolean(session?.user && isAdmin(session.user.email));
}

export async function GET(request: Request) {
  try {
    if (!(await authorizeRequest(request))) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const monthParam = searchParams.get('month');
    const toParam = searchParams.get('to');
    const shouldSend = searchParams.get('send') === 'true';

    const report = await getMonthlySubmissionCounts(monthParam);
    const recipient = (toParam || DEFAULT_REMINDER_RECIPIENT).trim();
    const email = buildMonthlyReminderEmail(report, recipient);
    const transportStatus = getMailTransportStatus();

    if (shouldSend) {
      const result = await sendMonthlyReminderEmail(report, recipient);
      return NextResponse.json(
        {
          ok: result.sent,
          mode: 'send',
          report,
          email,
          delivery: result,
        },
        { status: result.sent ? 200 : result.configured ? 502 : 501 }
      );
    }

    return NextResponse.json({
      ok: true,
      mode: 'preview',
      report,
      email,
      transportStatus,
    });
  } catch (error) {
    console.error('Monthly reminder GET error:', error);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    if (!(await authorizeRequest(request))) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    let body: { month?: string; to?: string; preview?: boolean } = {};
    try {
      const text = await request.text();
      if (text) body = JSON.parse(text);
    } catch {
      body = {};
    }

    const monthParam = body.month || searchParams.get('month');
    const toParam = body.to || searchParams.get('to');
    const previewOnly = body.preview === true || searchParams.get('preview') === 'true';

    const report = await getMonthlySubmissionCounts(monthParam);
    const recipient = (toParam || DEFAULT_REMINDER_RECIPIENT).trim();
    const email = buildMonthlyReminderEmail(report, recipient);
    const transportStatus = getMailTransportStatus();

    if (previewOnly) {
      return NextResponse.json({
        ok: true,
        mode: 'preview',
        report,
        email,
        transportStatus,
      });
    }

    const result = await sendMonthlyReminderEmail(report, recipient);
    return NextResponse.json(
      {
        ok: result.sent,
        mode: 'send',
        report,
        email,
        delivery: result,
      },
      { status: result.sent ? 200 : result.configured ? 502 : 501 }
    );
  } catch (error) {
    console.error('Monthly reminder POST error:', error);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
