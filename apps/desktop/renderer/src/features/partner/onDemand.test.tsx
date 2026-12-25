import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { onDemand } from './onDemand.js';

const Words = ({ words }: { readonly words: string }): JSX.Element => <p>{words}</p>;

test('a part keeps its place until it is there, and is only asked for once', async () => {
  let asked = 0;
  const Part = onDemand(
    async () => {
      asked += 1;
      return Words;
    },
    <i />,
  );
  assert.equal(renderToStaticMarkup(<Part words="a" />), '<i></i>');
  assert.equal(asked, 0);
  await Promise.all([Part.bring(), Part.bring()]);
  assert.equal(asked, 1);
  assert.equal(renderToStaticMarkup(<Part words="b" />), '<p>b</p>');
});

test('a part that cannot be read says so, and takes nothing else with it', async (t) => {
  const said = t.mock.method(console, 'error', () => undefined);
  const Part = onDemand<{ readonly words: string }>(() => Promise.reject(new Error('gone')));
  await Part.bring();
  assert.match(renderToStaticMarkup(<Part words="a" />), /role="alert"/);
  assert.equal(said.mock.callCount(), 1);
});
