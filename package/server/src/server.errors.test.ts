import type { AddressInfo } from 'net'
import { ModelManager } from '@datacapy/om'

import Server from './server'

describe.each(['express', 'hono'] as const)(
  'Server errors on the %s adaptor',
  (adaptor) => {
    let server: Server
    let base: string

    beforeAll(async () => {
      server = new Server(
        { path: '/api', port: 0, adaptor },
        new ModelManager()
      )
      // Deliberately no info(): the documented logger contract only requires error()
      server.setLogger({ error: () => undefined })
      server.addApiConfig({
        object: { echo: async () => ({}) },
        path: '/t',
        acl: { rules: [{ role: 'all', allow: true }] },
        endpoints: {
          echo: {
            method: 'echo',
            verbs: ['post'],
            path: '/echo',
            data: { name: { src: 'body' } },
          },
        },
      })
      await server.init()
      await server.adaptor.listen(0)
      base = `http://127.0.0.1:${(server.server?.address() as AddressInfo).port}/api/t`
    })

    afterAll(async () => {
      await server.shutdown()
    })

    it('answers malformed JSON with 400', async () => {
      const response = await fetch(`${base}/echo`, {
        method: 'post',
        headers: { 'content-type': 'application/json' },
        body: '{"name":',
      })

      expect(response.status).toBe(400)
    })
  }
)
