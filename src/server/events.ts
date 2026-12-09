import crypto from 'node:crypto';
import { DatabaseState, DomainEvent } from './types.ts';

type EventListener = (event: DomainEvent) => void;
const listeners = new Set<EventListener>();

export function subscribeDomainEvents(fn: EventListener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function emitDomainEvent(
  db: DatabaseState,
  type: string,
  actorId: string,
  payload: unknown
): DomainEvent {
  const event: DomainEvent = {
    id: crypto.randomUUID(),
    type,
    timestamp: new Date().toISOString(),
    actorId,
    payload,
    delivered: false,
  };
  db.domainEvents.push(event);
  if (db.domainEvents.length > 500) {
    db.domainEvents = db.domainEvents.slice(-500);
  }
  for (const fn of listeners) {
    try {
      fn(event);
    } catch {
      // non-fatal subscriber error
    }
  }
  return event;
}
