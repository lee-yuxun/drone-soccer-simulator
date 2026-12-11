import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewManagedChromebook } from '../scripts/chromebook-review-policy.mjs';

// Synthetic Google response and school inventory; no external calls or device claims.
const verifiedMachine = {
  customerId: 'fixture-school', devicePermanentId: 'fixture-chromebook',
  keyTrustLevel: 'CHROME_OS_VERIFIED_MODE',
};
const approvedPilot = {
  customerId: 'fixture-school', devicePermanentId: 'fixture-chromebook',
  platform: 'standard-chromeos',
};
const valid = { freshMachineChallenge:true, verifiedMachine, approvedPilot };

test('a verified managed Chromebook can go to review but is not activated', () => {
  assert.deepEqual(reviewManagedChromebook(valid), {
    status: 'pending-admin-review', reason: 'managed-chromebook-verified',
  });
});
test('ChromeOS Flex, other devices and other schools cannot enter this approval queue', () => {
  for (const pilot of [undefined, {...approvedPilot,platform:'chromeos-flex'},
    {...approvedPilot,customerId:'other-school'}, {...approvedPilot,devicePermanentId:'another-laptop'}]) {
    assert.equal(reviewManagedChromebook({...valid,approvedPilot:pilot}).status,'trial-only');
  }
});
test('a managed browser profile, developer mode, or stale proof is not a verified Chromebook', () => {
  assert.equal(reviewManagedChromebook({...valid,freshMachineChallenge:false}).status,'trial-only');
  for (const proof of [
    {profileCustomerId:'fixture-school',profilePermanentId:'fixture-profile',profileKeyTrustLevel:'CHROME_BROWSER_HW_KEY'},
    {...verifiedMachine,keyTrustLevel:'CHROME_OS_DEVELOPER_MODE'},
    {...verifiedMachine,devicePermanentId:''},
  ]) {
    assert.equal(reviewManagedChromebook({...valid,verifiedMachine:proof}).status,'trial-only');
  }
});
