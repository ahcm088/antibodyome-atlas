// Smallest effect a two-group comparison can detect, with every antigen on
// the array tested (Bonferroni over m tests, two-sided). Normal
// approximations: a planning aid, not a substitute for a proper power analysis.

// Inverse standard normal CDF (Acklam's rational approximation, |rel. error| < 1.2e-9).
export function normInv(p) {
  if (!(p > 0 && p < 1)) throw new RangeError("p must be in (0, 1)");
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const lo = 0.02425;
  if (p < lo) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p > 1 - lo) return -normInv(1 - p);
  const q = p - 0.5;
  const r = q * q;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

function margin({ n1, n2, alpha, m, power }) {
  if (!(n1 >= 2 && n2 >= 2 && alpha > 0 && alpha < 1 && m >= 1 && power > 0 && power < 1)) return null;
  // 1 - p computed as -normInv(p) keeps precision for tiny per-test alphas.
  const z = -normInv(alpha / m / 2) + normInv(power);
  return z * Math.sqrt(1 / n1 + 1 / n2);
}

// Detectable standardized mean difference (Cohen's d) between the groups.
export function detectableD(args) {
  return margin(args);
}

// Detectable seropositivity in cases, given positivity p0 in controls
// (arcsine / Cohen's h approximation). null when no p1 <= 1 is detectable.
export function detectableProportion({ p0, ...args }) {
  const h = margin(args);
  if (h == null || !(p0 >= 0 && p0 < 1)) return null;
  const phi = Math.asin(Math.sqrt(p0)) + h / 2;
  return phi >= Math.PI / 2 ? null : Math.sin(phi) ** 2;
}
