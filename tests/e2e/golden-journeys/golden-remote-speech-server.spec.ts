import { once } from 'node:events'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { expect } from '@stablyai/playwright-test'
import { test } from '../desktop/electron-fixtures/orca-app'
import { waitForSessionReady } from '../desktop/renderer-probes/store'

test('@golden saves, checks and removes the OpenAI-compatible speech provider from Voice Settings', async ({
  orcaPage,
  electronApp
}) => {
  let healthRequests = 0
  const transcriptionKeys: (string | undefined)[] = []
  const server = createServer((request, response) => {
    if (request.method === 'GET' && request.url === '/health') {
      healthRequests += 1
      response.writeHead(204).end()
      return
    }
    if (request.method === 'POST' && request.url === '/v1/audio/transcriptions') {
      transcriptionKeys.push(request.headers.authorization)
      response.writeHead(400).end()
      return
    }
    response.writeHead(404).end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const address = server.address()
    if (!address || typeof address === 'string') {
      throw new Error('Expected a loopback HTTP port')
    }
    const serverUrl = `http://127.0.0.1:${address.port}`

    await orcaPage.setViewportSize({ width: 1280, height: 800 })
    await waitForSessionReady(orcaPage)
    // A hidden renderer may never complete Radix's exit animation.
    await orcaPage.addStyleTag({
      content:
        '[data-slot="dialog-content"], [data-slot="dialog-overlay"] { animation: none !important; }'
    })
    await orcaPage.evaluate(async () => {
      const settings = window.__store!.getState()
      await settings.updateSettings({ uiLanguage: 'en' })
      settings.openSettingsTarget({ pane: 'voice', repoId: null })
      settings.openSettingsPage()
    })

    // Hidden Electron can suspend animation frames that pointer actionability checks need.
    await orcaPage.getByRole('radio', { name: 'Cloud', exact: true }).press('Space')
    const remoteModel = orcaPage.getByRole('listitem').filter({ hasText: 'OpenAI-compatible' })
    await remoteModel.getByRole('button', { name: 'Set up', exact: true }).press('Space')
    const endpointDialog = orcaPage.getByRole('dialog', {
      name: 'OpenAI-compatible provider',
      exact: true
    })
    await expect(endpointDialog.getByRole('textbox', { name: 'Model' })).toHaveValue(
      'parakeet-tdt-0.6b-v3'
    )
    await expect(
      endpointDialog.getByRole('switch', { name: 'Incremental transcription' })
    ).toBeChecked()
    await expect(endpointDialog.getByRole('switch', { name: 'Check server health' })).toBeChecked()
    await endpointDialog.getByRole('textbox', { name: 'Base URL' }).fill(`${serverUrl}/v1`)
    await expect(
      endpointDialog.getByRole('switch', { name: 'Incremental transcription' })
    ).not.toBeChecked()
    await expect(
      endpointDialog.getByRole('switch', { name: 'Check server health' })
    ).not.toBeChecked()
    await endpointDialog.getByRole('textbox', { name: 'Model' }).fill('whisper-large-v3-turbo')
    await endpointDialog.getByLabel('API Key').fill('test-key')
    await endpointDialog.getByRole('switch', { name: 'Incremental transcription' }).press('Space')
    await endpointDialog.getByRole('switch', { name: 'Check server health' }).press('Space')
    await endpointDialog.getByRole('button', { name: 'Save and test', exact: true }).press('Space')

    await expect(endpointDialog).toBeHidden()
    await expect(
      orcaPage.getByText('OpenAI-compatible provider saved', { exact: true })
    ).toBeVisible()
    expect(healthRequests).toBeGreaterThan(0)
    await expect(remoteModel.getByText('In use', { exact: true })).toBeVisible()
    expect(
      await orcaPage.evaluate(() => window.api.speech.getOpenAiCompatibleProvider())
    ).toMatchObject({
      baseUrl: `${serverUrl}/v1`,
      model: 'whisper-large-v3-turbo',
      incremental: true,
      healthCheck: true,
      hasApiKey: true
    })

    // Seed the legacy endpoint as an older installation would have saved it in the isolated HOME.
    const isolatedHome = await electronApp.evaluate(({ app }) => app.getPath('home'))
    const orcaDir = join(isolatedHome, '.orca')
    await mkdir(orcaDir, { recursive: true })
    await writeFile(join(orcaDir, 'remote-stt-endpoint.json'), JSON.stringify({ url: serverUrl }))
    await orcaPage.evaluate(async () => {
      const store = window.__store!.getState()
      await store.updateSettings({
        voice: { ...store.settings!.voice!, sttModel: 'remote-parakeet-tdt-0.6b-v3' }
      })
      await store.refreshModelStates()
    })
    await expect(remoteModel).toHaveCount(1)
    await expect(remoteModel.getByText('In use', { exact: true })).toBeVisible()
    await expect(
      orcaPage.getByText(`parakeet-tdt-0.6b-v3 · ${serverUrl}/v1`, { exact: true })
    ).toBeVisible()
    await orcaPage.getByRole('button', { name: 'Edit', exact: true }).press('Space')
    await expect(endpointDialog.getByRole('textbox', { name: 'Model' })).toHaveValue(
      'parakeet-tdt-0.6b-v3'
    )
    const replace = endpointDialog.getByRole('switch', {
      name: 'Replace the other saved OpenAI-compatible provider and its API key.'
    })
    await expect(replace).not.toBeChecked()
    const replaceSave = endpointDialog.getByRole('button', { name: 'Save and test', exact: true })
    await expect(replaceSave).toBeDisabled()
    await replace.press('Space')
    await replaceSave.press('Space')
    await expect(endpointDialog).toBeHidden()
    await expect(remoteModel.getByText('In use', { exact: true })).toBeVisible()
    expect(
      await orcaPage.evaluate(() => window.__store!.getState().settings?.voice?.sttModel)
    ).toBe('openai-compatible')
    expect(
      await orcaPage.evaluate(() =>
        window.api.speech.getOpenAiCompatibleProvider('openai-compatible')
      )
    ).toMatchObject({ model: 'parakeet-tdt-0.6b-v3', hasApiKey: false })
    expect(transcriptionKeys).toEqual(['Bearer test-key', undefined])

    await orcaPage
      .getByRole('button', { name: 'Remove OpenAI-compatible provider', exact: true })
      .press('Space')
    await expect(remoteModel.getByRole('button', { name: 'Set up', exact: true })).toBeVisible()
    await expect(
      orcaPage.getByRole('button', { name: 'Remove OpenAI-compatible provider', exact: true })
    ).toBeHidden()
    expect(
      await orcaPage.evaluate(() => window.api.speech.getOpenAiCompatibleProvider())
    ).toBeNull()
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()))
    })
  }
})
