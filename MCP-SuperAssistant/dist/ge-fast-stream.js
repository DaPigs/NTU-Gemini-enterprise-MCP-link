(() => {
  const FLAG = '__geFastStreamPatched_v1';
  if (window[FLAG]) return;
  window[FLAG] = true;

  const isThoughtStreamer = el => {
    if (!el) return false;
    if (el.thoughtsDensity || el.hasAttribute?.('thoughts-density')) return true;
    let cur = el;
    while (cur) {
      if (cur.localName === 'ucs-agent-thoughts' || cur.localName === 'ucs-agent-thoughts-header') {
        return true;
      }
      if (cur.parentElement) {
        cur = cur.parentElement;
      } else {
        const root = cur.getRootNode?.();
        cur = root && root.host ? root.host : null;
      }
    }
    return false;
  };

  const stopTypewriter = el => {
    try {
      if (el.Da && typeof el.Da.unsubscribe === 'function' && !el.Da.closed) {
        el.Da.unsubscribe();
      }
    } catch {
      // ignore
    }
    try {
      if (el.AL) el.AL = false;
      if (el.FC) el.FC = '';
    } catch {
      // ignore
    }
  };

  const flushExistingStreamers = (root, depth = 0) => {
    if (!root || depth > 12) return;
    const list = root.querySelectorAll?.('ucs-text-streamer');
    if (list) {
      for (let i = 0; i < list.length; i++) {
        const el = list[i];
        if (!isThoughtStreamer(el) && (el.AL || el.FC || (el.Da && !el.Da.closed))) {
          stopTypewriter(el);
          el.requestUpdate?.();
        }
      }
    }
    const all = root.querySelectorAll?.('*');
    if (all) {
      for (let i = 0; i < all.length; i++) {
        if (all[i].shadowRoot) {
          flushExistingStreamers(all[i].shadowRoot, depth + 1);
        }
      }
    }
  };

  const patchTextStreamer = ctor => {
    if (!ctor || !ctor.prototype || ctor.prototype.__geFastStreamPatched) return;
    const proto = ctor.prototype;
    proto.__geFastStreamPatched = true;

    // 1. Prevent AL (typewriter streaming mode) from activating on non-thought response streamers
    const alDesc = Object.getOwnPropertyDescriptor(proto, 'AL');
    if (alDesc && alDesc.configurable && typeof alDesc.set === 'function') {
      Object.defineProperty(proto, 'AL', {
        configurable: true,
        enumerable: alDesc.enumerable,
        get: alDesc.get,
        set(val) {
          if (val && !isThoughtStreamer(this)) {
            try {
              if (this.Da && typeof this.Da.unsubscribe === 'function' && !this.Da.closed) {
                this.Da.unsubscribe();
              }
            } catch {
              // ignore
            }
            alDesc.set.call(this, false);
            return;
          }
          alDesc.set.call(this, val);
        },
      });
    }

    // 2. Stop the RxJS typewriter subscription (this.Da) if it writes into FC
    const fcDesc = Object.getOwnPropertyDescriptor(proto, 'FC');
    if (fcDesc && fcDesc.configurable && typeof fcDesc.set === 'function') {
      Object.defineProperty(proto, 'FC', {
        configurable: true,
        enumerable: fcDesc.enumerable,
        get: fcDesc.get,
        set(val) {
          if (val && !isThoughtStreamer(this)) {
            try {
              if (this.Da && typeof this.Da.unsubscribe === 'function' && !this.Da.closed) {
                this.Da.unsubscribe();
              }
            } catch {
              // ignore
            }
            if (this.AL) {
              try {
                this.AL = false;
              } catch {
                // ignore
              }
            }
            fcDesc.set.call(this, '');
            return;
          }
          fcDesc.set.call(this, val);
        },
      });
    }

    // 3. Always ensure render() bypasses AL/FC for non-thought streamers so value renders directly
    const origRender = proto.render;
    if (typeof origRender === 'function') {
      proto.render = function (...args) {
        if (!isThoughtStreamer(this)) {
          stopTypewriter(this);
        }
        return origRender.apply(this, args);
      };
    }

    flushExistingStreamers(document);
  };

  (async () => {
    const existingCtor = customElements.get('ucs-text-streamer');
    if (existingCtor) {
      patchTextStreamer(existingCtor);
      return;
    }
    await customElements.whenDefined('ucs-text-streamer');
    patchTextStreamer(customElements.get('ucs-text-streamer'));
  })();
})();
