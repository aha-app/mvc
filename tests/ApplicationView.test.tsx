import '@testing-library/jest-dom';
import { act, render, screen } from '@testing-library/react';
import React, {
  PureComponent,
  StrictMode,
  Suspense,
  createRef,
  useState,
} from 'react';
import { ApplicationView, observable, raw } from '../src';

describe('ApplicationView', () => {
  it('tracks only the properties read by the current render and batches writes', async () => {
    const model = observable({ first: 0, second: 0 });
    const renderView = jest.fn(({ useFirst }: { useFirst: boolean }) => {
      const [label] = useState('Value');
      return (
        <p>
          {label}: {useFirst ? model.first : model.second}
        </p>
      );
    });
    const View = ApplicationView(renderView);
    const { rerender } = render(<View useFirst />);

    await act(async () => {
      model.second++;
    });
    expect(renderView).toHaveBeenCalledTimes(1);

    await act(async () => {
      model.first++;
      model.first++;
    });
    expect(screen.getByText('Value: 2')).toBeInTheDocument();
    expect(renderView).toHaveBeenCalledTimes(2);

    rerender(<View useFirst={false} />);
    await act(async () => {
      model.first++;
    });
    expect(screen.getByText('Value: 1')).toBeInTheDocument();
    expect(renderView).toHaveBeenCalledTimes(3);
    await act(async () => {
      model.second += 3;
    });
    expect(screen.getByText('Value: 4')).toBeInTheDocument();
    expect(renderView).toHaveBeenCalledTimes(4);
  });

  it('tracks through StrictMode replay and detaches effects on unmount', async () => {
    const model = observable({ value: 0 });
    const View = ApplicationView(() => <p>Value: {model.value}</p>);
    const { unmount } = render(
      <StrictMode>
        <View />
      </StrictMode>
    );
    await act(async () => {
      model.value++;
    });
    expect(screen.getByText('Value: 1')).toBeInTheDocument();
    unmount();

    const queued = jest.spyOn(globalThis, 'queueMicrotask');
    try {
      model.value++;
      expect(queued).not.toHaveBeenCalled();
    } finally {
      queued.mockRestore();
    }
  });

  it('detaches subscriptions from a render that suspends before mounting', async () => {
    const model = observable({ value: 0 });
    const pending = new Promise(() => {});
    const View = ApplicationView(() => {
      if (model.value === 0) throw pending;
      return <p>Ready</p>;
    });
    render(
      <Suspense fallback={<p>Loading</p>}>
        <View />
      </Suspense>
    );
    expect(screen.getByText('Loading')).toBeInTheDocument();

    const queued = jest.spyOn(globalThis, 'queueMicrotask');
    try {
      model.value++;
      expect(queued).not.toHaveBeenCalled();
    } finally {
      queued.mockRestore();
    }
  });

  it('preserves class refs, lifecycle methods and reactivity for class models', async () => {
    class Counter {
      attributes = { count: 0 };
      get count() {
        return this.attributes.count;
      }
      set count(value: number) {
        this.attributes.count = value;
      }
    }

    const source = new Counter();
    const counters = observable(new Map([['counter', source]]));
    const counter = counters.get('counter');
    expect(counter).toBeInstanceOf(Counter);
    expect(raw(counter)).toBe(source);
    expect(observable(counter)).toBe(counter);

    const didMount = jest.fn();
    const willUnmount = jest.fn();
    class CounterView extends PureComponent {
      static label = 'Counter';
      componentDidMount = didMount;
      componentWillUnmount = willUnmount;
      render() {
        return <output>{counter.count}</output>;
      }
    }
    const View = ApplicationView(CounterView);
    const ref = createRef<CounterView>();
    const { unmount } = render(<View ref={ref} />);
    expect(ref.current).toBeInstanceOf(CounterView);
    expect(View.label).toBe('Counter');
    expect(didMount).toHaveBeenCalledTimes(1);
    await act(async () => {
      counter.count = 2;
    });
    expect(screen.getByRole('status')).toHaveTextContent('2');
    unmount();
    expect(willUnmount).toHaveBeenCalledTimes(1);
  });
});
