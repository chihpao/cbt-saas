import { describe, expect, it, vi } from 'vitest'
import { createWeeklyReport } from '../supabase/functions/weekly-report/handler'

const trigger = 'a-representative-test-secret-with-32-characters'
const base: Record<string, string> = {
  WEEKLY_REPORT_ENABLED: 'true',
  WEEKLY_REPORT_TRIGGER_SECRET: trigger,
  WEEKLY_REPORT_TO: 'owner@example.org',
  WEEKLY_REPORT_FROM: 'report@example.org',
  WEEKLY_REPORT_APP_URL: 'https://example.org/dashboard',
  RESEND_API_KEY: 'fixture-not-a-real-key',
}
function request(method = 'POST', secret = trigger, body?: string) {
  return new Request('https://example.org/weekly-report', {
    method,
    headers: { 'X-Weekly-Report-Secret': secret },
    body,
  })
}
function fixture(overrides = {}, response = () => Response.json({ id: 'fixture-id' })) {
  const variables = { ...base, ...overrides }
  const send = vi.fn<typeof fetch>().mockImplementation(async () => response())
  const call = createWeeklyReport({
    env: (key) => variables[key],
    send,
    now: () => new Date('2026-12-12T04:00:00Z'),
  })
  return { call, send }
}
describe('weekly report secure delivery', () => {
  it('does not activate by default', async () => {
    const { call, send } = fixture({ WEEKLY_REPORT_ENABLED: '' })
    expect((await call(request())).status).toBe(503)
    expect(send).not.toHaveBeenCalled()
  })
  it('rejects non-POST, wrong credentials, and short trigger configuration', async () => {
    const { call, send } = fixture()
    expect((await call(request('GET'))).status).toBe(405)
    expect((await call(request('POST', 'bad'))).status).toBe(401)
    const short = fixture({ WEEKLY_REPORT_TRIGGER_SECRET: 'short' })
    expect((await short.call(request())).status).toBe(503)
    expect(send).not.toHaveBeenCalled()
    expect(short.send).not.toHaveBeenCalled()
  })
  it.each([
    { WEEKLY_REPORT_TO: 'owner@example.org,other@example.org' },
    { WEEKLY_REPORT_FROM: 'onboarding@resend.dev' },
    { WEEKLY_REPORT_APP_URL: 'http://example.org/dashboard' },
    { WEEKLY_REPORT_APP_URL: 'https://example.org/dashboard?token=private' },
    { RESEND_API_KEY: '' },
  ])('fails closed for invalid configuration %j', async (badConfig) => {
    const { call, send } = fixture(badConfig)
    expect((await call(request())).status).toBe(503)
    expect(send).not.toHaveBeenCalled()
  })
  it('only emails the configured address and sends no sensitive content', async () => {
    const { call, send } = fixture()
    const result = await call(request('POST', trigger, '{"email":"other@example.org","anxiety":9}'))
    expect(await result.json()).toEqual({ code: 'accepted_by_mail_provider' })
    const [endpoint, init] = send.mock.calls[0]
    expect(endpoint).toBe('https://api.resend.com/emails')
    const headers = new Headers(init?.headers)
    expect(headers.get('Idempotency-Key')).toBe('cbt-weekly-report/2026-12-07')
    const payload = JSON.parse(String(init?.body))
    expect(payload.to).toEqual(['owner@example.org'])
    expect(payload.text).toContain('https://example.org/dashboard')
    expect(init?.body).not.toContain('anxiety')
    expect(init?.body).not.toContain('other@example.org')
  })
  it('does not claim success or leak details if the provider rejects', async () => {
    const { call } = fixture({}, () => Response.json({ message: 'sensitive details' }, { status: 403 }))
    const result = await call(request())
    expect(result.status).toBe(502)
    expect(await result.json()).toEqual({ code: 'mail_provider_rejected' })
  })
  it('does not claim success for a malformed provider success response', async () => {
    const { call } = fixture({}, () => Response.json({}))
    const result = await call(request())
    expect(result.status).toBe(502)
    expect(await result.json()).toEqual({ code: 'mail_provider_invalid_response' })
  })
})
