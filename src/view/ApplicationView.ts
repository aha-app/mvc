import { useRef, useSyncExternalStore } from 'react';
import type { ComponentType } from 'react';
import { unstable_batchedUpdates } from 'react-dom';
import { isObservable, observe, unobserve } from '@nx-js/observer-util';
// @ts-ignore The fork ships its types under @risingstack/react-easy-state.
import { store, view as easyStateView } from '@aha-app/react-easy-state';

/*
 * ApplicationView re-renders function components through React's
 * useSyncExternalStore instead of react-easy-state's forced setState.
 *
 * Each view owns one observer-util reaction, and its render runs inside that
 * reaction, so every store property it reads is recorded. When one of those
 * properties is written, the reaction bumps a version number and React is
 * told. Inside an event listener React is told immediately and batches the
 * re-renders itself. Outside of one the view is queued and the queue is
 * flushed in a microtask, notifying each view at most once. React reads the
 * version as the store snapshot, so it can also catch writes that land
 * mid-render.
 */

// This module and react-easy-state must share one copy of observer-util. With
// two copies, reads during render are never recorded and views silently stop
// updating, so fail loudly instead.
if (!isObservable(store({}))) {
  throw new Error(
    '@aha-app/mvc: two copies of @nx-js/observer-util are installed. ' +
      'Make sure it dedupes to the copy @aha-app/react-easy-state uses.'
  );
}

type Reaction = (render: () => unknown) => unknown;

interface ViewState {
  reaction: Reaction | null;
  onStoreChange: (() => void) | null;
  version: number;
  subscribe: (onStoreChange: () => void) => () => void;
  getSnapshot: () => number;
}

// ---------------------------------------------------------------------------
// Notifying React of store writes.

let pendingViews = new Set<ViewState>();
let batchPending = false;
let listenerDepth = 0;

function flushPendingViews() {
  const views = pendingViews;
  pendingViews = new Set();
  batchPending = false;
  unstable_batchedUpdates(() => views.forEach(notifyView));
}

function notifyView(state: ViewState) {
  if (state.onStoreChange) {
    state.onStoreChange();
  } else {
    // Not subscribed: an abandoned render, or a view that rendered but has
    // not mounted yet. Drop the reaction. If the view mounts, subscribe()
    // creates a new one and re-renders it.
    disposeReaction(state);
  }
}

function queueView(state: ViewState) {
  if (listenerDepth > 0) {
    // Notify React before the listener returns. Once its handlers have run,
    // React's root listener restores every controlled input to its current
    // prop unless an update is already pending. A notification that waits
    // for the end of the listener arrives after that restore, so the input
    // is rewritten twice and its cursor jumps to the end.
    notifyView(state);
    return;
  }
  pendingViews.add(state);
  if (!batchPending) {
    batchPending = true;
    queueMicrotask(flushPendingViews);
  }
}

// Wrap every event listener so writes made while one runs are known to be
// inside it. Listeners nest when one dispatches another event, so count them.
const wrappedListeners = new WeakMap<Function, Function>();

function wrapListener(listener: unknown) {
  if (typeof listener !== 'function') return listener;
  let wrapped = wrappedListeners.get(listener);
  if (!wrapped) {
    wrapped = function (this: unknown, ...args: unknown[]) {
      listenerDepth++;
      try {
        // Batch the notifications for roots where React does not batch
        // outside its own handlers.
        unstable_batchedUpdates(() => listener.apply(this, args));
      } finally {
        listenerDepth--;
      }
    };
    wrappedListeners.set(listener, wrapped);
  }
  return wrapped;
}

function patchListenerMethod(name: 'addEventListener' | 'removeEventListener') {
  const descriptor = Object.getOwnPropertyDescriptor(
    EventTarget.prototype,
    name
  );
  if (
    descriptor &&
    descriptor.writable &&
    typeof descriptor.value === 'function'
  ) {
    (EventTarget.prototype as any)[name] = new Proxy(descriptor.value, {
      apply(target, thisArg, args) {
        return Reflect.apply(target, thisArg, args.map(wrapListener));
      },
    });
  }
}

