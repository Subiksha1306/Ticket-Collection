'use client';

import { useEffect, useState } from 'react';

interface UserCount {
  userId: string;
  name: string;
  email: string | null;
  count: number;
}

interface ReminderResponse {
  ok: boolean;
  mode: 'preview' | 'send';
  report: {
    monthParam: string;
    monthLabel: string;
    submittedUsersCount: number;
    userCounts: UserCount[];
  };
  email: {
    to: string;
    subject: string;
    text: string;
    html: string;
  };
  transportStatus?: {
    configured: boolean;
    transport: string;
  };
  delivery?: {
    sent: boolean;
    configured: boolean;
    transport: string;
    recipient: string;
    message: string;
  };
}

function getDefaultMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

export default function MonthlyReminderCard() {
  const [month, setMonth] = useState(getDefaultMonth);
  const [recipient, setRecipient] = useState('raja.simman@techxle.com');
  const [data, setData] = useState<ReminderResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSending, setIsSending] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ type: 'success' | 'info' | 'error'; text: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const loadPreview = async (targetMonth: string, targetRecipient: string) => {
    setIsLoading(true);
    setStatusMessage(null);
    try {
      const params = new URLSearchParams({
        month: targetMonth,
        to: targetRecipient,
      });
      const res = await fetch(`/api/cron/monthly-reminder?${params.toString()}`);
      const json: ReminderResponse = await res.json();
      setData(json);
    } catch (err) {
      console.error('Failed to run monthly reminder report:', err);
      setStatusMessage({ type: 'error', text: 'Failed to load monthly counts report.' });
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({
      month,
      to: recipient,
    });

    fetch(`/api/cron/monthly-reminder?${params.toString()}`)
      .then((res) => res.json())
      .then((json: ReminderResponse) => {
        if (active) setData(json);
      })
      .catch((err) => {
        console.error('Failed to run monthly reminder report:', err);
        if (active) {
          setStatusMessage({ type: 'error', text: 'Failed to load monthly counts report.' });
        }
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });

    return () => {
      active = false;
    };
    // Initial mount load only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleRunReport = async (e: React.FormEvent) => {
    e.preventDefault();
    await loadPreview(month, recipient);
  };

  const handleSendEmail = async () => {
    setIsSending(true);
    setStatusMessage(null);
    try {
      const res = await fetch('/api/cron/monthly-reminder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          month,
          to: recipient,
        }),
      });
      const json: ReminderResponse = await res.json();
      setData(json);

      if (json.delivery?.sent) {
        setStatusMessage({ type: 'success', text: json.delivery.message });
      } else {
        setStatusMessage({
          type: 'info',
          text: json.delivery?.message || 'Mail transport is not configured yet. Preview generated above.',
        });
      }
    } catch (err) {
      console.error('Failed to send monthly reminder:', err);
      setStatusMessage({ type: 'error', text: 'Failed to trigger reminder email.' });
    } finally {
      setIsSending(false);
    }
  };

  const handleCopyText = async () => {
    if (!data?.email?.text) return;
    try {
      await navigator.clipboard.writeText(`${data.email.subject}\n\n${data.email.text}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error('Copy failed:', err);
    }
  };

  const transportConfigured =
    data?.transportStatus?.configured ?? data?.delivery?.configured ?? false;

  return (
    <div className="glass-panel p-6 sm:p-7">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5 pb-4 border-b border-white/60 dark:border-white/10">
        <div>
          <h3 className="text-lg font-bold text-gray-900 dark:text-white flex items-center gap-2">
            <span>📧</span> Monthly Reminder Email (Counts Only)
          </h3>
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
            Scheduled around the 20th of every month. Contains only total submitted users and each person&apos;s ticket count.
          </p>
        </div>
        <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 border border-indigo-200/70 dark:border-indigo-800/60 shrink-0">
          Schedule: 20th monthly
        </span>
      </div>

      <form onSubmit={handleRunReport} className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end mb-6">
        <div className="md:col-span-4">
          <label htmlFor="reminder-month" className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1.5">
            Target Month
          </label>
          <input
            id="reminder-month"
            type="month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            className="input-field w-full"
            required
          />
        </div>

        <div className="md:col-span-5">
          <label htmlFor="reminder-recipient" className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1.5">
            Recipient Email
          </label>
          <input
            id="reminder-recipient"
            type="text"
            value={recipient}
            onChange={(e) => setRecipient(e.target.value)}
            placeholder="raja.simman@techxle.com"
            className="input-field w-full"
          />
        </div>

        <div className="md:col-span-3 flex gap-2">
          <button
            type="submit"
            disabled={isLoading}
            className="primary-btn h-10 px-4 w-full text-sm disabled:opacity-50"
          >
            {isLoading ? 'Running...' : 'Run Report'}
          </button>
        </div>
      </form>

      {/* Preview Panel */}
      {data?.report && (
        <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white/75 dark:bg-slate-900/60 p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-200/80 dark:border-slate-800">
            <div className="text-xs text-slate-600 dark:text-slate-300 space-y-0.5">
              <div>
                <span className="font-semibold text-slate-800 dark:text-slate-100">To:</span> {data.email.to}
              </div>
              <div>
                <span className="font-semibold text-slate-800 dark:text-slate-100">Subject:</span> {data.email.subject}
              </div>
            </div>
            <button
              type="button"
              onClick={handleCopyText}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors shrink-0"
            >
              {copied ? 'Copied!' : 'Copy Email Text'}
            </button>
          </div>

          <div className="space-y-3">
            <p className="text-base font-bold text-slate-900 dark:text-white">
              {data.report.submittedUsersCount === 1
                ? '1 user has submitted'
                : `${data.report.submittedUsersCount} users have submitted`}
            </p>

            {data.report.userCounts.length > 0 ? (
              <ul className="divide-y divide-slate-200/70 dark:divide-slate-800 border border-slate-200/70 dark:border-slate-800 rounded-lg overflow-hidden bg-slate-50/50 dark:bg-slate-950/30">
                {data.report.userCounts.map((entry) => (
                  <li
                    key={entry.userId}
                    className="flex items-center justify-between px-4 py-2.5 text-sm text-slate-800 dark:text-slate-200"
                  >
                    <span className="font-medium">{entry.name}</span>
                    <span className="font-semibold tabular-nums">
                      {entry.count} {entry.count === 1 ? 'ticket' : 'tickets'}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No submitted tickets recorded for {data.report.monthLabel} yet.
              </p>
            )}
          </div>

          <div className="pt-3 border-t border-slate-200/80 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {transportConfigured ? (
                <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                  Mail transport ready ({data.transportStatus?.transport || data.delivery?.transport})
                </span>
              ) : (
                <span>
                  Mail transport: not configured yet (set <code className="font-mono">MAIL_FROM</code>, <code className="font-mono">REMINDER_WEBHOOK_URL</code>, or <code className="font-mono">RESEND_API_KEY</code>)
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={handleSendEmail}
              disabled={isSending}
              className="px-4 py-2 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white transition-colors disabled:opacity-50 shrink-0 cursor-pointer"
            >
              {isSending ? 'Sending...' : `Send Email to ${recipient.split('@')[0] || 'Recipient'}`}
            </button>
          </div>
        </div>
      )}

      {statusMessage && (
        <div
          className={`mt-4 p-3.5 rounded-lg text-xs border ${
            statusMessage.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-950/40 dark:border-emerald-900 dark:text-emerald-200'
              : statusMessage.type === 'error'
              ? 'bg-red-50 border-red-200 text-red-800 dark:bg-red-950/40 dark:border-red-900 dark:text-red-200'
              : 'bg-amber-50 border-amber-200 text-amber-800 dark:bg-amber-950/40 dark:border-amber-900 dark:text-amber-200'
          }`}
        >
          {statusMessage.text}
        </div>
      )}
    </div>
  );
}
