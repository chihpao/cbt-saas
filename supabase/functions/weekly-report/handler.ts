interface ReportDependencies {
  env: (name: string) => string | undefined
  send?: typeof fetch
  now?: () => Date
}

const emailPattern = /^[^\s@<>,]+@[^\s@<>,]+\.[^\s@<>,]+$/
const sandboxSender = 'onboarding@resend.dev'

function respond(status: number, code: string, headers: Record<string, string> = {}) {
  return Response.json({ code }, { status, headers: { 'Cache-Control': 'no-store', ...headers } })
}

async function matchesSecret(expected: string, provided: string) {
  if (!provided || provided.length > 512) return false
  const encoder = new TextEncoder()
  const hash = async (value: string) =>
    new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value)))
  const [left, right] = await Promise.all([hash(expected), hash(provided)])
  let different = 0
  for (let i = 0; i < left.length; i++) different |= left[i] ^ right[i]
  return different === 0
}

function readDeliveryConfig(env: ReportDependencies['env']) {
  const to = env('WEEKLY_REPORT_TO')?.trim() ?? ''
  const from = env('WEEKLY_REPORT_FROM')?.trim() ?? ''
  const key = env('RESEND_API_KEY')?.trim() ?? ''
  const rawUrl = env('WEEKLY_REPORT_APP_URL')?.trim() ?? ''
  if (!key || !emailPattern.test(to) || !emailPattern.test(from) || from === sandboxSender) {
    return null
  }
  try {
    const url = new URL(rawUrl)
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return null
    return { to, from, key, appUrl: url.href }
  } catch {
    return null
  }
}

function weekStart(now: Date) {
  const monday = new Date(now)
  monday.setUTCHours(0, 0, 0, 0)
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7))
  return monday.toISOString().slice(0, 10)
}

export function createWeeklyReport({ env, send = fetch, now = () => new Date() }: ReportDependencies) {
  return async (request: Request) => {
    if (request.method !== 'POST') return respond(405, 'method_not_allowed', { Allow: 'POST' })
    if (env('WEEKLY_REPORT_ENABLED') !== 'true') return respond(503, 'report_disabled')

    const trigger = env('WEEKLY_REPORT_TRIGGER_SECRET') ?? ''
    if (trigger.length < 32) return respond(503, 'trigger_not_configured')
    if (!(await matchesSecret(trigger, request.headers.get('X-Weekly-Report-Secret') ?? ''))) {
      return respond(401, 'unauthorized')
    }

    const config = readDeliveryConfig(env)
    if (!config) return respond(503, 'sender_not_configured')

    // The dashboard holds the actual report. No CBT records or scores enter email or Resend.
    try {
      const result = await send('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.key}`,
          'Idempotency-Key': `cbt-weekly-report/${weekStart(now())}`,
        },
        body: JSON.stringify({
          from: config.from,
          to: [config.to],
          subject: '你的每週回顧',
          text: `你可以登入查看每週回顧：\n${config.appUrl}`,
        }),
        signal: AbortSignal.timeout(10_000),
      })
      if (!result.ok) return respond(502, 'mail_provider_rejected')
      const data: unknown = await result.json()
      if (!data || typeof data !== 'object' || !('id' in data) || typeof data.id !== 'string' || !data.id) {
        return respond(502, 'mail_provider_invalid_response')
      }
      return respond(200, 'accepted_by_mail_provider')
    } catch {
      return respond(502, 'mail_provider_unavailable')
    }
  }
}
