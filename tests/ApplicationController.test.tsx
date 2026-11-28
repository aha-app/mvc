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
