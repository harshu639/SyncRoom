'use strict';
// One pending tick at most. Resuming a busy tab should never replay a backlog.
let pending = false;
self.onmessage = () => { pending = false; };
setInterval(() => {
  if (pending) return;
  pending = true;
  self.postMessage(0);
}, 1000 / 30);
