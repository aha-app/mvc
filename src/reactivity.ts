import { ReactiveEffect, reactive, toRaw } from '@vue/reactivity';

interface ReactionScheduler {
  add(reaction: () => void): void;
  delete(reaction: () => void): void;
}

interface ObserveOptions {
  scheduler?: ReactionScheduler | ((reaction: () => void) => void);
  debugger?: Function;
  lazy?: boolean;
}

const stopReactions = new WeakMap<Function, () => void>();

export function observable<T extends object>(obj?: T): T {
  return reactive(obj ?? {}) as T;
}

export const raw = toRaw;

export function observe<Reaction extends Function>(
  fn: Reaction,
  { scheduler, debugger: debug, lazy }: ObserveOptions = {}
): Reaction {
  let context: unknown;
  let args: unknown[] = [];
  let running = false;
  let stopped = false;
  const effect = new ReactiveEffect(() => fn.apply(context, args));

  function reaction(this: unknown, ...nextArgs: unknown[]) {
    if (stopped) return fn.apply(this, nextArgs);
    if (running) return;
    running = true;
    context = this;
    args = nextArgs;
    try {
      return effect.run();
    } finally {
      running = false;
      context = undefined;
      args = [];
    }
  }

  effect.scheduler = () => {
    if (stopped) return;
    if (typeof scheduler === 'function') scheduler(reaction);
    else if (scheduler) scheduler.add(reaction);
    else reaction();
  };
  if (debug) {
    effect.onTrack = event => debug(event);
    effect.onTrigger = event => debug(event);
  }

  stopReactions.set(reaction, () => {
    stopped = true;
    effect.stop();
    if (scheduler && typeof scheduler !== 'function')
      scheduler.delete(reaction);
  });

  if (!lazy) {
    try {
      reaction();
    } catch (error) {
      unobserve(reaction);
      throw error;
    }
  }

  return reaction as unknown as Reaction;
}

export function unobserve(reaction: Function): void {
  const stop = stopReactions.get(reaction);
  stopReactions.delete(reaction);
  stop?.();
}
