/** @jest-environment node */

import React from 'react';
import { renderToString } from 'react-dom/server';
import {
  createScopedCounter,
  scopedCounterMarkup,
} from './scopedCounterFixture';

it('renders deterministic isolated scopes on the server without effects or subscriptions', () => {
  const {
    Scope,
    initialize,
    changeProps,
    destroy,
    reaction,
    renderedControllers,
  } = createScopedCounter();
  const controllerRef = jest.fn();
  const consoleError = jest.spyOn(console, 'error');
  const queued = jest.spyOn(globalThis, 'queueMicrotask');
  try {
    expect(
      renderToString(<Scope label='Hydrated' controllerRef={controllerRef} />)
    ).toBe(scopedCounterMarkup('Hydrated'));
    const [first] = renderedControllers;
    first.actionIncrement();

    expect(
      renderToString(<Scope label='Second' controllerRef={controllerRef} />)
    ).toBe(scopedCounterMarkup('Second'));
    const [, second] = renderedControllers;
    expect(second).not.toBe(first);
    expect(second.state.counter).not.toBe(first.state.counter);
    expect(first.state.counter.count).toBe(1);
    expect(second.state.counter.count).toBe(0);

    expect(initialize).not.toHaveBeenCalled();
    expect(changeProps).not.toHaveBeenCalled();
    expect(destroy).not.toHaveBeenCalled();
    expect(reaction).not.toHaveBeenCalled();
    expect(controllerRef).not.toHaveBeenCalled();
    expect(queued).not.toHaveBeenCalled();
    expect(consoleError).not.toHaveBeenCalled();
  } finally {
    queued.mockRestore();
    consoleError.mockRestore();
  }
});
