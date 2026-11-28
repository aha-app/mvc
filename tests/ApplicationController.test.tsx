import '@testing-library/jest-dom';
import { act, render, screen } from '@testing-library/react';
import React, { StrictMode, Suspense } from 'react';
import DefaultController, {
  ApplicationController,
  ApplicationView,
  ControlledComponent,
  StartControllerScope,
  raw,
  useController,
} from '../src';
import type { DependencyCallback } from '../src';

it('keeps scoped controller lookup, action delegation and portals compatible', async () => {
  const initialState = { nested: { count: 0 } };
  class Parent extends DefaultController<typeof initialState> {
    get initialState() {
      return initialState;
    }

    async initialize() {
      this.state.nested.count = 3;
    }

    actionIncrement() {
      this.setState({ nested: { count: this.state.nested.count + 1 } });
    }
  }
  class Child extends ApplicationController<{ count: number }, {}, Parent> {
    declare actionIncrement: Parent['actionIncrement'];

    get initialState() {
      return { count: this.parent.state.nested.count };
    }

    async initialize() {
      expect(this.parent.initialized).toBe(true);
      expect(this.parent.state.nested.count).toBe(3);
    }
  }

  const Nested = StartControllerScope(Child, () => {
    const child = useController(Child);
    const parent = useController(Parent);
    expect(child.parent).toBe(parent);
    expect('actionIncrement' in child).toBe(true);
    expect(child.state.count).toBe(0);
    return <button onClick={() => child.actionIncrement()}>Increment</button>;
  });
  const Scope = StartControllerScope(Parent, () => <Nested />);
  const Count = ApplicationView(() => (
    <output>{useController(Parent).state.nested.count}</output>
  ));
  let parent: Parent;
  render(
    <StrictMode>
      <Scope
        controllerRef={instance => {
          parent = instance;
        }}
      />
    </StrictMode>
  );
  render(
    <ControlledComponent controller={parent}>
      <Count />
    </ControlledComponent>
  );

  expect(parent).toBeInstanceOf(ApplicationController);
  expect(raw(parent.state).nested).not.toBe(initialState.nested);
  expect(screen.getByRole('status')).toHaveTextContent('3');
  await act(async () => {
    screen.getByRole('button').click();
  });
  expect(screen.getByRole('status')).toHaveTextContent('4');
  expect(initialState.nested.count).toBe(0);
});

it('does not call setup, ref publication, or cleanup for a discarded controller render', () => {
  const rendered = jest.fn();
  const initialize = jest.fn(async () => {});
  const destroy = jest.fn();
  const controllerRef = jest.fn();
  class TrackedController extends ApplicationController<{ status: string }> {
    get initialState() {
      return { status: 'Prepared' };
    }
    initialize = initialize;
    destroy = destroy;
  }
  const Scope = StartControllerScope(TrackedController, () => {
    const status = useController(TrackedController).state.status;
    rendered(status);
    return <p>{status}</p>;
  });
  const pending = new Promise(() => {});
  function Suspend(): never {
    throw pending;
  }
  const { unmount } = render(
    <Suspense fallback={<p>Loading</p>}>
      <Scope controllerRef={controllerRef} />
      <Suspend />
    </Suspense>
  );
  expect(rendered).toHaveBeenCalledWith('Prepared');
  expect(screen.getByText('Loading')).toBeInTheDocument();
  unmount();
  expect(initialize).not.toHaveBeenCalled();
  expect(controllerRef).not.toHaveBeenCalled();
  expect(destroy).not.toHaveBeenCalled();
});

it('preserves committed props when an update suspends before committing', async () => {
  type Props = { value: number };
  const changeProps = jest.fn();
  class TrackedController extends ApplicationController<{}, Props> {
    changeProps = changeProps;
  }
  const Scope = StartControllerScope(TrackedController, ({ value }: Props) => (
    <output>{value}</output>
  ));
  const controllerRef = React.createRef<TrackedController>();
  const pending = new Promise(() => {});
  const suspended = jest.fn();
  function Suspend(): never {
    suspended();
    throw pending;
  }
  const tree = (value: number, blocked = false) => (
    <Suspense fallback={<p>Loading</p>}>
      <Scope value={value} controllerRef={controllerRef} />
      {blocked && <Suspend />}
    </Suspense>
  );
  const { rerender } = render(tree(0));
  await act(async () => {
    React.startTransition(() => rerender(tree(1, true)));
  });
  expect(suspended).toHaveBeenCalled();
  expect(screen.getByRole('status')).toHaveTextContent('0');
  expect(controllerRef.current.props.value).toBe(0);
  expect(changeProps).not.toHaveBeenCalled();

  rerender(tree(2));
  expect(controllerRef.current.props.value).toBe(2);
  expect(changeProps).toHaveBeenCalledTimes(1);
  expect(changeProps).toHaveBeenCalledWith(
    expect.objectContaining({ value: 2 }),
    expect.objectContaining({ value: 0 })
  );
});

