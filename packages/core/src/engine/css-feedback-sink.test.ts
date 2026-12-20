/**
 * `cssFeedbackSink` by name: the public name for the CSS-variable feedback adapter. The write path
 * itself is covered in feedback-sink.test.ts under its internal name; this holds the public name to
 * the same function and checks it end to end once.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cssFeedbackSink, defaultFeedbackSink } from './feedback-sink.ts';
import * as core from '../index.ts';

test('cssFeedbackSink is the engine default sink, and the entry point exports it', () => {
  assert.equal(cssFeedbackSink, defaultFeedbackSink);
  assert.equal(core.cssFeedbackSink, cssFeedbackSink);
});

test('writes the channels it is given as CSS custom properties, three decimals', () => {
  const props = new Map<string, string>();
  const el = {
    style: {
      setProperty: (name: string, value: string) => void props.set(name, value),
      removeProperty: (name: string) => void props.delete(name),
    },
    dataset: {} as Record<string, string>,
    dispatchEvent: () => true,
  } as unknown as HTMLElement;
  cssFeedbackSink(el, { density: 0.25, load: 0.5 });
  assert.deepEqual([...props], [['--d', '0.250'], ['--field-density', '0.250'], ['--load', '0.500']]);
  cssFeedbackSink(el, {});
  assert.equal(props.size, 3, 'an empty record writes nothing and clears nothing');
});
