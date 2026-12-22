import { expect, test } from 'vitest';
import {
  HISTORY_SECTIONS,
  isWorkView,
  placeFrom,
  placeLink,
  type View,
} from '../../web/src/lib/view.ts';

const views: View[] = ['cola', 'triage', 'boxes', 'historial', 'personal'];

test.each(views)('the link of «%s» opens it', (view) => {
  expect(placeFrom(placeLink(view)).view).toBe(view);
});

test.each(HISTORY_SECTIONS)('the section «%s» survives its link', (section) => {
  expect(placeFrom(placeLink('historial', section))).toEqual({ view: 'historial', section });
});

test.each(['/', '/xyz', ''])('«%s» opens the queue', (path) => {
  expect(placeFrom(path)).toEqual({ view: 'cola', section: 'relevo' });
});

test('the address is the name of the view', () => {
  expect(placeLink('boxes')).toBe('/boxes');
  expect(placeLink('historial', 'avisos')).toBe('/historial/avisos');
});

test('the wall screen is not a work view', () => {
  expect(views.filter(isWorkView)).toEqual(['cola', 'triage', 'boxes', 'historial']);
});
