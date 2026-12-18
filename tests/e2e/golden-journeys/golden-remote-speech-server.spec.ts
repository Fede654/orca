import { once } from 'node:events'
import { createServer } from 'node:http'
import { expect } from '@stablyai/playwright-test'
import { test } from '../desktop/electron-fixtures/orca-app'
import { waitForSessionReady } from '../desktop/renderer-probes/store'

test('@golden saves, checks and removes the remote speech server from Voice Settings', async ({
  orcaPage
}) => {
  let healthRequests = 0
  const server = createServer((request, response) => {
    if (request.method === 'GET' && request.url === '/health') {
      healthRequests += 1
      response.writeHead(204).end()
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
    const remoteModel = orcaPage.getByRole('listitem').filter({ hasText: 'Remote Parakeet TDT v3' })
    await remoteModel.getByRole('button', { name: 'Set up', exact: true }).press('Space')
    const endpointDialog = orcaPage.getByRole('dialog', {
      name: 'Remote speech server',
      exact: true
    })
    await endpointDialog.getByRole('textbox', { name: 'Server URL' }).fill(`${serverUrl}/v1`)
    await endpointDialog.getByRole('button', { name: 'Save and test', exact: true }).press('Space')

    await expect(endpointDialog).toBeHidden()
    await expect(orcaPage.getByText('Remote speech server saved', { exact: true })).toBeVisible()
    expect(healthRequests).toBeGreaterThan(0)
    await expect(orcaPage.getByText(serverUrl, { exact: true })).toBeVisible()
    expect(await orcaPage.evaluate(() => window.api.speech.getRemoteEndpoint())).toEqual({
      url: serverUrl
    })

    await orcaPage
      .getByRole('button', { name: 'Remove remote speech server', exact: true })
      .press('Space')
    await expect(orcaPage.getByText(serverUrl, { exact: true })).toBeHidden()
    expect(await orcaPage.evaluate(() => window.api.speech.getRemoteEndpoint())).toEqual({
      url: null
    })
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()))
    })
  }
})
