// Loads the flow logic from fasttrack.html's inline script, the same way the
// page does, but with no DOM, so the browser wiring doesn't run.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadFastTrack() {
  const html = fs.readFileSync(path.join(__dirname, '..', 'fasttrack.html'), 'utf8');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  if (!scripts.length) throw new Error('No inline script found in fasttrack.html');
  const sandbox = { module: { exports: {} } };
  vm.runInNewContext(scripts[scripts.length - 1][1], sandbox, { filename: 'fasttrack.html' });
  return sandbox.module.exports;
}

module.exports = { loadFastTrack };
