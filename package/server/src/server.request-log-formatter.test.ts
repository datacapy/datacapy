import type { AddressInfo } from 'net'
import { ModelManager } from '@datacapy/om'

import Server from './server'
import type { RequestInterface } from './remote-object/interfaces'
import { allowConsole } from './test-utils/consoleGuard'

describe.each(['express', 'hono'] as const)(
  'Server request log formatter on the %s adaptor',
  (adaptor) => {
    let server: Server
    let base: string
    let loggerCalls: unknown[][]
    let formatter: jest.Mock

    beforeAll(async () => {
      loggerCalls = []
      formatter = jest.fn((req: RequestInterface) => ({
        custom: 'formatted',
        method: req.method,
        path: req.url,
      }))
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
      server.setRequestLogFormatter(formatter)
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
      formatter.mockClear()
    })

    function post(body: string, failMiddleware = false): Promise<Response> {
      return fetch(`${base}/fail`, {
        method: 'post',
        headers: {
          'content-type': 'application/json',
          ...(failMiddleware ? { 'x-fail': '1' } : {}),
        },
        body,
      })
    }

    function expectFormattedLog(status: number): void {
      expect(status).toBeGreaterThanOrEqual(400)
      expect(formatter).toHaveBeenCalled()
      expect(loggerCalls.length).toBeGreaterThan(0)
      expect(loggerCalls[0][0]).toEqual(
        expect.objectContaining({
          req: expect.objectContaining({
            custom: 'formatted',
            method: 'POST',
          }),
        })
      )
    }

    it('uses the formatter for an endpoint error', async () => {
      const response = await allowConsole(/Endpoint:/, () =>
        post(JSON.stringify({ name: 'demo' }))
      )

      expectFormattedLog(response.status)
    })

    it('uses the formatter for an error thrown in middleware', async () => {
      const response = await allowConsole(/Endpoint:/, () =>
        post(JSON.stringify({ name: 'demo' }), true)
      )

      expectFormattedLog(response.status)
    })

    it('uses the formatter for malformed JSON', async () => {
      const response = await allowConsole(/Endpoint:/, () => post('{"name":'))

      expectFormattedLog(response.status)
    })
  }
)
