(() => {
  let installPrompt;
  const installButton = document.querySelector('[data-pwa-install]');

  const addManifestLink = () => {
    if (document.querySelector('link[rel="manifest"]')) return;
    const link = document.createElement('link');
    link.rel = 'manifest';
    link.href = '/manifest.webmanifest';
    document.head.append(link);
  };

  const registerServiceWorker = async () => {
    if (!('serviceWorker' in navigator)) return;
    if (!window.isSecureContext) return;

    if (['localhost', '127.0.0.1', '::1'].includes(location.hostname)) {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(registrations.map((registration) => registration.unregister()));
      return;
    }

    try {
      await navigator.serviceWorker.register('/sw.js', { scope: '/' });
      window.dispatchEvent(new CustomEvent('facilpdf:offline-ready'));
    } catch (error) {
      if (location.hostname === 'localhost') {
        console.warn('[FácilPDF] No se pudo registrar el service worker', error);
      }
    }
  };

  const installed = () =>
    window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone;

  if (installButton && !installed()) {
    window.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      installPrompt = event;
      installButton.hidden = false;
    });

    window.addEventListener('appinstalled', () => {
      installPrompt = undefined;
      installButton.hidden = true;
    });

    installButton.addEventListener('click', async () => {
      if (!installPrompt) return;
      installPrompt.prompt();
      await installPrompt.userChoice;
      installPrompt = undefined;
      installButton.hidden = true;
    });
  }

  addManifestLink();
  window.addEventListener('load', () => {
    void registerServiceWorker();
  }, { once: true });
})();
