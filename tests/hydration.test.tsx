import React from 'react';
import { act } from '@testing-library/react';
import { hydrateRoot, type Root } from 'react-dom/client';
import {
  createScopedCounter,
  scopedCounterMarkup,
} from './scopedCounterFixture';

it('hydrates the server markup in place, tracks live updates, and detaches subscriptions', async () => {
  const {
    Scope,
    initialize,
    changeProps,
    destroy,
    reaction,
    renderedControllers,
  } = createScopedCounter();
  const markup = scopedCounterMarkup('Hydrated');
  const container = document.createElement('div');
  container.innerHTML = markup;
  document.body.append(container);
  const button = container.querySelector('button');
  const onRecoverableError = jest.fn();
  const consoleError = jest.spyOn(console, 'error');
  const controllerRef = jest.fn();
  let root: Root | undefined;
  try {
    await act(async () => {
      root = hydrateRoot(
        container,
        <Scope label='Hydrated' controllerRef={controllerRef} />,
        { onRecoverableError }
      );
    });
    expect(container.innerHTML).toBe(markup);
    expect(container.querySelector('button')).toBe(button);
    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(consoleError).not.toHaveBeenCalled();
    expect(initialize).toHaveBeenCalledTimes(1);
    expect(changeProps).not.toHaveBeenCalled();
    expect(controllerRef).toHaveBeenCalledTimes(1);
    expect(reaction.mock.calls).toEqual([[0]]);
    const [controller] = renderedControllers;
    expect(controllerRef).toHaveBeenCalledWith(controller);

    await act(async () => button.click());
    expect(container.querySelector('output').textContent).toBe('1');
    expect(button.dataset.count).toBe('1');
    expect(reaction.mock.calls).toEqual([[0], [1]]);
    await act(async () => root.unmount());
    root = undefined;
    expect(destroy).toHaveBeenCalledTimes(1);

    const queued = jest.spyOn(globalThis, 'queueMicrotask');
    try {
      controller.actionIncrement();
      expect(queued).not.toHaveBeenCalled();
      expect(reaction).toHaveBeenCalledTimes(2);
    } finally {
      queued.mockRestore();
    }
  } finally {
    if (root) await act(async () => root.unmount());
    consoleError.mockRestore();
    container.remove();
  }
});
