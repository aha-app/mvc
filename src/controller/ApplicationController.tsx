import React, {
  ComponentProps,
  Ref,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ComponentType, FC, ReactNode } from 'react';
import Debug from 'debug';
import { randomId } from '../utils/randomId';
import { cloneDeep } from 'lodash';
import { observable, observe, unobserve } from '../reactivity';

const debug = Debug('framework:controller');

class ControllerNoActionError extends Error {}

export type GenericApplicationController = ApplicationController<any, any, any>;
interface Constructor<C extends ApplicationController> {
  new (...args: any[]): C;
}

type ApplicationControllerConstructor<P> = {
  new (): { initialize(props: P): Promise<void> };
};
type GetControllerConstructor<T> = { new (): T };

type GetControllerProps<T extends ApplicationControllerConstructor<any>> =
  T extends ApplicationControllerConstructor<infer P> ? P : never;

/**
 * General rules to follow for using controllers:
 *
 * 1. Any data that should trigger React re-rendering should be stored in
 *    the `state` object.
 * 2. After adding data to `state` get a new reference to it, via the `state`
 *    object before using it again. This ensures that the new access or mutation
 *    is tracked.
 * 3. The `state` object, and any content within it, must only be mutated
 *    inside an `action...` function.
 * 4. Action functions can be called from anywhere, including event handlers,
 *    callbacks, after `await`, render methods, and from within other action
 *    functions.
 *
 */
class ApplicationController<
  State extends {} = {},
  Props extends {} = {},
  Parent extends ApplicationController<any, any, any> = any,
