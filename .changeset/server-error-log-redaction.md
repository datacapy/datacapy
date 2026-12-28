---
'@datacapy/server': minor
---

Failed requests no longer log request bodies, cookies or unlisted headers, and log only the error name, message, code and stack instead of the error object. Add `server.setRequestLogFormatter` to log a custom redacted request shape.
