import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement, lazy } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { lazyView } from '../src/utils/lazyView.tsx';

test('a view that is already loaded is shown without a loading screen', async () => {
  const Hello = ({ name }: { name: string }) => createElement('p', null, 'Hello ', name);
  const { View, load } = lazyView(async () => Hello);
  await load();
  assert.equal(renderToStaticMarkup(createElement(View, { name: 'Alta' })), '<p>Hello Alta</p>');
  // `lazy` alone waits, even for code that is there.
  const Later = lazy(async () => ({ default: Hello }));
  assert.throws(() => renderToStaticMarkup(createElement(Later, { name: 'Alta' })));
});
