import { RequestLogSanitiser } from './request-log-sanitiser'
import type { RequestInterface } from './remote-object/interfaces'

describe('RequestLogSanitiser', () => {
  const sanitiser = new RequestLogSanitiser()

  function request(
    overrides: Partial<RequestInterface> = {}
  ): RequestInterface {
    return {
      url: '/items/7?page=2&token=secret',
      originalUrl: '/api/items/7?page=2&token=secret',
      method: 'POST',
      query: { page: '2', token: 'secret' },
      params: { id: '7' },
      body: { password: 'secret' },
      cookies: { session: 'secret' },
      ip: '127.0.0.1',
      headers: {
        'user-agent': 'jest',
        'content-type': 'application/json',
        'content-length': '27',
        'x-request-id': 'req-1',
        'authorization': 'Bearer secret',
        'cookie': 'session=secret',
        'x-custom-secret': 'secret',
      },
      get: jest.fn(),
      ...overrides,
    }
  }

  describe('sanitiseRequest()', () => {
    it('keeps the allowlisted request fields only', () => {
      expect(sanitiser.sanitiseRequest(request())).toEqual({
        method: 'POST',
        path: '/api/items/7',
        params: { id: '7' },
        ip: '127.0.0.1',
        headers: {
          'user-agent': 'jest',
          'content-type': 'application/json',
          'content-length': '27',
          'x-request-id': 'req-1',
        },
        queryKeys: ['page', 'token'],
      })
    })

    it('drops cookies, the body, query values and every other header', () => {
      const sanitised = JSON.stringify(sanitiser.sanitiseRequest(request()))

      expect(sanitised).not.toContain('secret')
      expect(sanitised).not.toContain('authorization')
      expect(sanitised).not.toContain('cookie')
      expect(sanitised).not.toContain('body')
    })

    it('falls back to url when originalUrl is absent and keeps the path without query', () => {
      const sanitised = sanitiser.sanitiseRequest(
        request({ originalUrl: '', url: '/items/7?page=2' })
      )

      expect(sanitised.path).toBe('/items/7')
    })

    it('matches header names case-insensitively and copies header arrays', () => {
      const sanitised = sanitiser.sanitiseRequest(
        request({ headers: { 'X-Request-Id': ['a', 'b'], 'Cookie': 'secret' } })
      )

      expect(sanitised.headers).toEqual({ 'x-request-id': ['a', 'b'] })
    })
  })

  describe('sanitiseError()', () => {
    it('keeps only the error name, message, code and stack', () => {
      const err = Object.assign(new TypeError('failed'), {
        code: 'E_FAIL',
        body: 'secret body',
        headers: { authorization: 'Bearer secret' },
      })

      const sanitised = sanitiser.sanitiseError(err)

      expect(sanitised).toEqual({
        name: 'TypeError',
        message: 'failed',
        code: 'E_FAIL',
        stack: expect.any(String),
      })
    })

    it('handles non-Error values without exposing properties', () => {
      const sanitised = sanitiser.sanitiseError({ secret: 'value' })

      expect(sanitised.name).toBe('Object')
      expect(sanitised.message).toBe('[object Object]')
      expect(sanitised).not.toHaveProperty('secret')
      expect(sanitised.stack).toEqual(expect.any(String))
    })
  })
})
