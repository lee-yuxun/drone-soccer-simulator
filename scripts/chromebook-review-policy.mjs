// Policy prototype only. No request handler imports this module.
// verifiedMachine must come from a server-to-server Google v2 verify call after
// matching its fresh challenge to this application AND consuming it once.
// approvedPilot must come from the tenant's verified inventory, never the browser.
export function reviewManagedChromebook({
  freshMachineChallenge = false, verifiedMachine, approvedPilot,
} = {}) {
  const trial = reason => ({ status: 'trial-only', reason });
  if (freshMachineChallenge !== true || !verifiedMachine) return trial('machine-proof-required');
  const { customerId, devicePermanentId, keyTrustLevel } = verifiedMachine;
  const nonempty = value => typeof value === 'string' && value.trim().length > 0;
  if (keyTrustLevel !== 'CHROME_OS_VERIFIED_MODE' || !nonempty(customerId) || !nonempty(devicePermanentId)) {
    return trial('managed-verified-mode-required');
  }
  if (!approvedPilot || approvedPilot.platform !== 'standard-chromeos' ||
      customerId !== approvedPilot.customerId || devicePermanentId !== approvedPilot.devicePermanentId) {
    return trial('unconfirmed-school-device');
  }
  // A matching check is not payment, device enrollment, or license approval.
  return { status: 'pending-admin-review', reason: 'managed-chromebook-verified' };
}
