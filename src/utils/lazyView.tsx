import { lazy, useState, type ComponentType } from 'react';

/**
 * A view whose code is loaded when it is first needed, or earlier with `load`. Once loaded it is shown at once.
 * `lazy` alone would show the loading screen first, and React keeps that for at least 300 ms, during which the
 * view cannot ask for its data.
 */
export function lazyView<P extends object>(loadComponent: () => Promise<ComponentType<P>>) {
  let loaded: ComponentType<P> | null = null;
  const load = () => loadComponent().then((component) => (loaded = component));
  const Later = lazy(() => load().then((component) => ({ default: component })));
  function View(props: P) {
    // Kept for as long as the view is open. A change in between would mount it again.
    const [Component] = useState<ComponentType<P>>(() => loaded ?? Later);
    return <Component {...props} />;
  }
  return { View, load };
}
