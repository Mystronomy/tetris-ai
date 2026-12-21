// Jstris redraws the queue and board only when they change. Keep the last
// rendered frame readable between WebGL draws, just as a 2D canvas would.
(() => {
  'use strict';
  const targets = new Set(['myCanvas', 'queueCanvas', 'holdCanvas']);
  const proto = HTMLCanvasElement.prototype;
  const original = proto.getContext;
  function getContext(kind, ...args) {
    if (targets.has(this.id) && /^(webgl2?|experimental-webgl)$/.test(kind)) {
      args[0] = {...args[0], preserveDrawingBuffer: true};
    }
    return Reflect.apply(original, this, [kind, ...args]);
  }
  proto.getContext = getContext;
})();
