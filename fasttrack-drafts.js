// FastTrack "Save and finish later": the draft service.
//
// This is the server side of the feature, written so it runs in Node (tests)
// and in the browser (the demo page). The demo site has no server, so the
// page runs this service in memory, and nothing leaves the browser tab.
//
// What a real deployment swaps in (the seams):
// - store:  createMemoryStore() here. A real build uses a database table with
//           the same five methods.
// - crypto: createWebCrypto() works with any WebCrypto (browser or Node). A
//           real build loads its AES key from the key store instead of
//           generating one per page.
// - mailer: createQueueMailer(enqueue). A real build passes the confirmation
//           email queue's enqueue function, so these emails get the same
//           "waiting more than 5 minutes" alert. The demo passes a function
//           that shows the email on the page instead of sending it.
//
// Privacy rules from the plan (risk 5.6) that this file keeps:
// - The email holds only the link: no name, answers, step or bank name.
// - Answers and the email address are stored encrypted, together.
// - Only a SHA-256 hash of each link token is stored, never the token itself.
// - The token goes after a # in the link, so it never reaches server logs.
// - Everything is deleted after 7 days, or as soon as the sign-up finishes.
// - Nothing in this file logs anything.

(function (root) {
  'use strict';

  var DAY_MS = 24 * 60 * 60 * 1000;
  var LINK_LIFETIME_MS = 7 * DAY_MS;
  var MAX_ZIP_TRIES = 5;
  var RESUME_KEY = 'resume';

  var EMAIL_SUBJECT = 'Your link to finish signing up';

  function emailText(link) {
    return 'Here\'s the link you asked for. It works once and lasts 7 days.\n\n' +
      link + '\n\n' +
      'If you didn\'t ask for this, you can ignore it.';
  }

  function isEmail(text) {
    return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(text || '').trim());
  }

  // a•••@example.com
  function maskEmail(address) {
    var text = String(address || '');
    var at = text.indexOf('@');
    if (at < 1) return '';
    return text.charAt(0) + '\u2022\u2022\u2022' + text.slice(at);
  }

  function bytesToBase64Url(bytes) {
    var binary = '';
    for (var i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function base64UrlToBytes(text) {
    var b64 = text.replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    var binary = atob(b64);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  function bytesToHex(buffer) {
    var bytes = new Uint8Array(buffer);
    var hex = '';
    for (var i = 0; i < bytes.length; i++) hex += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16);
    return hex;
  }

  // Makes a new AES-256-GCM key that can't be exported. The demo makes one
  // per page load; a real build loads its key from the key store.
  function generateKey(webcrypto) {
    return webcrypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }

  // Tokens, token hashes and encryption, on top of any WebCrypto.
  function createWebCrypto(webcrypto, key) {
    var subtle = webcrypto.subtle;
    var encoder = new TextEncoder();
    var decoder = new TextDecoder();
    return {
      newId: function () {
        return bytesToBase64Url(webcrypto.getRandomValues(new Uint8Array(16)));
      },
      newToken: function () {
        return bytesToBase64Url(webcrypto.getRandomValues(new Uint8Array(32)));
      },
      hashToken: function (token) {
        return subtle.digest('SHA-256', encoder.encode(String(token))).then(bytesToHex);
      },
      seal: function (value) {
        var iv = webcrypto.getRandomValues(new Uint8Array(12));
        return subtle.encrypt({ name: 'AES-GCM', iv: iv }, key, encoder.encode(JSON.stringify(value)))
          .then(function (data) {
            return { iv: bytesToBase64Url(iv), data: bytesToBase64Url(new Uint8Array(data)) };
          });
      },
      open: function (sealed) {
        return subtle.decrypt({ name: 'AES-GCM', iv: base64UrlToBytes(sealed.iv) }, key, base64UrlToBytes(sealed.data))
          .then(function (data) { return JSON.parse(decoder.decode(data)); });
      }
    };
  }

  // The draft store. Each record looks like:
  // { id, sealed, expiresAt, tokenHash, usedTokenHashes: [], zipTries, finished }
  // sealed holds { step, answers, email }, encrypted. A finished record keeps
  // no sealed data at all, only enough to say "already finished" until it
  // would have expired anyway.
  function createMemoryStore() {
    var records = {};
    function copy(record) { return record ? JSON.parse(JSON.stringify(record)) : null; }
    return {
      get: function (id) { return Promise.resolve(copy(records[id])); },
      put: function (record) { records[record.id] = copy(record); return Promise.resolve(); },
      remove: function (id) { delete records[id]; return Promise.resolve(); },
      findByTokenHash: function (hash) {
        for (var id in records) {
          var r = records[id];
          if (r.tokenHash === hash || r.usedTokenHashes.indexOf(hash) !== -1) return Promise.resolve(copy(r));
        }
        return Promise.resolve(null);
      },
      all: function () {
        return Promise.resolve(Object.keys(records).map(function (id) { return copy(records[id]); }));
      }
    };
  }

  // The seam to the confirmation email queue. enqueue gets
  // { kind, to, subject, text } and returns a promise.
  function createQueueMailer(enqueue) {
    return {
      sendResumeLink: function (to, link) {
        return Promise.resolve(enqueue({ kind: 'resume-link', to: to, subject: EMAIL_SUBJECT, text: emailText(link) }));
      }
    };
  }

  function resumeLink(linkBase, token) {
    return String(linkBase).split('#')[0] + '#' + RESUME_KEY + '=' + token;
  }

  // Reads the token from a location hash like "#resume=abc". Returns '' if none.
  function readResumeToken(hash) {
    var match = /^#?resume=([A-Za-z0-9_-]{20,})$/.exec(String(hash || ''));
    return match ? match[1] : '';
  }

  // options: { store, crypto, mailer, linkBase, now }
  function createDraftService(options) {
    var store = options.store;
    var crypto = options.crypto;
    var mailer = options.mailer;
    var linkBase = options.linkBase;
    var now = options.now || function () { return Date.now(); };

    function isExpired(record) {
      return record.expiresAt <= now();
    }

    function purgeExpired() {
      return store.all().then(function (records) {
        return Promise.all(records.filter(isExpired).map(function (r) { return store.remove(r.id); }));
      });
    }

    // Finds the record for a token and says what state the link is in.
    function lookup(token) {
      return crypto.hashToken(token).then(function (hash) {
        return store.findByTokenHash(hash).then(function (record) {
          if (!record) return { status: 'expired', hash: hash };
          if (isExpired(record)) {
            return store.remove(record.id).then(function () { return { status: 'expired', hash: hash }; });
          }
          if (record.finished) return { status: 'finished', hash: hash, record: record };
          if (record.tokenHash !== hash) return { status: 'used', hash: hash, record: record };
          return { status: 'good', hash: hash, record: record };
        });
      });
    }

    function usedAnswer(record) {
      return crypto.open(record.sealed).then(function (saved) {
        return { status: 'used', sentTo: maskEmail(saved.email) };
      });
    }

    // Retires the record's current token and emails a new one.
    function issueLink(record, email) {
      var token = crypto.newToken();
      return crypto.hashToken(token).then(function (hash) {
        if (record.tokenHash) record.usedTokenHashes.push(record.tokenHash);
        record.tokenHash = hash;
        record.zipTries = 0;
        return store.put(record);
      }).then(function () {
        return mailer.sendResumeLink(email, resumeLink(linkBase, token));
      });
    }

    return {
      // Box 1 to 4: save the answers and email a one-time link.
      // replacesDraftId: the draft this one replaces (saving again after
      // resuming, or "Use a different email"); its links stop working.
      save: function (input) {
        var email = String(input.email || '').trim();
        if (!isEmail(email)) return Promise.reject(new Error('invalid-email'));
        var step = input.step;
        if (typeof step !== 'number' || step < 0 || step > 2) return Promise.reject(new Error('invalid-step'));
        var answers = Object.assign({}, input.answers);
        var record;
        return purgeExpired().then(function () {
          return input.replacesDraftId ? store.remove(input.replacesDraftId) : null;
        }).then(function () {
          return crypto.seal({ step: step, answers: answers, email: email });
        }).then(function (sealed) {
          record = {
            id: crypto.newId(), sealed: sealed, expiresAt: now() + LINK_LIFETIME_MS,
            tokenHash: null, usedTokenHashes: [], zipTries: 0, finished: false
          };
          return issueLink(record, email);
        }).then(function () {
          return { draftId: record.id, sentTo: email };
        }, function (error) {
          // If the email can't be queued, don't keep the address or answers.
          return (record ? store.remove(record.id) : Promise.resolve()).then(function () { throw error; });
        });
      },

      // Box 6: is the link still good? Doesn't use the link up.
      open: function (token) {
        return lookup(token).then(function (found) {
          if (found.status === 'used') return usedAnswer(found.record);
          return { status: found.status };
        });
      },

      // ZIP check, then hand back the answers. The link is used up once the
      // ZIP matches, or after too many wrong tries.
      redeem: function (token, zip) {
        return lookup(token).then(function (found) {
          if (found.status === 'used') return usedAnswer(found.record);
          if (found.status !== 'good') return { status: found.status };
          var record = found.record;
          return crypto.open(record.sealed).then(function (saved) {
            var typed = String(zip || '').trim();
            var expected = String(saved.answers.zip || '').trim();
            if (typed && typed === expected) {
              record.usedTokenHashes.push(record.tokenHash);
              record.tokenHash = null;
              return store.put(record).then(function () {
                return { status: 'good', draftId: record.id, step: saved.step, answers: saved.answers };
              });
            }
            record.zipTries += 1;
            if (record.zipTries >= MAX_ZIP_TRIES) {
              record.usedTokenHashes.push(record.tokenHash);
              record.tokenHash = null;
              return store.put(record).then(function () {
                return { status: 'used', tooManyTries: true, sentTo: maskEmail(saved.email) };
              });
            }
            return store.put(record).then(function () {
              return { status: 'wrong-zip', triesLeft: MAX_ZIP_TRIES - record.zipTries };
            });
          });
        });
      },

      // Box 9, used link: email a new link to the address saved with the
      // draft. The draft keeps its original 7-day limit.
      resend: function (token) {
        return lookup(token).then(function (found) {
          if (found.status !== 'used') return { status: found.status };
          return crypto.open(found.record.sealed).then(function (saved) {
            return issueLink(found.record, saved.email).then(function () {
              return { status: 'sent', sentTo: maskEmail(saved.email) };
            });
          });
        });
      },

      // Box 8: sign-up finished. Delete the answers and address now.
      finish: function (draftId) {
        return store.get(draftId).then(function (record) {
          if (!record) return;
          var hashes = record.usedTokenHashes.slice();
          if (record.tokenHash) hashes.push(record.tokenHash);
          return store.put({
            id: record.id, sealed: null, expiresAt: record.expiresAt,
            tokenHash: null, usedTokenHashes: hashes, zipTries: 0, finished: true
          });
        });
      },

      // A real build runs this on a schedule; save() also runs it.
      purgeExpired: purgeExpired
    };
  }

  var FastTrackDrafts = {
    LINK_LIFETIME_MS: LINK_LIFETIME_MS,
    MAX_ZIP_TRIES: MAX_ZIP_TRIES,
    EMAIL_SUBJECT: EMAIL_SUBJECT,
    emailText: emailText,
    isEmail: isEmail,
    maskEmail: maskEmail,
    readResumeToken: readResumeToken,
    resumeLink: resumeLink,
    generateKey: generateKey,
    createWebCrypto: createWebCrypto,
    createMemoryStore: createMemoryStore,
    createQueueMailer: createQueueMailer,
    createDraftService: createDraftService
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = FastTrackDrafts;
  else root.FastTrackDrafts = FastTrackDrafts;
})(typeof window !== 'undefined' ? window : this);
