(() => {
  const configuredBase = document
    .querySelector('meta[name="map-engine-api-base"]')
    ?.getAttribute('content')
    ?.trim()
    .replace(/\/+$/, '');

  if (!configuredBase) {
    return;
  }

  const apiBase = new URL(configuredBase);
  const originalFetch = window.fetch.bind(window);

  window.fetch = (input, init) => {
    const inputUrl = input instanceof Request
      ? input.url
      : input instanceof URL
        ? input.href
        : input;

    if (typeof inputUrl !== 'string') {
      return originalFetch(input, init);
    }

    const url = new URL(inputUrl, window.location.href);
    if (url.origin !== window.location.origin || !url.pathname.startsWith('/api/')) {
      return originalFetch(input, init);
    }

    const targetUrl = `${apiBase.origin}${url.pathname}${url.search}${url.hash}`;
    const target = input instanceof Request ? new Request(targetUrl, input) : targetUrl;
    return originalFetch(target, { ...init, mode: 'cors' });
  };
})();
