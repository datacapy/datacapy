import { inspect } from 'util'
import type { AddressInfo } from 'net'
import { ModelManager } from '@datacapy/om'

import Server from './server'
import { allowConsole } from './test-utils/consoleGuard'

const marker = 'secret-marker-value'

describe.each(['express', 'hono'] as const)(
  'Server error log redaction on the %s adaptor',
  (adaptor) => {
    let server: Server
    let base: string
    let loggerCalls: unknown[][]

    beforeAll(async () => {
      loggerCalls = []
      server = new Server(
        { path: '/api', port: 0, adaptor, isInTest: false },
        new ModelManager()
      )
      server.setLogger({
        error: (...args: unknown[]) => {
          loggerCalls.push(args)
        },
        info: () => undefined,
      })
      server.use('app', (req, _res, next) => {
        if (req.get('x-fail')) throw new Error('middleware failed')
        next()
      })
      server.addApiConfig({
        object: {
          fail: async () => {
            throw new Error('endpoint failed')
          },
        },
        path: '/t',
        acl: { rules: [{ role: 'all', allow: true }] },
        endpoints: {
          fail: {
            method: 'fail',
            verbs: ['post'],
            path: '/fail',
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

    beforeEach(() => {
      loggerCalls.length = 0
    })

    function post(body: string, failMiddleware = false): Promise<Response> {
      return fetch(`${base}/fail?token=${marker}`, {
        method: 'post',
        headers: {
          'content-type': 'application/json',
          'authorization': `Bearer ${marker}`,
          'cookie': `session=${marker}`,
          'x-custom-secret': marker,
          ...(failMiddleware ? { 'x-fail': '1' } : {}),
        },
        body,
      })
    }

    async function expectNoMarker(status: number): Promise<void> {
      expect(loggerCalls.length).toBeGreaterThan(0)
      expect(inspect(loggerCalls, { depth: null })).not.toContain(marker)
      expect(status).toBeGreaterThanOrEqual(400)
    }

    it('does not log request secrets for an endpoint error', async () => {
      const response = await allowConsole(/Endpoint:/, () =>
        post(JSON.stringify({ name: marker }))
      )

      await expectNoMarker(response.status)
    })

    it('does not log request secrets for an error thrown in middleware', async () => {
      const response = await allowConsole(/Endpoint:/, () =>
        post(JSON.stringify({ name: marker }), true)
      )

      await expectNoMarker(response.status)
    })

    it('does not log request secrets for malformed JSON', async () => {
      const response = await allowConsole(/Endpoint:/, () =>
        post(`{"name":"${marker}"`)
      )

      await expectNoMarker(response.status)
    })
  }
)
