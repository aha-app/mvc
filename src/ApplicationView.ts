import React, {
  memo,
  useEffect,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from 'react';
import type { ComponentType, FunctionComponent } from 'react';
import { ReactiveEffect } from '@vue/reactivity';

const useCommitEffect =
  typeof window === 'undefined' ? useEffect : useLayoutEffect;
const getServerSnapshot = () => null;

function createViewStore() {
  let version = 0;
  let queued = false;
  let listener: (() => void) | undefined;
  return {
    getSnapshot: () => version,
    subscribe(onChange: () => void) {
      listener = onChange;
      return () => {
        listener = undefined;
      };
    },
    invalidate() {
      version++;
      if (queued) return;
      queued = true;
      queueMicrotask(() => {
        queued = false;
        listener?.();
      });
    },
  };
}

function trackRender<T>(render: () => T, invalidate: () => void) {
  let committed = false;
  let stopped = false;
  const effect = new ReactiveEffect(render);
  const stop = () => {
    stopped = true;
    effect.stop();
  };
  effect.scheduler = invalidate;

  // React can discard a render without mounting it or running any cleanup.
  queueMicrotask(() => {
    if (!committed) stop();
  });

  try {
    return {
      output: effect.run(),
      commit() {
        committed = true;
        // Refresh subscriptions after a delayed commit or StrictMode replay.
        if (stopped) invalidate();
        return stop;
      },
    };
  } catch (error) {
    stop();
    throw error;
  }
}

function reactiveFunction<P>(Component: FunctionComponent<P>) {
  const ReactiveComponent = (props: P) => {
    const [store] = useState(createViewStore);
    const snapshot = useSyncExternalStore(
      store.subscribe,
      store.getSnapshot,
      getServerSnapshot
    );
    const render =
      snapshot === null
        ? null
        : trackRender(() => Component(props), store.invalidate);
    const output = render ? render.output : Component(props);
    useCommitEffect(() => render?.commit());
    return output;
  };
  Object.assign(ReactiveComponent, Component, {
    displayName: Component.displayName || Component.name,
  });
  return memo(ReactiveComponent);
}

function reactiveClass(Component: new (...args: any[]) => React.Component) {
  return class ReactiveComponent extends Component {
    constructor(...args: any[]) {
      super(...args);
      const render: () => React.ReactNode = this.render.bind(this);
      const didMount = this.componentDidMount?.bind(this);
      const didUpdate = this.componentDidUpdate?.bind(this);
      const willUnmount = this.componentWillUnmount?.bind(this);
      let commitRender: () => () => void;
      let stopRender: (() => void) | undefined;
      let mounted = false;
      let queued = false;
      let dirty = false;
      const invalidate = () => {
        dirty = true;
        if (queued) return;
        queued = true;
        queueMicrotask(() => {
          queued = false;
          if (mounted && dirty) this.forceUpdate();
        });
      };
      const commit = () => {
        stopRender?.();
        stopRender = commitRender();
      };

      this.render = () => {
        if (typeof window === 'undefined') return render();
        dirty = false;
        const tracked = trackRender(render, invalidate);
        commitRender = tracked.commit;
        return tracked.output;
      };
      this.componentDidMount = () => {
        mounted = true;
        commit();
        didMount?.();
      };
      this.componentDidUpdate = (...updateArgs) => {
        commit();
        didUpdate?.(...updateArgs);
      };
      this.componentWillUnmount = () => {
        mounted = false;
        stopRender?.();
        willUnmount?.();
      };
    }
  };
}

export function ApplicationView<C extends ComponentType<any>>(component: C): C;
export function ApplicationView<T extends {}>(
  component: ComponentType<T>
): ComponentType<T>;
export function ApplicationView(component: ComponentType<any>) {
  if (component.prototype?.isReactComponent) {
    const ReactiveComponent = reactiveClass(component as React.ComponentClass);
    return Object.assign(ReactiveComponent, {
      displayName: component.displayName || component.name,
    });
  }
  return reactiveFunction(component as FunctionComponent<any>);
}
