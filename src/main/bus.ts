import type { Bus, BusEvents } from '@shared/contracts'

/** Typed in-process events. A listener that throws (or rejects) is reported and never affects the emitter or other listeners. */
export function createBus(onListenerError: (event: keyof BusEvents, error: unknown) => void = (event, error) => console.error(`[bus] listener for "${event}" failed`, error)): Bus {
  const listeners = new Map<keyof BusEvents, Set<(payload: never) => unknown>>()
  return {
    emit(name, payload) {
      for (const fn of [...(listeners.get(name) ?? [])]) {
        try {
          const result = (fn as (p: typeof payload) => unknown)(payload)
          if (result instanceof Promise) result.catch((error: unknown) => onListenerError(name, error))
        } catch (error) {
          onListenerError(name, error)
        }
      }
    },
    on(name, fn) {
      const set = listeners.get(name) ?? new Set()
      listeners.set(name, set)
      // A wrapper keeps two registrations of one function independent.
      const entry = (payload: never): unknown => fn(payload)
      set.add(entry)
      return () => void set.delete(entry)
    }
  }
}
