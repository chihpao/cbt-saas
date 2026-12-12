import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createCustomTaskDB } from '../supabaseApi'

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  from: vi.fn(),
  insert: vi.fn(),
  select: vi.fn(),
  single: vi.fn(),
}))

vi.mock('../supaClient', () => ({
  supa: { auth: { getUser: mocks.getUser }, from: mocks.from },
}))

describe('自訂任務與登入', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocks.from.mockReturnValue({ insert: mocks.insert })
    mocks.insert.mockReturnValue({ select: mocks.select })
    mocks.select.mockReturnValue({ single: mocks.single })
  })

  it('未登入不會新增資料', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null } })
    await expect(createCustomTaskDB('測試任務', '心理')).rejects.toThrow('請先登入')
    expect(mocks.from).not.toHaveBeenCalled()
  })

  it('使用登入者身分新增自訂任務', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'verified-user' } } })
    mocks.single.mockResolvedValue({ data: { task_id: 'fixture-task' }, error: null })
    await expect(createCustomTaskDB('測試任務', '心理')).resolves.toEqual({ task_id: 'fixture-task' })
    expect(mocks.from).toHaveBeenCalledWith('tasks')
    expect(mocks.insert).toHaveBeenCalledWith({
      title: '測試任務',
      category: '心理',
      is_default: false,
      creator_user: 'verified-user',
    })
  })

  it('不把資料庫寫入失敗當作成功', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'verified-user' } } })
    mocks.single.mockResolvedValue({ data: null, error: new Error('Fixture DB unavailable') })
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      await expect(createCustomTaskDB('測試任務', '心理')).rejects.toThrow('Fixture DB unavailable')
    } finally {
      log.mockRestore()
    }
  })
})