if (typeof EventTarget !== 'undefined') {
  patchListenerMethod('addEventListener');
  patchListenerMethod('removeEventListener');
}

// ---------------------------------------------------------------------------
// Reactions

// Renders that React starts but never commits (Suspense, transitions,
// StrictMode) leave a reaction registered on the store. Dispose of it once
// React drops the abandoned view's ref.
interface Registry {
  register(target: object, held: ViewState, token: object): void;
  unregister(token: object): void;
}
declare const FinalizationRegistry:
  | (new (cleanup: (held: ViewState) => void) => Registry)
  | undefined;
const abandonedViews: Registry | null =
  typeof FinalizationRegistry === 'function'
    ? new FinalizationRegistry(disposeReaction)
    : null;

function disposeReaction(state: ViewState) {
  if (state.reaction) {
    unobserve(state.reaction);
    state.reaction = null;
  }
}

function createReaction(state: ViewState) {
  // A generic reaction: state.reaction(fn) runs fn and records what it reads.
  state.reaction = observe((render: () => unknown) => render(), {
    lazy: true,
    scheduler: (fired: Reaction) => {
      // observer-util keeps recording reads for a reaction that was
      // unobserved mid-run, so a stale reaction can still fire. Drop it.
      if (fired !== state.reaction) {
        unobserve(fired);
        return;
      }
      state.version++;
      queueView(state);
    },
  });
}

/**
 * Runs `render` while recording which store properties it reads, and
 * re-renders the calling component through useSyncExternalStore when any of
 * them change.
 */
function useObserver<T>(render: () => T): T {
  const ref = useRef<ViewState | null>(null);
  if (ref.current === null) {
    const state: ViewState = {
      reaction: null,
      onStoreChange: null,
      version: 0,
      // subscribe and getSnapshot keep the same identity across renders, or
      // React would re-subscribe on every render.
      subscribe(onStoreChange) {
        abandonedViews?.unregister(state);
        state.onStoreChange = onStoreChange;
        if (!state.reaction) {
          // The reaction was dropped before this mount: StrictMode's
          // simulated unmount and remount, an <Activity> shown again, or a
          // write before mount. Recreate it and re-render to record reads.
          createReaction(state);
          state.version++;
          onStoreChange();
        }
        return () => {
          state.onStoreChange = null;
          pendingViews.delete(state);
          disposeReaction(state);
        };
      },
      getSnapshot() {
        return state.version;
      },
    };
    ref.current = state;
  }

  const state = ref.current;
  if (!state.reaction) {
    createReaction(state);
    abandonedViews?.register(ref, state, state);
  }

  useSyncExternalStore(state.subscribe, state.getSnapshot, state.getSnapshot);

  return state.reaction!(render) as T;
}

/**
 * Wraps a component so it re-renders when store state it read changes.
 *
 * Function components are rendered inside react-easy-state's own view() as
 * well. Its reaction records nothing (every read goes to the inner reaction
 * above), but it keeps react-easy-state's store() and autoEffect() working
 * as component-local hooks inside the view, and the same React.memo and
 * static-property wrapping as before. Class components are passed straight
 * to react-easy-state, since hooks can't run in them.
 */
function ApplicationView<C extends ComponentType>(component: C): C;
function ApplicationView<T extends {}>(
  component: ComponentType<T>
): ComponentType<T>;

function ApplicationView(component: any) {
  if (component.prototype && component.prototype.isReactComponent) {
    return easyStateView(component);
  }

  function ReactiveView(props: any) {
    return useObserver(() => component(props));
  }
  ReactiveView.displayName = component.displayName || component.name;
  Object.keys(component).forEach(key => {
    (ReactiveView as any)[key] = component[key];
  });

  return easyStateView(ReactiveView);
}

export { ApplicationView, useObserver };
