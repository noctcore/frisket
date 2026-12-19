import { isPortFree, pickFreePort } from './free-port.ts';

/**
 * The loopback ports this sidecar's dev servers hold. A port the system hands out is free only
 * until someone binds it, so a port reserved for one project is never given to another, even in
 * the moment before its server binds it: two projects open at once always get different ports.
 */
export interface PortPool {
  /** A free port for `owner`: `prefer` again when it is still free (a restart keeps its URL). */
  reserve(owner: string, prefer: number | null): Promise<number>;
  release(owner: string, port: number): void;
  isFree(port: number): Promise<boolean>;
}

const PICK_ATTEMPTS = 20;

export function createPortPool(
  pick: () => Promise<number> = pickFreePort,
  isFree: (port: number) => Promise<boolean> = isPortFree,
): PortPool {
  const held = new Map<number, string>();
  return {
    async reserve(owner, prefer) {
      if (prefer !== null && (held.get(prefer) ?? owner) === owner && (await isFree(prefer))) {
        held.set(prefer, owner);
        return prefer;
      }
      if (prefer !== null && held.get(prefer) === owner) held.delete(prefer);
      for (let attempt = 0; attempt < PICK_ATTEMPTS; attempt++) {
        const port = await pick();
        if (!held.has(port)) {
          held.set(port, owner);
          return port;
        }
      }
      throw new Error('the system kept returning ports already in use');
    },
    release(owner, port) {
      if (held.get(port) === owner) held.delete(port);
    },
    isFree,
  };
}
