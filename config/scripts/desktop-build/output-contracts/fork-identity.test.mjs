import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { finished } from 'node:stream/promises'
import { test } from 'vitest'
import { createPackageWithOptions } from '@electron/asar'
import {
  containsForkIdentity,
  verifyPackagedForkIdentity
} from '../../../../fork/verify-packaged-fork-identity.mjs'

const VERSION = '1.4.290-hub.3'
const REPO = 'Fede654/orca'

test('packaged identity survives each minifier quote style and unpacked main entries', async () => {
  for (const quote of ['"', "'", '`']) {
    const root = await mkdtemp(join(tmpdir(), 'fork-identity-'))
    try {
      const source = join(root, 'source')
      await mkdir(join(source, 'out/main'), { recursive: true })
      await mkdir(join(source, 'out/renderer/assets'), { recursive: true })
      const code = `const stamp={version:${quote}${VERSION}${quote},repo:${quote}${REPO}${quote}};`
      await writeFile(join(source, 'out/main/index.js'), code)
      await writeFile(join(source, 'out/renderer/assets/store.js'), code)
      const archive = join(root, 'app.asar')
      // ASAR returns after calling end(), before every packed byte has reached disk.
      await finished(await createPackageWithOptions(source, archive, { unpackDir: 'out/main' }))
      assert.equal(await readFile(join(`${archive}.unpacked`, 'out/main/index.js'), 'utf8'), code)
      assert.deepEqual(verifyPackagedForkIdentity(archive, VERSION, REPO), {
        version: '1.4.290-hub.3',
        repo: 'Fede654/orca',
        matched: { main: 'out/main/index.js', renderer: 'out/renderer/assets/store.js' }
      })
      assert.throws(() => verifyPackagedForkIdentity(archive, VERSION, 'stablyai/orca'), /missing/)
      await rm(join(source, 'out/renderer'), { recursive: true })
      const mainOnly = join(root, 'main-only.asar')
      await finished(await createPackageWithOptions(source, mainOnly, {}))
      assert.throws(() => verifyPackagedForkIdentity(mainOnly, VERSION, REPO), /missing/)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  }
})

test('a version string or separate repo object cannot impersonate the runtime stamp', () => {
  assert.equal(
    containsForkIdentity(
      'const a={version:"1.4.290-hub.3"};const b={repo:"Fede654/orca"};',
      VERSION,
      REPO
    ),
    false
  )
  assert.equal(
    containsForkIdentity('const a={version:"1.4.290-hub.3",repo:"stablyai/orca"};', VERSION, REPO),
    false
  )
})
