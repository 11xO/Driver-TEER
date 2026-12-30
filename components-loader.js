const components = [
  ['partials/splash.html', 'splashContainer'],
  ['partials/login.html', 'loginContainer'],
  ['partials/app.html', 'appContainer'],
  ['partials/dialogs.html', 'dialogContainer'],
  ['partials/toast.html', 'overlayContainer'],
  ['partials/order-actions.html', 'overlayContainer'],
  ['partials/image-viewer.html', 'overlayContainer'],
  ['partials/content-sheet.html', 'overlayContainer'],
  ['partials/notifications.html', 'overlayContainer']
];

async function loadComponents() {
  await Promise.all(components.map(async ([url, containerId]) => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Failed to load ${url}`);
    document.getElementById(containerId).insertAdjacentHTML('beforeend', await response.text());
  }));

  const appScript = document.createElement('script');
  appScript.src = 'app.js';
  document.body.appendChild(appScript);
}

loadComponents().catch(error => console.error(error));
