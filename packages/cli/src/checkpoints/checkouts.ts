/**
 * Who is writing where on this computer, across every agent the daemon serves (Gemies ADR 0052 §3).
 *
 * Two write turns whose folders overlap cannot tell their changes apart, so neither can be reverted;
 * a revert needs the folder to itself, and a turn that starts during one waits for it.
 */
import { realpathSync } from 'node:fs';
import { sep } from 'node:path';

export interface WriteLease {
  /** Another write turn ran in an overlapping folder while this one held its lease. */
  readonly shared: () => boolean;
  readonly release: () => void;
}

interface Turn {
  readonly folder: string;
  shared: boolean;
}

const real = (folder: string): string => {
  try {
    return realpathSync(folder);
  } catch {
    return folder;
  }
};

const within = (parent: string, child: string): boolean =>
  child === parent || child.startsWith(parent.endsWith(sep) ? parent : `${parent}${sep}`);

const overlap = (a: string, b: string): boolean => within(a, b) || within(b, a);

export function createCheckoutRegistry() {
  const turns = new Set<Turn>();
  const reverts = new Map<{ folder: string }, Promise<void>>();

  return {
    /** Admits a write turn, after any revert of its folder has finished. */
    async admitTurn(folder: string): Promise<WriteLease> {
      const path = real(folder);
      for (;;) {
        const busy = [...reverts].find(([revert]) => overlap(revert.folder, path));
        if (!busy) break;
        await busy[1];
      }
      const turn: Turn = { folder: path, shared: false };
      for (const other of turns) {
        if (!overlap(other.folder, path)) continue;
        other.shared = true;
        turn.shared = true;
      }
      turns.add(turn);
      return { shared: () => turn.shared, release: () => void turns.delete(turn) };
    },

    /** Runs a revert with the folder to itself; null, at once, when something is writing in it. */
    async exclusively<T>(folder: string, run: () => Promise<T>): Promise<T | null> {
      const path = real(folder);
      if ([...turns].some((turn) => overlap(turn.folder, path))) return null;
      if ([...reverts.keys()].some((revert) => overlap(revert.folder, path))) return null;
      const entry = { folder: path };
      let finished!: () => void;
      reverts.set(
        entry,
        new Promise<void>((resolve) => {
          finished = resolve;
        }),
      );
      try {
        return await run();
      } finally {
        reverts.delete(entry);
        finished();
      }
    },
  };
}

export type CheckoutRegistry = ReturnType<typeof createCheckoutRegistry>;

/** The process's registry: one daemon process serves every agent of this computer. */
export const checkouts: CheckoutRegistry = createCheckoutRegistry();
