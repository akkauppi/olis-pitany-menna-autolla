import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveUtilityEvidence } from '../public/walks/access-score.js';
import { jointGap, scoreTolerance, weightCorners } from '../scripts/joint-weights.mjs';

const box = weightCorners([1,1],[.75,.75],[1.25,1.25]);
const close = (x,y) => assert.ok(Math.abs(x-y) <= scoreTolerance, x+' differs from '+y);
const compare = (a,b=[50,50]) => jointGap(a,b,box);

test('independent corners find normalized gap extrema, including OAT reversal and denominator trap', () => {
  const expected = [
    [[53,48], -.125, 1.125, 'reversible'],
    [[54,48], .25, 1.75, 'A always higher'],
    [[60,70], 13.75, 16.25, 'A always higher'],
    [[55,47], 0, 2, 'touches a tie'],
    [[50,50], 0, 0, 'tied throughout']
  ];
  for (const [a, min, max, classification] of expected) {
    const r = compare(a);
    close(r.minimum, min); close(r.maximum, max);
    assert.equal(r.classification, classification);
    const swapped = compare([50,50],a);
    close(swapped.minimum,-max); close(swapped.maximum,-min);
    for (const factor of [1e-30,1e30,1e300]) {
      const scaled = weightCorners([factor,factor], [.75*factor,.75*factor], [1.25*factor,1.25*factor]);
      const s = jointGap(a,[50,50],scaled);
      close(s.minimum,min); close(s.maximum,max); assert.equal(s.classification, classification);
    }
    // Direction check using the independently minimized signed numerator.
    const d = a.map(p => p - 50);
    const numerator = d.reduce((n,v) => n + (v < 0 ? 1.25 : .75) * v, 0);
    assert.equal(Math.sign(numerator), Math.sign(min));
    for (const x of [.8,.97,1.2]) for (const y of [.82,1.01,1.18]) {
      const interior = (x*d[0]+y*d[1])/(x+y);
      assert.ok(interior >= min-scoreTolerance && interior <= max+scoreTolerance);
    }
  }
  const r = compare([53,48]);
  close(r.baseline,.5);
  assert.deepEqual(r.minimizingCorner.raw,[.75,1.25]);
  assert.deepEqual(r.maximizingCorner.raw,[1.25,.75]);
  for (const [x,y,wanted] of [[.75,1,1/7],[1.25,1,7/9],[1,.75,6/7],[1,1.25,2/9]]) {
    close(jointGap([53,48],[50,50],weightCorners([x,y],[x,y],[x,y])).baseline, wanted);
  }
  assert.deepEqual(compare([60,70]).minimizingCorner.raw,[1.25,.75]);
});

test('fixed zero categories stay off and invalid or empty weight boxes are rejected', () => {
  assert.equal(weightCorners([1,0],[.5,0],[2,0]).corners.length, 2);
  assert.equal(weightCorners([1,2,3,4,5],[.1,.2,.3,.4,.5],[2,4,6,8,10]).corners.length,32);
  for (const [base,lo,hi] of [[[1],[0],[1]], [[0],[0],[1]], [[0],[0],[0]], [[1],[-1],[1]], [[2],[1],[1]],
    [[1],[1],[NaN]], [[Infinity],[1],[Infinity]], [[1],[1,1],[2]]]) {
    assert.throws(() => weightCorners(base,lo,hi), RangeError);
  }
  assert.throws(() => compare([NaN,5]), RangeError);
});

test('shared half-credit variation has an interior maximum in the 500 m / 1000 m example', () => {
  const points = (d,h) => 100 * deriveUtilityEvidence({routeStatus:'routed', candidateDistanceM:d,
    eligibilityVerified:true,inventoryCoverage:'adequate',graphCoverage:'adequate'}, h).lower;
  const gap = h => points(500,h)-points(1000,h);
  close(gap(500),25);
  assert.ok(Math.abs(gap(375)-23.9360) < .0001 && Math.abs(gap(625)-24.4472) < .0001);
  assert.ok(gap(500) > Math.max(gap(375),gap(625)));
});
