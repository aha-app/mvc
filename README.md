# mvc: A simple MVC framework with React views

"Have your state and mutate it too"

This framework combines other libraries to provide a Model-View-Controller (MVC)
architecture for code in the browser. The key libraries are:

- Model - Any JavaScript plain object or class instance
- View - [React 18.3](https://react.dev/)
- Reactivity - [Vue Reactivity](https://www.npmjs.com/package/@vue/reactivity)

## Setup

Install the pinned Node.js and pnpm versions with mise, then install dependencies:

```sh
mise install
pnpm install --frozen-lockfile
```

Run `pnpm build` to rebuild the library.

## Running the demo

```sh
pnpm demo
```

To run with React in production mode:

```sh
pnpm demo:production
```

## Running the tests

Tests use [jest](https://jestjs.io/) and [testing-library](https://testing-library.com/docs/react-testing-library/intro). To run them:

```sh
pnpm test
```

Use `pnpm test --watch` to rerun tests as files change.

## Migrating reactive state

See [MIGRATION.md](MIGRATION.md) for the API map, how to trace shared reactive state, and the SSR and lifecycle changes.

## Objectives

The framework has these objectives:

#### Optimized for developer ergonomics

The first priority is a simple API that is easy for developers to adopt. Any complexity should be hidden within the framework. This also means minimizing caveats and gotchas, so a developer is unlikely to be surprised.

#### Opinionated & familiar to Rails developers

There should be one "right" way code pattern so that developers don't have to think hard about how to organize their code. Where possible we will borrow ideas from Ruby on Rails.

#### Simple state management that just works

Managing state for frameworks like Redux that require immutability for performance places a lot of burden on the developer. Updating immutable structures is more complex. State management should be simple, and not require any more knowledge or methods than vanilla Javascript. Vue's reactive proxies track reads and writes to mutable state.

#### Explicit model classes

Using plain old javascript objects to represent state models is error prone, and makes it hard to discover what methods can operate on which objects. Typescipt is only solution to this problem, but we believe that explicit model classes with object oriented encapsulation provides a more productive solution when the objective is to create functionality as efficiently as possible. Apollo GraphQL is included as the recommended way to achieve this, but is not strictly necessary and all of the controller benefits can be achieved with a different model implementation.

#### Optimal React re-rendering without developer overhead

Avoiding re-rendering is critical for good React performance. In most cases the developer should not need to write explicit memoization code, or use immutable state, to get this performance. In fact if the framework handles re-render automatically it is likely to give better performance than alternatives where the developer must do it explicitly. `ApplicationView` tracks the reactive state read during render and batches view notifications in a microtask.

#### Proportionality

The framework should be lightweight enough to be attractive to use for very simple, even single-component, applications. It should also scale to sophisticated applications involving many components and many controllers. A developer should not have to think too hard to determine if it is worth the overhead of introducing the framework - they should always want to reach for it.

## Examples

### Basic Counter

The simplest MVC pattern: a controller owns the state, action methods mutate it, and the view re-renders automatically.

```tsx
import {
  ApplicationController,
  ApplicationView,
  StartControllerScope,
  useController,
} from '@aha-app/mvc';

interface CounterState {
  count: number;
}

class CounterController extends ApplicationController<CounterState> {
  get initialState() {
    return { count: 0 };
  }

  actionIncrement() {
    this.state.count += 1;
  }

  actionDecrement() {
    this.state.count -= 1;
  }
}

const Counter = () => {
  const controller = useController(CounterController);
  const { count } = controller.state;

  return (
    <div>
      <p>{count}</p>
      <button onClick={() => controller.actionIncrement()}>+</button>
      <button onClick={() => controller.actionDecrement()}>-</button>
    </div>
  );
};

export default StartControllerScope(
  CounterController,
  ApplicationView(Counter)
);
```

### Lifecycle & Async

Use pure `initialState` for values needed in the first render. A scope prepares its parent reference, initial props and state before rendering its children, including on the server. The server and hydration inputs must agree. Keep constructors and `initialState` free of side effects because React can discard a render before committing it.

Use `initialize` for effects and `destroy` for cleanup. Setup runs parent first after React commits the scopes, and `controllerRef` is published after setup starts, without waiting for its promise. A scope that suspends before committing runs no setup. A committed controller stays mounted if a child suspends.

Controller props and `changeProps` are applied after commit, so a render may see previous controller props until the effect runs. When nested scopes receive new props in the same commit, `changeProps` runs child first, following React's effect order. Initial setup still runs parent first.

React StrictMode can run setup, cleanup, then setup again on the same state. The library ignores promise failures from a setup that has already been cleaned up or from a `changeProps` call superseded by a newer commit. It does not cancel user promises or prevent their side effects. Cancel or guard pending work in your own `destroy` method.

```tsx
interface TimerState {
  elapsed: number;
}

class TimerController extends ApplicationController<TimerState> {
  private intervalId: ReturnType<typeof setInterval>;

  get initialState() {
    return { elapsed: 0 };
  }

  async initialize() {
    this.intervalId = setInterval(() => {
      this.actionTick();
    }, 1000);
  }

  destroy() {
    clearInterval(this.intervalId);
  }

  actionTick() {
    this.state.elapsed += 1;
  }

  actionReset() {
    this.state.elapsed = 0;
  }
}

const Timer = () => {
  const controller = useController(TimerController);

  return (
    <div>
      <p>{controller.state.elapsed}s</p>
      <button onClick={() => controller.actionReset()}>Reset</button>
    </div>
  );
};

export default StartControllerScope(
  TimerController,
  ApplicationView(Timer)
);
```

### Nested Components

Scope the controller once at the top of the tree. Any descendant wrapped in `ApplicationView` can access the same controller instance with `useController` and will re-render only when the state it reads changes.

```tsx
interface FormState {
  values: Record<string, string>;
}

class FormController extends ApplicationController<FormState> {
  get initialState() {
    return { values: {} };
  }

  actionUpdate(field: string, value: string) {
    this.state.values[field] = value;
  }
}

const FormField = ApplicationView<{ name: string }>(({ name }) => {
  const controller = useController(FormController);

  return (
    <input
      value={controller.state.values[name] || ''}
      onChange={(e) => controller.actionUpdate(name, e.target.value)}
      placeholder={name}
    />
  );
});

const FormSummary = ApplicationView(() => {
  const controller = useController(FormController);
  const { values } = controller.state;

  return (
    <pre>{JSON.stringify(values, null, 2)}</pre>
  );
});

const Form = () => {
  return (
    <div>
      <FormField name="firstName" />
      <FormField name="lastName" />
      <FormSummary />
    </div>
  );
};

export default StartControllerScope(
  FormController,
  ApplicationView(Form)
);
```

### Parent-Child Controllers

When controllers are nested, a child can find its parent with `findControllerInstance` to call methods on it directly.

```tsx
interface AppState {
  notifications: string[];
}

class AppController extends ApplicationController<AppState> {
  get initialState() {
    return { notifications: [] };
  }

  actionNotify(message: string) {
    this.state.notifications.push(message);
  }
}

interface EditorState {
  content: string;
}

class EditorController extends ApplicationController<EditorState, {}, AppController> {
  get initialState() {
    return { content: '' };
  }

  actionUpdateContent(content: string) {
    this.state.content = content;
  }

  actionSave() {
    const app = this.findControllerInstance(AppController);
    app.actionNotify('Document saved');
  }
}

const Notifications = ApplicationView(() => {
  const controller = useController(AppController);

  return (
    <ul>
      {controller.state.notifications.map((msg, i) => (
        <li key={i}>{msg}</li>
      ))}
    </ul>
  );
});

const Editor = () => {
  const controller = useController(EditorController);

  return (
    <div>
      <textarea
        value={controller.state.content}
        onChange={(e) => controller.actionUpdateContent(e.target.value)}
      />
      <button onClick={() => controller.actionSave()}>Save</button>
    </div>
  );
};

const EditorPanel = StartControllerScope(
  EditorController,
  ApplicationView(Editor)
);

const App = () => {
  return (
    <div>
      <Notifications />
      <EditorPanel />
    </div>
  );
};

export default StartControllerScope(
  AppController,
  ApplicationView(App)
);
```

### Cleaning Up Controller Dependencies

Register cleanup for timers, subscriptions and other controller-owned resources in `initialize` or `changeProps`. `addDependency(cleanup)` registers anonymous cleanup; `addDependency(name, cleanup)` invokes the previous cleanup with that name before registering its replacement. Capture the specific resource in each callback. If the old resource must be released before creating the new one, call `resolveDependency(name)` first.

```ts
async initialize() {
  const timer = setInterval(() => this.actionRefresh(), 30_000);
  this.addDependency(() => clearInterval(timer));
}

changeProps({ roomId }: { roomId: string }) {
  this.resolveDependency('room');
  const unsubscribe = subscribeToRoom(roomId);
  this.addDependency('room', unsubscribe);
}
```

`resolveDependencies()` cleans up all callbacks registered at the start of the call. Unmount runs `destroy()` and releases the remaining dependencies, including legacy `runOnDestroy` entries. Bulk cleanup continues after synchronous errors and rethrows the first one. `DependencyCallback` is exported from `@aha-app/mvc` and can return `void` or `Promise<void>`. Cleanup is invoked synchronously; promises are not awaited or handled. Handle asynchronous failures in the callback and coordinate explicitly if replacement must wait for asynchronous cleanup to finish.

`addDependency` calls cleanup immediately during teardown, after teardown, or on a prepared scope that has not mounted yet. Start resources only after commit. If StrictMode has already restarted the controller, a stale async continuation can register on the new setup; use a per-setup cancellation guard after `await`.

### Observing State Changes

Use `this.observe()` to run side effects whenever observed state changes. Reactions are automatically cleaned up on destruction. Calling `this.observe()` before a prepared scope mounts or after destruction returns a manual-only runner: it does not call the observer or subscribe. In StrictMode a new setup can already be active when an older async continuation resumes. Capture and check a fresh cancellation signal per setup before registering reactions after `await`.

Use `this.observe('query', callback, options)` to stop the previous dependency named `'query'` before creating the reaction. Names are shared with `addDependency`, so `this.resolveDependency('query')` also stops it. The options and returned runner work the same way with or without a name.

For state outside a controller, use `observable(value)` and mutate the returned proxy. `raw(value)` returns the underlying value for identity checks or untracked access. Use `observe(fn)` and `unobserve(reaction)` for standalone reactions. Observers run immediately unless `lazy` is set and rerun synchronously by default. A custom `scheduler` can be a callback or an object with `add` and `delete` methods. Callback schedulers own cancellation of any work they queue. The observer `debugger` hook is supported in development builds only.

```tsx
interface SearchState {
  query: string;
  results: string[];
}

class SearchController extends ApplicationController<SearchState> {
  get initialState() {
    return { query: '', results: [] };
  }

  async initialize() {
    this.observe(() => {
      const query = this.state.query;
      if (query.length >= 2) {
        this.actionSearch(query);
      }
    });
  }

  actionSetQuery(query: string) {
    this.state.query = query;
  }

  async actionSearch(query: string) {
    const response = await fetch(`/api/search?q=${encodeURIComponent(query)}`);
    this.state.results = await response.json();
  }
}

const Search = () => {
  const controller = useController(SearchController);
  const { query, results } = controller.state;

  return (
    <div>
      <input
        value={query}
        onChange={(e) => controller.actionSetQuery(e.target.value)}
        placeholder="Search..."
      />
      <ul>
        {results.map((result, i) => (
          <li key={i}>{result}</li>
        ))}
      </ul>
    </div>
  );
};

export default StartControllerScope(
  SearchController,
  ApplicationView(Search)
);
```

## Licensing

mvc is [MIT licensed](./LICENSE) and is Copyright 2020-2026 Aha! Labs Inc.