it('keeps a committed controller mounted while its child suspends', () => {
  const initialize = jest.fn(async () => {});
  const destroy = jest.fn();
  class TrackedController extends ApplicationController {
    initialize = initialize;
    destroy = destroy;
  }
  const pending = new Promise(() => {});
  function Suspend(): never {
    throw pending;
  }
  const Scope = StartControllerScope(TrackedController, () => (
    <Suspense fallback={<p>Loading</p>}>
      <Suspend />
    </Suspense>
  ));
  const { unmount } = render(<Scope />);
  expect(screen.getByText('Loading')).toBeInTheDocument();
  expect(initialize).toHaveBeenCalledTimes(1);
  expect(destroy).not.toHaveBeenCalled();
  unmount();
  expect(destroy).toHaveBeenCalledTimes(1);
});

it('ignores async initialisation failures from cleaned-up StrictMode setups', async () => {
  const log: string[] = [];
  const rejectInitializers: Array<(error: Error) => void> = [];
  class TrackedController extends ApplicationController<{ ready: boolean }> {
    async initialize() {
      log.push('setup');
      this.state.ready = true;
      return new Promise<void>((_, reject) => rejectInitializers.push(reject));
    }
    destroy() {
      log.push('cleanup');
    }
  }
  const Scope = StartControllerScope(
    TrackedController,
    ApplicationView(() => (
      <p>
        {useController(TrackedController).state.ready ? 'Ready' : 'Waiting'}
      </p>
    ))
  );
  const { unmount } = render(
    <StrictMode>
      <Scope />
    </StrictMode>
  );
  expect(log).toEqual(['setup', 'cleanup', 'setup']);
  expect(await screen.findByText('Ready')).toBeInTheDocument();
  await act(async () => rejectInitializers[0](new Error('replayed setup')));
  expect(screen.getByText('Ready')).toBeInTheDocument();
  expect(log).toEqual(['setup', 'cleanup', 'setup']);
  unmount();
  expect(log).toEqual(['setup', 'cleanup', 'setup', 'cleanup']);
  await act(async () => rejectInitializers[1](new Error('unmounted setup')));
});

it('ignores a rejected changeProps promise after a newer props commit', async () => {
  type Props = { value: number };
  let rejectOldUpdate: (error: Error) => void;
  class TrackedController extends ApplicationController<{}, Props> {
    async changeProps({ value }: Props) {
      if (value === 1) {
        return new Promise<void>((_, reject) => {
          rejectOldUpdate = reject;
        });
      }
    }
  }
  const Scope = StartControllerScope(
    TrackedController,
    ApplicationView(() => (
      <output>{useController(TrackedController).props.value}</output>
    ))
  );
  const { rerender } = render(<Scope value={0} />);
  rerender(<Scope value={1} />);
  rerender(<Scope value={2} />);
  await act(async () => rejectOldUpdate(new Error('superseded props')));
  expect(screen.getByRole('status')).toHaveTextContent('2');
});

