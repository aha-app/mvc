import React from 'react';
import {
  ApplicationController,
  ApplicationView,
  StartControllerScope,
  useController,
} from '../src';

export function createScopedCounter() {
  const initialize = jest.fn();
  const changeProps = jest.fn();
  const destroy = jest.fn();
  const reaction = jest.fn();
  const renderedControllers = new Set<Counter>();
  const initialState = { counter: { count: 0 } };

  class Counter extends ApplicationController<
    typeof initialState,
    { label: string }
  > {
    get initialState() {
      return initialState;
    }

    async initialize(_props: { label: string }) {
      initialize();
      this.observe(() => reaction(this.state.counter.count));
    }

    changeProps = changeProps;
    destroy = destroy;

    actionIncrement() {
      this.state.counter.count++;
    }
  }

  class Label extends ApplicationController<
    { text: string },
    { suffix: string },
    Counter
  > {
    get initialState() {
      return { text: `${this.parent.props.label} ${this.props.suffix}` };
    }
  }

  const Count = ApplicationView(
    class Count extends React.Component<{ counter: { count: number } }> {
      render() {
        return <output>{this.props.counter.count}</output>;
      }
    }
  );
  const Nested = StartControllerScope(
    Label,
    ApplicationView(() => {
      const counter = useController(Counter);
      renderedControllers.add(counter);
      return (
        <button
          data-count={counter.state.counter.count}
          onClick={() => counter.actionIncrement()}
        >
          {useController(Label).state.text}
          <Count counter={counter.state.counter} />
        </button>
      );
    })
  );
  const Scope = StartControllerScope(Counter, () => <Nested suffix='visits' />);
  return {
    Scope,
    initialize,
    changeProps,
    destroy,
    reaction,
    renderedControllers,
  };
}

export function scopedCounterMarkup(label: string) {
  return `<button data-count="0">${label} visits<output>0</output></button>`;
}
