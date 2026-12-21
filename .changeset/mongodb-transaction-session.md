---
'@datacapy/om': patch
---

Fix MongoDB transactions: every operation on a transaction lease threw `collection.withSession is not a function`. The session is now passed in each driver call's options.
