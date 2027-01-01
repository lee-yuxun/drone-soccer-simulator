// Only the render resolution adapts. Simulation time and input sampling are independent.
export function createRenderBudget() {
  let scale=1, average=1/60, slow=0, fast=0;
  return {
    get scale(){ return scale; },
    sample(seconds) {
      if (!Number.isFinite(seconds) || seconds <= 0 || seconds > .15) {
        slow=fast=0; average=1/60; return scale;
      }
      const weight=1-Math.exp(-seconds*2);
      average += (seconds-average)*weight;
      slow = average > 1/47 ? slow+seconds : 0;
      fast = average < 1/56 ? fast+seconds : 0;
      if(slow >= 2 && scale > .75) {
        scale=Math.max(.75,scale-.125); slow=fast=0;
      } else if(fast >= 7 && scale < 1) {
        scale=Math.min(1,scale+.125); slow=fast=0;
      }
      return scale;
    },
  };
}
