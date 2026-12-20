import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  classifyStandaloneOrcadInstall,
  configureOrcadRemoteUpdaterForLaunch
} from './orcad-remote-updater-eligibility'
import {
  getRemoteServerUpdaterSnapshot,
  resetRemoteServerUpdaterForTests
} from '../../runtime/hosts/management/remote-server-updater'

vi.mock('../../../shared/fork-build-stamp', () => ({
  FORK_BUILD_STAMP: { version: '1.4.316-hub.1', repo: 'example/orca-fork' }
}))

describe('fork server update eligibility', () => {
  it('keeps paired updates manual for an otherwise eligible package template', async () => {
    const userDataPath = await mkdtemp(join(tmpdir(), 'orcad-fork-eligibility-'))
    const installRoot = join(userDataPath, 'orcad-artifacts', 'linux-x64-glibc', 'build')
    try {
      await mkdir(installRoot, { recursive: true })
      expect(await classifyStandaloneOrcadInstall(installRoot, userDataPath)).toBe(
        'package-template'
      )
      expect(
        await configureOrcadRemoteUpdaterForLaunch(
          {
            platform: 'linux',
            arch: 'x64',
            supervisorOwned: true,
            supervised: true,
            managed: false
          },
          { userDataPath, installRoot, getShutdownTrigger: () => null }
        )
      ).toBe(false)
      expect((await getRemoteServerUpdaterSnapshot('rt-1')).support).toEqual({
        installMode: 'unsupported-headless-serve',
        automatic: false,
        reason: 'updater-unavailable',
        manualOnly: true
      })
    } finally {
      resetRemoteServerUpdaterForTests()
      await rm(userDataPath, { recursive: true, force: true })
    }
  })
})
