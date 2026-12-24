import { webWorkspace } from '@zennotes/app-core/host'
// The self-hosted server answers with a Content Security Policy of
// `script-src 'self'`, which blocks inline scripts. Registering from the
// bundle keeps the worker inside that policy; an inline registration in
// index.html was silently refused, so production deployments never got sw.js.
// The relative URL keeps the scope aligned with a prefixed deployment:
// /zennotes/sw.js registers for /zennotes/.
export function registerServiceWorker(): void {
  if (!('serviceWorker' in navigator) || window.location.protocol === 'file:') return
  window.addEventListener('load', () => {
    if (webWorkspace.mode === 'multi-project') {
      // No project-context HTML is cached offline in the initial host mode.
      void navigator.serviceWorker.getRegistrations().then(registrations => Promise.all(
        registrations.filter(r => {
          const scope = new URL(r.scope)
          return scope.origin === location.origin && (scope.pathname === webWorkspace.globalURL ||
            scope.pathname.startsWith(webWorkspace.deploymentBase + '/p/'))
        }).map(r => r.unregister())
      )).catch(() => {})
      return
    }
    navigator.serviceWorker.register(`${webWorkspace.deploymentBase}/sw.js`, { updateViaCache: 'none' }).catch(() => {})
  })
}