describe('controller dependencies', () => {
  it('replaces named cleanup without resolving anonymous or legacy entries', () => {
    const controller = new ApplicationController();
    const anonymous = jest.fn();
    const legacy = jest.fn();
    const previous = jest.fn(() => controller.resolveDependency('unknown'));
    const next = jest.fn();
    controller.addDependency(anonymous);
    controller.runOnDestroy.push(legacy);
    controller.addDependency('unknown', previous);
    controller.addDependency('unknown', next);

    expect(previous).toHaveBeenCalledTimes(1);
    expect(next).not.toHaveBeenCalled();
    controller.resolveDependency('unknown');
    controller.resolveDependency('unknown');
    expect(next).toHaveBeenCalledTimes(1);
    expect(anonymous).not.toHaveBeenCalled();
    expect(legacy).not.toHaveBeenCalled();
    controller.internalDestroy();
    expect(anonymous).toHaveBeenCalledTimes(1);
    expect(legacy).toHaveBeenCalledTimes(1);
    expect(previous).toHaveBeenCalledTimes(1);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('keeps the new cleanup when a replaced dependency throws', () => {
    const controller = new ApplicationController();
    const error = new Error('previous cleanup');
    const next = jest.fn();
    controller.addDependency('resource', () => {
      throw error;
    });
    expect(() => controller.addDependency('resource', next)).toThrow(error);
    expect(next).not.toHaveBeenCalled();
    controller.resolveDependency('resource');
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('keeps a reentrant replacement and disposes the superseded registration', () => {
    const controller = new ApplicationController();
    const newest = jest.fn();
    const superseded = jest.fn();
    controller.addDependency('resource', () =>
      controller.addDependency('resource', newest)
    );
    controller.addDependency('resource', superseded);
    expect(superseded).toHaveBeenCalledTimes(1);
    expect(newest).not.toHaveBeenCalled();
    controller.resolveDependency('resource');
    expect(newest).toHaveBeenCalledTimes(1);
  });

  it('resolves the whole snapshot once, even with reentrant resolution and a synchronous error', () => {
    const controller = new ApplicationController();
    const error = new Error('first cleanup');
    const next = jest.fn();
    const pending = jest.fn(() => new Promise<void>(() => {}));
    const asyncCleanup: DependencyCallback = pending;
    const first = jest.fn(() => {
      controller.resolveDependency('second');
      controller.resolveDependencies();
      controller.addDependency(next);
      throw error;
    });
    controller.addDependency(first);
    controller.addDependency('second', asyncCleanup);

    expect(() => controller.resolveDependencies()).toThrow(error);
    expect(first).toHaveBeenCalledTimes(1);
    expect(pending).toHaveBeenCalledTimes(1);
    expect(next).not.toHaveBeenCalled();
    expect(controller.resolveDependencies()).toBeUndefined();
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('drains cleanup after destroy throws and disposes late registrations', () => {
    const error = new Error('destroy');
    const duringDestroy = jest.fn();
    const legacy = jest.fn();
    const afterDestroy = jest.fn();
    class ResourceController extends ApplicationController {
      destroy = jest.fn(() => {
        this.addDependency(duringDestroy);
        expect(duringDestroy).toHaveBeenCalledTimes(1);
        throw error;
      });
    }
    const controller = new ResourceController();
    controller.internalInitialize(null, {});
    const first = jest.fn(() => {
      controller.internalDestroy();
      controller.runOnDestroy.push(legacy);
      throw new Error('dependency');
    });
    const last = jest.fn();
    controller.addDependency(first);
    controller.addDependency('last', last);

    expect(() => controller.internalDestroy()).toThrow(error);
    expect(controller.destroy).toHaveBeenCalledTimes(1);
    expect(first).toHaveBeenCalledTimes(1);
    expect(last).toHaveBeenCalledTimes(1);
    expect(legacy).toHaveBeenCalledTimes(1);
    expect(controller.initialized).toBe(false);
    controller.addDependency('late', afterDestroy);
    expect(afterDestroy).toHaveBeenCalledTimes(1);
    expect(controller.runOnDestroy).toHaveLength(0);
  });

  it('does not retain cleanup or run named observers on a prepared scope', () => {
    const controller = new ApplicationController();
    const cleanup = jest.fn();
    const callback = jest.fn(() => 'manual');
    controller.prepareForRender(null, {});
    controller.addDependency(cleanup);
    const runner = controller.observe('resource', callback);
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(callback).not.toHaveBeenCalled();
    expect(controller.runOnDestroy).toHaveLength(0);
    expect(runner()).toBe('manual');
  });

  it('cleans each StrictMode setup and immediately disposes registrations resumed after unmount', async () => {
    const cleanups: jest.Mock[] = [];
    const late = jest.fn();
    let resume: () => void;
    const pending = new Promise<void>(resolve => {
      resume = resolve;
    });
    class ResourceController extends ApplicationController {
      async initialize() {
        const cleanup = jest.fn();
        cleanups.push(cleanup);
        this.addDependency('resource', cleanup);
        await pending;
        this.addDependency('resource', late);
      }
    }
    const Scope = StartControllerScope(ResourceController, () => null);
    const { unmount } = render(
      <StrictMode>
        <Scope />
      </StrictMode>
    );
    expect(cleanups.map(cleanup => cleanup.mock.calls.length)).toEqual([1, 0]);
    unmount();
    expect(cleanups.map(cleanup => cleanup.mock.calls.length)).toEqual([1, 1]);
    await act(async () => resume());
    expect(late).toHaveBeenCalledTimes(2);
  });
});
