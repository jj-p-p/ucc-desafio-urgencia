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
  expect(placeFrom(new URL(placeLink(view), 'http://x').search).view).toBe(view);
});

test.each(HISTORY_SECTIONS)('the section «%s» survives its link', (section) => {
  const { search } = new URL(placeLink('historial', section), 'http://x');
  expect(placeFrom(search)).toEqual({ view: 'historial', section });
});

test.each(['', '?vista=xyz', '?vista='])('«%s» opens the queue', (search) => {
  expect(placeFrom(search)).toEqual({ view: 'cola', section: 'relevo' });
});

test('the wall screen is not a work view', () => {
  expect(views.filter(isWorkView)).toEqual(['cola', 'triage', 'boxes', 'historial']);
});
