# Migrate a reactive feature to Vue-backed MVC

## 1. Find the reactive owners

Run from the consuming repository root, including any extension workspaces and shared packages:

```sh
rg -n '@aha-app/mvc|react-easy-state|@nx-js/observer-util|@vue/reactivity'
rg -n '\b(StartControllerScope|ApplicationView|ControlledComponent|useController|controllerRef|MicrotaskScheduler)\b'
rg -n '\b(this\.observe|unobserve|isObservable|addProxyInstanceOf|raw|batch)\s*\('
pnpm -r why @aha-app/mvc
pnpm -r why @vue/reactivity
```

Follow re-exports, aliases, build externals, and host/extension `require` shims. For each shared value, record where the raw object is created, who wraps it, which references writers retain, who reads it in views or observers, and who disposes those observers. Include module-level stores and helpers for models, routing, persistence and scheduling. In aha-app, start with `TreeController`, `WorkflowBoardController`, `ApplicationModel`, `modelBuilder`, `connectStateToLocalStorage`, the drag-layer views, and the extension import shim.

Move each connected group together. A legacy-only island can stay if it does not share a reactive value or reaction with Vue code. For a temporary boundary, pass plain snapshots and explicit events, not proxies, runners, or `raw` results that contain nested reactive references. A Vue proxy wrapping a legacy proxy is not a bridge: writes through the old reference do not notify Vue. Each connected group must resolve `@vue/reactivity` to **one runtime instance**, including host and extension bundles. Check actual bundler resolution as well as the lockfile; copies of the same version can still have separate tracking state.

## 2. Map the APIs

| Before | After |
| --- | --- |
| Legacy `view(Component)` | `ApplicationView(Component)` from `@aha-app/mvc` for tracked function and class renders. |
| Legacy `store(value)` or `observable(value)` | MVC `observable(value)`. Retain and mutate the returned proxy. Use per-request state on the server. |
| Legacy `raw(value)` / `isObservable(value)` | MVC `raw(value)` / Vue `isReactive(value)` from the same runtime. Neither unwraps or identifies legacy proxies. `raw` does not recursively convert an object graph into plain data. |
| Legacy `observe` / `unobserve`, `autoEffect` / `clearEffect` | MVC `observe` / `unobserve`. In React, create standalone reactions in `useEffect`, returning `() => unobserve(reaction)`; `observe` is not a hook. In controller setup use `this.observe` for automatic disposal. |
| Legacy `batch(fn)` | There is no MVC replacement for legacy batch boundaries. Views coalesce notifications in a microtask. MVC observers run synchronously by default; choose a scheduler explicitly if reactions should see only the final value. |

Keep `StartControllerScope`, `useController`, `ControlledComponent`, controller actions and `setState`. Keep observation and cleanup on the same engine. Callback schedulers own cancellation of queued jobs. For cancellable queued reactions, use an object scheduler with `add` and `delete`; `unobserve` removes the pending reaction. Manual calls to a stopped runner still call the original function without resubscribing.

Compatibility exceptions: custom `observable` proxy, collection and reaction handlers are not carried over; observer `debugger` hooks are development-only. For class models, test `instanceof`, identity, private fields/native APIs, setters and any intentional raw cache writes. Do not keep legacy `raw` or `isObservable` inside a model now wrapped by Vue. Legacy class view extensions such as `deriveStoresFromProps` are not MVC lifecycle hooks.

## 3. Make the first render deterministic

**Before:** the view relied on render-time `initialize` to supply a first-render field.

```ts
async initialize(props: { label: string }) {
  this.state.label = props.label;
  this.connect();
}
```

**After:** compute the first-render state from the same initial props on the server and client. Parent props and prepared parent state are also available. Start external work only after commit.

```ts
get initialState() {
  return { label: this.props.label };
}

async initialize() {
  this.connect();
}

destroy() {
  this.disconnect();
}
```

Do not read browser state, time, generated controller IDs or randomness for first-render markup unless the same value is provided to both environments. Use `this.observe` in `initialize` for controller-owned reactions. For timers, subscriptions, fetches and external effects, add matching cleanup; abort or guard async work before it writes after teardown. StrictMode may run setup, cleanup and setup on the same prepared state. The library does not cancel user promises. An inactive controller's `this.observe` returns a manual-only runner without subscribing or calling the callback. This does not distinguish a stale continuation from the active setup once StrictMode restarts the same controller. Capture a fresh `AbortController` per setup, abort it in `destroy`, and check that setup's signal after `await` before writing state or registering observers. Ref callbacks are published after setup starts, not during render. `changeProps` sees committed updates and runs after render (child first for simultaneous nested updates); props read by a render may still be the previous committed ones. Standalone `internalInitialize` remains synchronous up to the callback's first `await`.

For controller-owned resources, migrate `this.runOnDestroy.push(unsubscribe)` to `this.addDependency(unsubscribe)`. Existing `runOnDestroy` callbacks still work. For a reaction recreated on prop changes, use one name so the old reaction stops before the new one starts:

```ts
changeProps({ roomId }: { roomId: string }) {
  this.observe('room', () => this.syncRoom(roomId, this.state.settings));
}
```

Use `this.resolveDependency('room')` to stop it early, or `this.resolveDependencies()` to release all current dependencies. Cleanup promises are not awaited; handle their rejections and guard stale setup work yourself.

## 4. Roll out and verify

1. Before upgrading a connected group, inventory its writers, views, observers and extensions. Convert them together; leave only disconnected legacy islands or explicit plain-data boundaries.
2. Verify one Vue runtime instance per connected group in production and development bundles. Run the workspace typecheck, build and tests, then exercise the feature and host/extension paths with real writes.
3. Check React 18 StrictMode for duplicate subscriptions and cleanup, including pending scheduled jobs and a discarded Suspense render. Verify server markup and hydration use matching inputs, report no recoverable errors, update on action, and stop notifying after unmount.
4. Expand by connected group and remove legacy dependencies only when the inventory is empty. Run the discovery commands again and record any deliberate exceptions.
