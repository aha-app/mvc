import '@testing-library/jest-dom';
import { act, fireEvent, render } from '@testing-library/react';
import React, { StrictMode, useState } from 'react';
// @ts-ignore
import { store } from '@aha-app/react-easy-state';
import {
  ApplicationController,
  ApplicationView,
  StartControllerScope,
  useController,
} from '../src';

describe('ApplicationView', () => {
  it('re-renders only when state it read changes', async () => {
    const state = store({ shown: 0, hidden: 0 });
    let renders = 0;
    const View = ApplicationView(() => {
      renders++;
      return <p>{state.shown}</p>;
    });
    const { container } = render(<View />);

    await act(async () => {
      state.hidden++;
    });
    expect(renders).toBe(1);

    await act(async () => {
      state.shown++;
      state.shown++;
    });
    expect(container).toHaveTextContent('2');
    expect(renders).toBe(2);
  });

  it('keeps updating under StrictMode', async () => {
    const state = store({ count: 0 });
    const View = ApplicationView(() => <p>{state.count}</p>);
    const { container } = render(
      <StrictMode>
        <View />
      </StrictMode>
    );

    await act(async () => {
      state.count = 1;
    });
    expect(container).toHaveTextContent('1');
  });

  it('updates the DOM inside a synchronous fireEvent', () => {
    const state = store({ count: 0 });
    const View = ApplicationView(() => (
      <button onClick={() => state.count++}>{state.count}</button>
    ));
    const { container } = render(<View />);

    fireEvent.click(container.querySelector('button')!);
    expect(container).toHaveTextContent('1');
  });

  it('picks up controller props written during render without warnings', async () => {
    class LabelController extends ApplicationController<
      {},
      { label: string }
    > {}
    const Label = ApplicationView(() => {
      const controller = useController(LabelController);
      return <p>{controller.props.label}</p>;
    });
    const Scoped: any = StartControllerScope(LabelController as any, () => (
      <Label />
    ));
    let setLabel: (label: string) => void;
    const App = () => {
      const [label, set] = useState('a');
      setLabel = set;
      return <Scoped label={label} />;
    };
    const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
    const { container } = render(<App />);

    await act(async () => setLabel('b'));
    expect(container).toHaveTextContent('b');
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it('keeps a store() created inside a view across re-renders', async () => {
    let created = 0;
    let renders = 0;
    const View = ApplicationView(() => {
      renders++;
      // Inside a view, react-easy-state's store() acts as a hook (useMemo),
      // so its initializer runs once per component instance, not per render.
      const local = store(() => {
        created++;
        return { clicks: 0 };
      });
      return <button onClick={() => local.clicks++}>{local.clicks}</button>;
    });
    const { container } = render(<View />);
    const button = container.querySelector('button')!;

    fireEvent.click(button);
    fireEvent.click(button);
    expect(container).toHaveTextContent('2');
    expect(renders).toBe(3);
    expect(created).toBe(1);
  });

  it('stops re-rendering after unmount', async () => {
    const state = store({ count: 0 });
    let renders = 0;
    const View = ApplicationView(() => {
      renders++;
      return <p>{state.count}</p>;
    });
    const { unmount } = render(<View />);
    unmount();

    await act(async () => {
      state.count++;
    });
    expect(renders).toBe(1);
  });

  it('still wraps class components', async () => {
    const state = store({ count: 0 });
    class Counter extends React.Component {
      render() {
        return <p>{state.count}</p>;
      }
    }
    const View = ApplicationView(Counter);
    const { container } = render(<View />);

    await act(async () => {
      state.count = 1;
    });
    expect(container).toHaveTextContent('1');
  });

  it('keeps updating after an event listener throws', async () => {
    const state = store({ count: 0 });
    const View = ApplicationView(() => <p>{state.count}</p>);
    const { container } = render(<View />);
    const target = document.createElement('div');
    target.addEventListener('ping', () => {
      state.count = 1;
      throw new Error('listener failed');
    });
    const swallow = (event: ErrorEvent) => event.preventDefault();
    window.addEventListener('error', swallow);
    const errors = jest.spyOn(console, 'error').mockImplementation(() => {});

    await act(async () => {
      target.dispatchEvent(new Event('ping'));
    });
    expect(container).toHaveTextContent('1');

    window.removeEventListener('error', swallow);
    errors.mockRestore();
  });
});
