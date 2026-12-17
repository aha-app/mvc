import * as React from 'react';
import { createRoot } from 'react-dom/client';
import Counter from './counter';
import Text from './text';

export const App = () => {
  return (
    <div>
      <Counter />
      <Text />
    </div>
  );
};

createRoot(document.getElementById('root')!).render(<App />);
