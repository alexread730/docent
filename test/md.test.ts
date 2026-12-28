import assert from 'node:assert/strict';
import { test } from 'node:test';
// @ts-expect-error The page is plain JavaScript without types.
import { md } from '../web/lib.js';

test('options under a question stay inside it, and the numbers go on', () => {
  assert.equal(md('1. Which?\n   - A\n   - B\n2. Next'), '<ol><li>Which?<ul><li>A</li><li>B</li></ul></li><li>Next</li></ol>');
  assert.equal(md('1. Which?\n\n   - A\n\n2. Next'), '<ol><li>Which?</li></ol><ul><li>A</li></ul><ol start="2"><li>Next</li></ol>');
});

test('wrapped lines stay in their item, and less indented items end the list', () => {
  assert.equal(md('- a\n  b\n- c'), '<ul><li>a b</li><li>c</li></ul>');
  assert.equal(md('    - a\n  - b\n- c'), '<ul><li>a</li></ul><ul><li>b</li></ul><ul><li>c</li></ul>');
});
