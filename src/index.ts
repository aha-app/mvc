import {
  ApplicationController,
  StartControllerScope,
  ControlledComponent,
  useController,
} from './controller/ApplicationController';
import { ApplicationView } from './ApplicationView';
import { raw, observable, observe, unobserve } from './reactivity';
import { randomId } from './utils/randomId';

// Export our public API.
export type { DependencyCallback } from './controller/ApplicationController';
export default ApplicationController;
export {
  // Controller
  ApplicationController,
  StartControllerScope,
  ControlledComponent,
  useController,
  // View
  ApplicationView,
  // observer.
  raw,
  observable,
  observe,
  unobserve,
  // utils
  randomId,
};