> {
  id: string;
  initialized: boolean;
  parent: Parent;
  state: State;
  proxiedThis: any;
  _debug = Debug(`controller:${this.constructor.name}`);
  runOnDestroy: Array<() => void>;

  public readonly props: Readonly<Props>;

  constructor() {
    this.id = randomId();
    this.initialized = false;
    this.parent = null;
    this.state = undefined;
    this.runOnDestroy = [];

    this.proxiedThis = new Proxy(this, {
      // Traverse up through the controller hierarchy and find one that responds
      // to the specified action.
      get(targetController, prop, receiver) {
        if (typeof prop === 'string' && prop.startsWith('action')) {
          let currentController:
            | ApplicationController<State, Props, Parent>
            | Parent = targetController;
          let currentProxy = receiver;
          do {
            if (prop in currentController) {
              // We need to change this when the method is invoked, so rewrite
              // the function.
              return function (...args) {
                return currentController[prop](...args);
              };
            }
            // Look further up the hierarchy.
            currentController = currentController.parent;
            currentProxy = currentProxy.parent;
          } while (currentController);

          throw new ControllerNoActionError(
            `Unable to find an action ${prop} on ${targetController.constructor.name}`
          );
        } else {
          return Reflect.get(targetController, prop, receiver);
        }
      },
      has(targetController, prop) {
        if (typeof prop === 'string' && prop.startsWith('action')) {
          return !!targetController.findController(
            controller => prop in controller
          );
        } else {
          return Reflect.has(targetController, prop);
        }
      },
    });

    return this.proxiedThis;
  }

  /**
   * Controllers can override this method to initialize on commit with the
   * original props passed to the controller wrapped component. The first
   * render uses initialState, before this method runs.
   *
   * @abstract
   */
  async initialize(props: Props): Promise<void> {}

  /**
   * Internal initializer function
   *
   * @hidden
   */
  internalInitialize(parentController: Parent, initialArgs: Props) {
    if (!this.initialized) {
      this.prepareInitialState(parentController, initialArgs);
      return this.initializePreparedState(initialArgs);
    }
    return this.updateProps(initialArgs);
  }

  private prepared = false;
  private observerLifecycle: symbol | null = Symbol();

  /** @internal */
  prepareForRender(parentController: Parent, initialArgs: Props) {
    if (this.prepared) return;
    this.observerLifecycle = null;
    this.prepareInitialState(parentController, initialArgs);
  }

  private prepareInitialState(parentController: Parent, initialArgs: Props) {
    this.parent = parentController;
    // @ts-ignore The controller owns the readonly props object.
    this.props = observable({ ...initialArgs });
    this.state = observable(cloneDeep(this.initialState));
    this.prepared = true;
  }

  /** @internal */
  initializePreparedState(initialArgs: Props) {
    debug(
      `Initializing ${this.constructor.name}${
        this.parent ? ' > ' + this.parent.constructor.name : ''
      }`
    );
    const lifecycle = (this.observerLifecycle = Symbol());
    const result = this.initialize?.(initialArgs);
    if (this.observerLifecycle === lifecycle) this.initialized = true;
    return result;
  }

  private updateProps(newProps: Props) {
    const oldProps = { ...this.props };
    Object.keys(newProps).forEach(key => {
      if (this.props[key] !== newProps[key]) this.props[key] = newProps[key];
    });
    return this.changeProps(newProps, oldProps);
  }

  /**
   * Controllers can override this method to cleanup when removed
   */
  destroy() {}

  /**
   * Creates the initial state of the controller. Keep this pure so it can run
   * during server rendering or a client render that never commits.
   */
  get initialState(): State {
    if ('initialState' in this.constructor) {
      return this.constructor.initialState as State;
    }

    return {} as State;
  }

  /**
   * Internal destroy function. Do not override
   * @private
   */
  internalDestroy() {
    this.observerLifecycle = null;
    try {
      this.destroy();
    } finally {
      this.initialized = false;
      this.runOnDestroy.splice(0).forEach(fn => fn());
    }
  }

  /**
   * Finds a controller in this controller's hierarchy that matches a finder.
   */
  findController(
    finder: (controller: ApplicationController) => boolean
  ): ApplicationController | undefined {
    let controller: ApplicationController = this;

    do {
      if (finder(controller)) {
        return controller;
      }

      // Look further up the hierarchy.
      controller = controller.parent;
    } while (controller);
  }

  findControllerInstance<T extends ApplicationController>(
    controllerClass: GetControllerConstructor<T>
  ): T | undefined {
    return this.findController(
      _controller => _controller instanceof controllerClass
    ) as T | undefined;
  }

  /**
   * Force a record to be an observed instance that will
   * trigger observers on the controller state.
   *
   * You need this if you're using `.save()` to create a
   * record and want the updated record to trigger state updates.
   *
   * @deprecated just use observable() directly, no need for _tempObservable.
   */
  observable<T>(obj: T): T {
    // @ts-ignore
    this.state._tempObservable = obj;
    // @ts-ignore
    return this.state._tempObservable;
  }

  /**
   * Observe a given function and run it whenever the observables it accesses
   * change.
   *
   * This is a wrapper around observe that automatically cleans up when the
   * controller is destroyed. While a scope is only prepared, or after
   * destruction, this returns a manual-only runner without calling the function.
   */
  observe<Reaction extends Function>(
    func: Reaction,
    options?: Parameters<typeof observe>[1]
  ): Reaction {
    const lifecycle = this.observerLifecycle;
    if (!lifecycle) {
      return function (this: unknown, ...args: unknown[]) {
        return func.apply(this, args);
      } as unknown as Reaction;
    }

    const reaction = observe(func, options);
    // An eager callback can itself destroy the controller.
    if (this.observerLifecycle === lifecycle) {
      this.runOnDestroy.push(() => unobserve(reaction));
    } else {
      unobserve(reaction);
    }
    return reaction;
  }

  /**
   * Override in controller class to respond to changes in props
   *
   * @abstract
   */
  changeProps(newProps: Props, oldProps: Props) {}

  /**
   * Partially set state
   */
  setState(newState: Partial<State>) {
    Object.keys(newState).forEach(key => {
      this.state[key] = newState[key];
    });
  }

  /**
   * Extends instances of this controller with the properties defined in
   * `mixin`. Will overwrite any existing properties of the same name.
   */
  static extend(mixin) {
    Object.keys(mixin).forEach(key => {
      const descriptor = Object.getOwnPropertyDescriptor(mixin, key);
      Object.defineProperty(this.prototype, key, descriptor);
    });
  }

  /**
   * Output to debugger with the controller name. Set localStorage.debug to
   * 'controller:*' or 'controller:MyController' to see debug output.
   *
   * @param args messages to log
   */
  debug(formatter: any, ...args: any[]) {
    this._debug(formatter, ...args);
  }
}

/**
 * Wrap a root React component using a new instance of a
 * controller. The controller will receive any props passed to the
 * component in its `initialize` method.
 *
 * When wrapped, any child component can use the `useController` hook
 * to receive the controller instance of its closest ancestor with a
 * ControllerScope.
 *
 * Example:
 *   export default StartControllerScope(WorkflowBoardController, WorkflowBoard);
 *
 * Inside a child component:
 *   const controller = useController();
 *
 * A reference to the controller can be retrieved from the component by
 * passing the `controllerRef` prop a value returned by `useRef()`.
 *
 * Example:
 *
 *   const whiteboardController = useRef();
 *   <Whiteboard controllerRef={whiteboardController} />
 *   ...
 *   whiteboardController.current.actionPanIntoView();
 */
function StartControllerScope<
  T extends ApplicationControllerConstructor<any>,
  C extends ComponentType<any>,
>(
  ControllerClass: T,
  ControlledComponent: C
): ComponentType<
  GetControllerProps<T> & {
    controllerRef?: Ref<InstanceType<T>>;
  } & ComponentProps<C>
