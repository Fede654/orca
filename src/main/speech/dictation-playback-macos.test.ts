import { runProcess } from '@orca/process-host'
import { describe, expect, it, vi } from 'vitest'
import { beginMacDictationPlayback } from './dictation-playback-macos'

vi.mock('@orca/process-host', () => ({ runProcess: vi.fn() }))

describe('macOS dictation playback ownership', () => {
  it('protects the active lease from concurrent starts and old cleanup calls', async () => {
    const platform = vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
    const helper = vi.mocked(runProcess)
    const success = { code: 0, signal: null, stderr: '', timedOut: false }
    try {
      const applied = { ...success, stdout: 'change-token' }
      helper.mockResolvedValue(applied)
      const starting = beginMacDictationPlayback('duck')
      expect(await beginMacDictationPlayback('mute')).toBeUndefined()
      const restore = await starting
      expect(restore).toBeDefined()

      const restoring = restore!()
      expect(restore!()).toBe(restoring)
      expect(await beginMacDictationPlayback('mute')).toBeUndefined()
      await restoring

      const restoreNext = await beginMacDictationPlayback('mute')
      expect(restoreNext).toBeDefined()
      await restore!()
      expect(await beginMacDictationPlayback('duck')).toBeUndefined()
      await restoreNext!()
    } finally {
      platform.mockRestore()
    }
  })
})
