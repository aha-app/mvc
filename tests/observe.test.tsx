import '@testing-library/jest-dom';
import { act, render, screen } from '@testing-library/react';
import React, { StrictMode, createRef } from 'react';
import {
  ApplicationController,
  ApplicationView,
  StartControllerScope,
  observable,
  observe,
  unobserve,
  useController,
} from '../src';

class CounterController extends ApplicationController<{ count: number }> {
  get initialState() {
    return { count: 0 };
  }

  storedCounter: number;
  destroy = jest.fn();

  async initialize() {
    this.observe(() => (this.storedCounter = this.state.count));
  }

  actionIncrement() {
    this.state.count += 1;
  }
}

const ControlledCounter = StartControllerScope(
  CounterController,
  ApplicationView(() => {
    const controller = useController(CounterController);
    return <output>{controller.state.count}</output>;
  })
);

describe('observe', () => {
  it('restarts controller reactions after StrictMode replay and stops them on unmount', async () => {
    const controllerRef = createRef<CounterController>();
    const { unmount } = render(
      <StrictMode>
        <ControlledCounter controllerRef={controllerRef} />
      </StrictMode>
    );
    const controller = controllerRef.current;

    expect(controller.destroy).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status')).toHaveTextContent('0');
    await act(async () => controller.actionIncrement());
    expect(screen.getByRole('status')).toHaveTextContent('1');
    expect(controller.storedCounter).toBe(1);
    unmount();
    expect(controller.destroy).toHaveBeenCalledTimes(2);
    controller.actionIncrement();
    expect(controller.storedCounter).toBe(1);
  });

  it('does not register an eager reaction when initialization resumes after unmount', async () => {
    let resume: () => void;
    const pending = new Promise<void>(resolve => {
      resume = resolve;
    });
    const state = observable({ count: 1 });
    const callback = jest.fn(function (increment = 0) {
      return state.count + (this?.offset ?? 0) + increment;
    });
    const scheduler = { add: jest.fn(), delete: jest.fn() };
    let reaction: typeof callback;
    class DeferredController extends ApplicationController {
      async initialize() {
        await pending;
        reaction = this.observe(callback, { scheduler });
      }
    }
    const Scope = StartControllerScope(DeferredController, () => null);
    const controllerRef = createRef<DeferredController>();
    const { unmount } = render(<Scope controllerRef={controllerRef} />);
    const controller = controllerRef.current;
    unmount();

    await act(async () => resume());
    expect(reaction).toBeDefined();
    expect(callback).not.toHaveBeenCalled();
    expect(controller.runOnDestroy).toHaveLength(0);
    state.count++;
    expect(scheduler.add).not.toHaveBeenCalled();

    expect(reaction.call({ offset: 3 }, 4)).toBe(9);
    unobserve(reaction);
    state.count++;
    expect(callback).toHaveBeenCalledTimes(1);
    expect(scheduler.add).not.toHaveBeenCalled();
    expect(scheduler.delete).not.toHaveBeenCalled();
  });

  it('keeps standalone registration and reinitialisation active', () => {
    const state = observable({ count: 0 });
    const callback = jest.fn(() => state.count);
    class StandaloneController extends ApplicationController {
      async initialize() {
        this.observe(callback);
      }
    }
    const controller = new StandaloneController();
    controller.observe(callback);
    expect(callback).toHaveBeenCalledTimes(1);
    controller.internalDestroy();
    state.count++;
    expect(callback).toHaveBeenCalledTimes(1);
    controller.internalInitialize(null, {});
    expect(callback).toHaveBeenCalledTimes(2);
    state.count++;
    expect(callback).toHaveBeenCalledTimes(3);
    controller.internalDestroy();
  });

  it('stops eager registration if the callback destroys the controller', () => {
    const state = observable({ count: 0 });
    const controller = new ApplicationController();
    const callback = jest.fn(() => {
      controller.internalDestroy();
      return state.count;
    });
    const reaction = controller.observe(callback);
    state.count++;
    expect(callback).toHaveBeenCalledTimes(1);
    expect(controller.runOnDestroy).toHaveLength(0);
    expect(reaction()).toBe(1);
  });

  it('stops a named reaction and removes its queued job before running its replacement', () => {
    const controller = new ApplicationController();
    const state = observable({ count: 0 });
    const pending = new Set<() => void>();
    const previous = jest.fn(() => state.count);
    const oldRunner = controller.observe('', previous, { scheduler: pending });
    state.count++;
    expect(pending.has(oldRunner)).toBe(true);

    const current = jest.fn(() => {
      expect(pending.has(oldRunner)).toBe(false);
      return state.count;
    });
    const newRunner = controller.observe('', current);
    expect(current).toHaveBeenCalledTimes(1);
    state.count++;
    expect(current).toHaveBeenCalledTimes(2);
    expect(previous).toHaveBeenCalledTimes(1);
    expect(oldRunner()).toBe(2);
    expect(pending.size).toBe(0);

    controller.addDependency('', () => {});
    state.count++;
    expect(current).toHaveBeenCalledTimes(2);
    expect(newRunner()).toBe(3);
    controller.internalDestroy();
  });

  it('passes named lazy options through and preserves the runner signature after resolution', () => {
    const controller = new ApplicationController();
    const state = observable({ count: 1 });
    const callback = jest.fn(function (increment = 0) {
      return state.count + this.offset + increment;
    });
    const scheduler = new Set<() => void>();
    const reaction = controller.observe('read', callback, {
      lazy: true,
      scheduler,
    });
    const context = { offset: 2, reaction };
    expect(callback).not.toHaveBeenCalled();
    expect(context.reaction(3)).toBe(6);
    state.count++;
    expect(scheduler.has(reaction)).toBe(true);
    controller.resolveDependency('read');
    expect(scheduler.size).toBe(0);
    expect(context.reaction(4)).toBe(8);
    state.count++;
    expect(scheduler.size).toBe(0);
  });

  it('stops a named reaction resolved from its own eager callback', () => {
    const controller = new ApplicationController();
    const state = observable({ count: 0 });
    const callback = jest.fn(() => {
      controller.resolveDependency('read');
      return state.count;
    });
    const reaction = controller.observe('read', callback);
    state.count++;
    expect(callback).toHaveBeenCalledTimes(1);
    expect(controller.runOnDestroy).toHaveLength(0);
    expect(reaction()).toBe(1);
  });

  it('supports lazy reactions, manual calls, and scheduler callbacks', () => {
    const state = observable({ count: 1 });
    const scheduler = jest.fn();
    const read = jest.fn(function (increment = 0) {
      return state.count + this.offset + increment;
    });
    const reaction = observe(read, { lazy: true, scheduler });
    const context = { offset: 2, reaction };

    state.count = 2;
    expect(read).not.toHaveBeenCalled();
    expect(context.reaction(3)).toBe(7);
    state.count = 3;
    expect(scheduler).toHaveBeenCalledWith(reaction);
    expect(read).toHaveBeenCalledTimes(1);
    expect(context.reaction()).toBe(5);

    unobserve(reaction);
    unobserve(reaction);
    state.count = 4;
    expect(scheduler).toHaveBeenCalledTimes(1);
    expect(context.reaction(1)).toBe(7);
    state.count = 5;
    expect(scheduler).toHaveBeenCalledTimes(1);
  });

  it('lets object schedulers remove queued reactions on cleanup', () => {
    const state = observable({ count: 0 });
    const pending = new Set<() => void>();
    const read = jest.fn(() => state.count);
    const reaction = observe(read, { scheduler: pending });

    expect(read).toHaveBeenCalledTimes(1);
    state.count++;
    expect(pending.has(reaction)).toBe(true);
    unobserve(reaction);
    expect(pending.size).toBe(0);
    state.count++;
    expect(pending.size).toBe(0);
    expect(read).toHaveBeenCalledTimes(1);
  });
});
