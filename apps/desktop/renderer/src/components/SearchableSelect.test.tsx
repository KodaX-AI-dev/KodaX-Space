import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { filterSearchableOptions, SearchableSelect } from './SearchableSelect.js';

test('filterSearchableOptions performs multi-term case-insensitive matching across label, value, and badge', () => {
  const options = [
    { value: '', label: 'Active model (default)' },
    { value: 'glm-5.3-flash', label: 'glm-5.3-flash', badge: 'Recommended' },
    { value: 'glm-5.4', label: 'glm-5.4' },
    { value: 'deepseek-v4.1-flash', label: 'deepseek-v4.1-flash' },
  ];
  assert.equal(filterSearchableOptions(options, '').length, 4);
  assert.deepEqual(
    filterSearchableOptions(options, 'glm flash').map((o) => o.value),
    ['glm-5.3-flash'],
  );
  assert.deepEqual(
    filterSearchableOptions(options, 'recommended').map((o) => o.value),
    ['glm-5.3-flash'],
  );
  assert.deepEqual(filterSearchableOptions(options, 'nonexistent'), []);
});

test('SearchableSelect renders accessible combobox trigger with selected label and badge', () => {
  const html = renderToStaticMarkup(
    <SearchableSelect
      value="glm-5.3-flash"
      options={[
        { value: '', label: 'Active model (default)' },
        { value: 'glm-5.3-flash', label: 'glm-5.3-flash', badge: 'Recommended', mono: true },
      ]}
      onChange={() => {}}
      ariaLabel="Fast tier"
    />,
  );
  assert.match(html, /role="combobox"/);
  assert.match(html, /glm-5\.3-flash/);
  assert.match(html, /Recommended/);
});
