import '@testing-library/jest-dom';
import { act, render } from '@testing-library/react';
import React from 'react';
import * as ReactDOM from 'react-dom';
// @ts-ignore
import { store } from '@aha-app/react-easy-state';
import { ApplicationView } from '../src';

describe.each([
  ['createRoot', false],
  ['ReactDOM.render', true],
])('ApplicationView in an event listener (%s)', (_name, legacyRoot) => {
  let errors: jest.SpyInstance;
  beforeEach(() => {
    // ReactDOM.render logs a deprecation notice in React 18.
    errors = jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => errors.mockRestore());

  it('renders once for several writes in one listener', async () => {
    const state = store({ a: 0, b: 0 });
    let renders = 0;
    const View = ApplicationView(() => {
      renders++;
      return (
        <p>
          {state.a}/{state.b}
        </p>
      );
    });
    const { container } = render(<View />, { legacyRoot });
    const target = document.createElement('div');
    target.addEventListener('ping', () => {
      state.a++;
      state.b++;
      state.a++;
    });

    await act(async () => {
      target.dispatchEvent(new Event('ping'));
    });
    expect(container).toHaveTextContent('2/1');
    expect(renders).toBe(2);
  });

  it('notifies React before the listener returns', async () => {
    const state = store({ count: 0 });
    const View = ApplicationView(() => <p>{state.count}</p>);
    const { container } = render(<View />, { legacyRoot });
    const target = document.createElement('div');
    const nested = document.createElement('div');
    nested.addEventListener('pong', () => {});
    let textInListener: string | null = null;
    target.addEventListener('ping', () => {
      // A listener that runs inside this one must not end the outer one.
      nested.dispatchEvent(new Event('pong'));
      state.count++;
      // React flushes pending updates like this before it restores a
      // controlled input, so the update must already be scheduled.
      ReactDOM.flushSync(() => {});
      textInListener = container.textContent;
    });

    await act(async () => {
      target.dispatchEvent(new Event('ping'));
    });
    expect(textInListener).toBe('1');
  });
});
