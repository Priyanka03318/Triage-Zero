import test from 'node:test';
import assert from 'node:assert/strict';
import { extractSingleStatement } from '../src/candidate-statement.mjs';

const correct = 'Thread.currentThread().interrupt();';

test('extract one statement from fenced and inline Tirion replies', () => {
  assert.equal(extractSingleStatement('```java\n// restore flag\n' + correct + '\n```'), correct);
  assert.equal(extractSingleStatement('The statement is: `' + correct + '`'), correct);
});

test('reject multi-statement output and leave incorrect code for the guard to reject', () => {
  assert.equal(extractSingleStatement('```java\nThread.join();\n' + correct + '\n```'), null);
  assert.notEqual(extractSingleStatement('`Thread.join();`'), correct);
});

test('reject incomplete or multiple fenced proposals', () => {
  assert.equal(extractSingleStatement('```java\n' + correct), null);
  assert.equal(extractSingleStatement('```java\n' + correct + '\n```\n```java\n' + correct + '\n```'), null);
});
