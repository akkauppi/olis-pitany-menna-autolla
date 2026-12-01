import test from 'node:test';
import assert from 'node:assert/strict';
import { mapLink, readMapLink } from '../public/walks/map-share.js';
import { chooseWeekProfile, weekPreferences } from '../public/walks/weekly-walks.js';
import { project } from '../public/atlas/spatial.js';

const base = 'https://example.test/olis/?geek=1&area=old#week-chart';
const prefs = weekPreferences(null, ['grocery', 'rail']);
const state = { mode: 'homes', jobs: [], custom: [], portfolio: [], filter: 'all', limit: 500 };
const snapshot = { lang: 'en', prefs, state };
const read = url => readMapLink(new URL(url).searchParams);

test('a default share uses only the preset and language, independent of the current URL', () => {
  const url = mapLink(base, snapshot);
  assert.equal(url, 'https://example.test/olis/?week=rail-two&lang=en');
  assert.equal(read(url).prefs.profile, 'rail-two');
  assert.deepEqual(read(url).prefs.trips, prefs.trips);
  assert.equal(readMapLink(new URLSearchParams('building=101')), null);
  const empty = mapLink(base, { ...snapshot, prefs: { ...prefs, profile: 'custom', trips: {} } });
  assert.deepEqual(read(empty).prefs.trips, {});
});

test('custom links include only active locations and restore pace, units, cutoff, axis and camera', () => {
  const point = project([24.828, 60.18]);
  const settings = { ...prefs, profile: 'custom', trips: { work1: 2, park: 5, custom: 1, grocery: 0 },
    speed: 2.4, unit: 'km', budget: 0, mapColours: 'histogram' };
  const jobs = [{ id: 'work1', name: 'Office, A', lon: 24.9, lat: 60.2, weight: 3 },
    { id: 'work2', name: 'Unused address', lon: 24.92, lat: 60.22, weight: 2 }];
  const place = { id: 'placed-long-id', name: 'A & B #ö', category: 'custom', point };
  const url = mapLink(base, { ...snapshot, prefs: settings, axis: 360, viewport: { point, span: 1400 },
    state: { ...state, jobs, custom: [place], includeCustom: true, homePoint: point, shoreActivity: 'path' } });
  const result = read(url);
  assert.ok(!url.includes('Unused') && !url.includes('placed-long-id'));
  assert.deepEqual(result.prefs, { profile: 'custom', trips: { park: 5, work1: 2, custom: 1 },
    speed: 2.4, unit: 'km', budget: 0, mapColours: 'histogram' });
  assert.deepEqual(result.state.jobs, jobs.slice(0, 1));
  assert.equal(result.state.custom[0].name, place.name);
  assert.equal(result.state.shoreActivity, 'path');
  assert.equal(result.axis, 360);
  assert.equal(result.viewport.span, 1400);
  assert.ok(Math.hypot(...result.viewport.point.map((v, i) => point[i] - v)) < 0.1);
  assert.ok(Math.hypot(...result.state.homePoint.map((v, i) => point[i] - v)) < 0.001);
  const plain = mapLink(base, { ...snapshot, state: { ...state, jobs, custom:[place], includeCustom:true } });
  assert.equal(plain, mapLink(base, snapshot));
});

test('destination links restore their filter, search and selected set across browsers', () => {
  const place = { id:'placed-private-id', point: project([24.83,60.18]), name:'Café Äiti' };
  const url = mapLink(base, { ...snapshot, site: { id:place.id, search:'Äiti' },
    state:{ ...state, mode:'sites', filter:'custom', limit:250, custom:[place], portfolio:['station/123',place.id] } });
  const result = read(url);
  assert.equal(result.state.mode,'sites');
  assert.equal(result.state.filter,'custom');
  assert.equal(result.state.limit,250);
  assert.deepEqual(result.state.portfolio,['station/123',result.state.custom[0].id]);
  assert.deepEqual(result.site,{ id:result.state.custom[0].id, search:'Äiti' });
  assert.ok(!url.includes('placed-private-id'));
});

test('full weekly setup preserves both workplaces, their weights, disabled places and the saved custom week', () => {
  const personal = { work1: 5, custom: 2, library: 3 };
  const jobs = [{ id:'work1', name:'Office', lon:24.83, lat:60.18, weight:5 },
    { id:'work2', name:'Second office', lon:24.84, lat:60.19, weight:0 }];
  const place = { id:'placed-b', name:'Practice, Tuesdays', point:project([24.81,60.18]) };
  const settings = { ...snapshot, prefs: { ...prefs, customTrips:personal }, state:{
    ...state, jobs, custom:[place], includeCustom:false } };
  const basic = read(mapLink(base, settings));
  assert.deepEqual(basic.state.jobs, []);
  assert.deepEqual(basic.state.custom, []);
  assert.equal(basic.prefs.customTrips, undefined);
  const full = read(mapLink(base, settings, true));
  assert.equal(full.fullSetup, true);
  assert.deepEqual(full.state.jobs, jobs);
  assert.equal(full.state.custom[0].name, place.name);
  assert.equal(full.state.includeCustom, false);
  const week = weekPreferences(full.prefs, ['grocery','rail','library','work1','work2','custom']);
  assert.equal(week.profile, 'rail-two');
  chooseWeekProfile(week, 'custom');
  assert.deepEqual(week.trips, personal);
  assert.equal(week.trips.work2 ?? 0, 0);
});
