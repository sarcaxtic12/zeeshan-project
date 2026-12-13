// Vitest jsdom setup:
// 1. Align AbortController/AbortSignal with Node's undici Request so React Router
//    data-router navigation (createMemoryRouter / createBrowserRouter) never throws
//    `RequestInit: Expected signal to be an instance of AbortSignal` in Node 20+.
// 2. Stub window.scrollTo so <ScrollRestoration> and @tanstack/react-virtual
//    don't spam jsdom "Not implemented: window.scrollTo" errors.

if (typeof globalThis.Request === 'function' && typeof globalThis.AbortController === 'function') {
  const OriginalRequest = globalThis.Request;
  const OriginalAbortController = globalThis.AbortController;
  const probe = new OriginalAbortController();
  let signalMismatch = false;
  try {
    new OriginalRequest('http://localhost/', { signal: probe.signal });
  } catch {
    signalMismatch = true;
  }

  if (signalMismatch) {
    const PatchedRequest = class extends OriginalRequest {
      constructor(input: RequestInfo | URL, init?: RequestInit) {
        if (init && 'signal' in init) {
          const { signal: _droppedJsdomSignal, ...rest } = init;
          super(input, rest);
        } else {
          super(input, init);
        }
      }
    };
    Object.defineProperty(globalThis, 'Request', {
      configurable: true,
      writable: true,
      value: PatchedRequest,
    });
    if (typeof window !== 'undefined') {
      Object.defineProperty(window, 'Request', {
        configurable: true,
        writable: true,
        value: PatchedRequest,
      });
    }
  }
}

if (typeof window !== 'undefined') {
  Object.defineProperty(window, 'scrollTo', {
    configurable: true,
    writable: true,
    value: () => {},
  });
}