> {
  // Use React.memo here so if props don't change then we don't re-render and
  // allocate a new controller instance.
  return React.memo((controllerInitialArgs: any) => {
    const [controller] = useState(() => new ControllerClass());

    return (
      <Controller
        controller={controller as any}
        controllerInitialArgs={controllerInitialArgs}
        controllerRef={controllerInitialArgs.controllerRef}
        key={(controller as any).id}
      >
        <ControlledComponent {...controllerInitialArgs} />
      </Controller>
    );
  });
}

export const ControllerContext = React.createContext(null);

const ControllerSetupContext = React.createContext<{
  controller: ApplicationController<any, any, any>;
  setup(): boolean;
} | null>(null);

/**
 * A component that initializes a controller instance and wraps its
 * child with a context containing that instance.
 */
function Controller<Props = {}>({
  children,
  controller,
  controllerInitialArgs,
  controllerRef,
}: {
  children: ReactNode;
  controller: ApplicationController<any, Props, any>;
  controllerInitialArgs: Props;
  controllerRef?: Ref<ApplicationController<any, Props, any>>;
}) {
  const parentController = useContext(ControllerContext);
  const parentSetup = useContext(ControllerSetupContext);
  const committedArgs = useRef<Props>();
  const [failure, setFailure] = useState<{ error: unknown }>();

  controller.prepareForRender(parentController, controllerInitialArgs);

  function reportFailure(result: Promise<void> | void) {
    let current = true;
    if (result) {
      Promise.resolve(result).catch(error => {
        if (current) setFailure({ error });
      });
    }
    return () => {
      current = false;
    };
  }

  const lifecycle = useMemo(() => {
    let ignoreFailure: (() => void) | undefined;
    let setupFailed = false;
    return {
      controller,
      setup() {
        if (ignoreFailure) return true;
        if (setupFailed) return false;
        // Passive effects run child first, but controller setup runs parent first.
        if (
          parentSetup &&
          parentSetup.controller === parentController &&
          !parentSetup.setup()
        ) {
          return false;
        }
        try {
          const result = controller.initialized
            ? controller.internalInitialize(
                parentController,
                controllerInitialArgs
              )
            : controller.initializePreparedState(controllerInitialArgs);
          ignoreFailure = reportFailure(result);
          committedArgs.current = controllerInitialArgs;
          return true;
        } catch (error) {
          setupFailed = true;
          controller.internalDestroy();
          throw error;
        }
      },
      cleanup() {
        if (!ignoreFailure) return;
        ignoreFailure();
        ignoreFailure = undefined;
        debug('Destroying controller');
        controller.internalDestroy();
      },
    };
  }, [controller]);

  useEffect(() => {
    lifecycle.setup();
    return lifecycle.cleanup;
  }, [lifecycle]);

  useEffect(() => {
    if (
      !controller.initialized ||
      committedArgs.current === controllerInitialArgs
    )
      return;
    committedArgs.current = controllerInitialArgs;
    return reportFailure(
      controller.internalInitialize(parentController, controllerInitialArgs)
    );
  }, [controller, controllerInitialArgs]);

  useEffect(() => {
    if (!controller.initialized) return;
    if (typeof controllerRef === 'function') {
      controllerRef(controller);
    } else if (controllerRef && 'current' in controllerRef) {
      (controllerRef as React.MutableRefObject<typeof controller>).current =
        controller;
    } else if (controllerRef) {
      throw new Error(
        'The controllerRef prop must be passed the value provided by useRef() or useCallback().'
      );
    }
  }, [controller, controllerRef]);

  if (failure) throw failure.error;

  return (
    <ControllerContext.Provider value={controller}>
      <ControllerSetupContext.Provider value={lifecycle}>
        {children}
      </ControllerSetupContext.Provider>
    </ControllerContext.Provider>
  );
}

/**
 * Associate a controller with existing components. Useful if the same controller
 * needs to live longer than its direct parent in the component hierarchy.
 */
const ControlledComponent: FC<{
  controller: ApplicationController<any, any, any>;
  children?: ReactNode;
}> = ({ children, controller }) => {
  return (
    <ControllerContext.Provider value={controller}>
      {children}
    </ControllerContext.Provider>
  );
};

/**
 * Returns the controller instance created by the closest
 * ControllerContext.
 */
function useController<T extends ApplicationController>(
  controllerClass: GetControllerConstructor<T> | undefined = undefined
): T {
  let controller = useContext(ControllerContext);

  // If a controller class constructor argument is given then traverse up the
  // tree until the appropriate controller type is found
  if (controllerClass) {
    controller = controller.findControllerInstance(controllerClass);
  }

  const statefulController: T = controller;
  return statefulController;
}

export {
  ApplicationController,
  StartControllerScope,
  Controller,
  ControlledComponent,
  useController,
};
