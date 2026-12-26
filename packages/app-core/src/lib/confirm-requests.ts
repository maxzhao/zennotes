import type { ConfirmOptions } from '../components/ConfirmModal'

export type ConfirmChoiceResult = 'confirm' | 'alternate' | 'cancel'

export type ConfirmRequest = {
  options: ConfirmOptions
  resolve: (value: boolean) => void
  resolveChoice?: (value: ConfirmChoiceResult) => void
}

let currentRequest: ConfirmRequest | null = null
const listeners = new Set<(request: ConfirmRequest | null) => void>()

function emit(): void {
  for (const listener of listeners) listener(currentRequest)
}

export function getConfirmRequest(): ConfirmRequest | null {
  return currentRequest
}

export function subscribeConfirmRequests(
  listener: (request: ConfirmRequest | null) => void
): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function confirmApp(options: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    currentRequest = { options, resolve }
    emit()
  })
}

export function confirmChoiceApp(options: ConfirmOptions): Promise<ConfirmChoiceResult> {
  return new Promise((resolveChoice) => {
    currentRequest = {
      options,
      resolve: (ok) => resolveChoice(ok ? 'confirm' : 'cancel'),
      resolveChoice
    }
    emit()
  })
}

export function settleConfirmRequest(request: ConfirmRequest, value: boolean): void {
  settleConfirmChoice(request, value ? 'confirm' : 'cancel')
}

export function settleConfirmChoice(request: ConfirmRequest, value: ConfirmChoiceResult): void {
  if (currentRequest === request) {
    currentRequest = null
    emit()
  }
  queueMicrotask(() => {
    if (request.resolveChoice) request.resolveChoice(value)
    else request.resolve(value === 'confirm')
  })
}
