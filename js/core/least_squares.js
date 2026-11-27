// Dense least-squares numerics, shared by the 2D sketch solver and the 3D
// assembly mate solver.
//
// Both solvers are damped Gauss-Newton (Levenberg-Marquardt) over a vector of
// residuals that should all be zero: build a Jacobian by finite differences,
// solve the normal equations for a step, accept it if the error fell and raise
// the damping if it did not. Only the residuals differ between them — a sketch
// measures distances and angles between 2D entities, an assembly measures how
// far each mate is from being honoured — so the numerics live here and each
// solver supplies its own residual function.
//
// The rank of the Jacobian at the solution is what turns into a degrees-of-
// freedom count in both, which is why rankOf sits here too rather than in
// either caller.

/* Numerical Jacobian of `evaluate` at `x`.
 *
 * `evaluate(vector)` must write the vector into whatever state it describes
 * and return the residuals for it; it is called once per variable (twice with
 * `central`), so it has to be cheap and free of side effects beyond that state.
 * The caller is responsible for restoring `x` afterwards — this function
 * leaves the state at whatever the last probe wrote.
 *
 * Forward differences cost one evaluation per column and are accurate to
 * O(h); central differences cost two and are accurate to O(h²), which is what
 * lets a solve converge far enough that the answer rounds to a clean number
 * instead of landing a few parts in a billion away from one. Sketches drag at
 * 60fps and take the cheap one; assemblies are small and take the accurate
 * one. */
export function numericJacobian(evaluate, x, base, options = {}) {
  const central = options.central === true;
  const rows = base.length, columns = x.length;
  const J = Array.from({ length: rows }, () => Array(columns).fill(0));
  for (let j = 0; j < columns; j++) {
    const old = Number(x[j]) || 0;
    const h = Math.max(options.step || 1e-5, Math.abs(old) * 1e-6);
    x[j] = old + h;
    const plus = evaluate(x);
    let minus = base, span = h;
    if (central) {
      x[j] = old - h;
      minus = evaluate(x);
      span = 2 * h;
    }
    x[j] = old;
    for (let i = 0; i < rows; i++) J[i][j] = ((plus[i] || 0) - (minus[i] || 0)) / span;
  }
  evaluate(x);
  return J;
}

/* Gauss-Jordan solve of a dense square system. Columns whose pivot is
   numerically zero are left alone rather than blowing up: an unconstrained
   variable simply gets no step, which is the right answer for it. */
export function solveLinear(A, b) {
  return eliminateLinear(A, b, true);
}

function eliminateLinear(A, b, skipZeros) {
  let signedZeros = false;
  const n = b.length, M = A.map((row, i) => {
    const copy = new Float64Array(n + 1);
    for (let j = 0; j < n; j++) {
      copy[j] = row[j];
      if (Object.is(row[j], -0)) signedZeros = true;
    }
    copy[n] = b[i];
    if (Object.is(b[i], -0)) signedZeros = true;
    return copy;
  });
  const pivots=[];
  // Row rank and variable column are independent in a singular system.
  // A skipped column must not discard a row that constrains a later variable.
  for (let col=0,row=0;col<n&&row<n;col++) {
    let pivot=row;
    for(let i=row+1;i<n;i++)if(Math.abs(M[i][col])>Math.abs(M[pivot][col]))pivot=i;
    if(Math.abs(M[pivot][col])<1e-12)continue;
    [M[row],M[pivot]]=[M[pivot],M[row]];
    const d=M[row][col];
    if (d < 0) signedZeros = true;
    for(let j=col;j<=n;j++) {
      const before = M[row][j];
      M[row][j] /= d;
      // Finite inputs can still overflow. In that case 0 * Infinity is NaN,
      // so skipping zero products is no longer equivalent to elimination.
      if (skipZeros && !Number.isFinite(M[row][j])) return eliminateLinear(A, b, false);
      if (before !== 0 && M[row][j] === 0) signedZeros = true;
    }
    for(let i=0;i<n;i++){
      if(i===row)continue;
      const f=M[i][col];
      if(skipZeros && f===0)continue;
      for(let j=col;j<=n;j++)M[i][j]-=f*M[row][j];
    }
    pivots.push(col);row++;
  }
  const solution=Array(n).fill(0);
  pivots.forEach((col,row)=>{solution[col]=Number.isFinite(M[row][n])?M[row][n]:0;});
  // Only zero answers can observe the signs of skipped zero products. Normal
  // equations have positive pivots and +0 entries; unusual signed-zero systems
  // use the original arithmetic when a zero answer could expose a difference.
  if (skipZeros && signedZeros && pivots.some((col) => solution[col] === 0)) return eliminateLinear(A, b, false);
  return solution;
}

/* Rank of a Jacobian, which is what turns into the degrees-of-freedom count.
   Rows are equilibrated to unit maximum first: the residuals are not in the
   same units — a distance is centimetres while a parallel relation is a
   normalized cross product — so their rows differ in magnitude by whatever the
   model happens to be scaled to. Against a fixed absolute pivot tolerance,
   that made the *same shape* rank differently at 40 cm and at 150 cm, and a
   fully defined sketch drawn large reported phantom freedoms. After scaling,
   every row's largest entry is 1 and the tolerance means the same thing on all
   of them. */
export function rankOf(J, tolerance = 1e-9) {
  if (!J.length || !J[0]?.length) return 0;
  const M = J.map((r) => {
    const row = r.slice();
    let peak = 0;
    for (const v of row) peak = Math.max(peak, Math.abs(v));
    if (peak > 0) for (let i = 0; i < row.length; i++) row[i] /= peak;
    return row;
  });
  let rank = 0, col = 0;
  while (rank < M.length && col < M[0].length) {
    let pivot = rank;
    for (let i = rank + 1; i < M.length; i++) if (Math.abs(M[i][col]) > Math.abs(M[pivot][col])) pivot = i;
    if (Math.abs(M[pivot][col]) <= tolerance) { col++; continue; }
    [M[rank], M[pivot]] = [M[pivot], M[rank]];
    for (let i = rank + 1; i < M.length; i++) {
      const f = M[i][col] / M[rank][col];
      for (let j = col; j < M[0].length; j++) M[i][j] -= f * M[rank][j];
    }
    rank++; col++;
  }
  return rank;
}

/* Column-pivoted, twice-orthogonalised rank for dense 3D mechanism Jacobians.
 * A closed loop can have many redundant residual rows; row-wise normalisation
 * before elimination amplifies their finite-difference noise into an invented
 * full rank. Unit columns preserve rank while making translations and angles
 * comparable; reorthogonalisation distinguishes a true free coordinate. */
export function stableColumnRank(J, tolerance = 1e-6) {
  if (!J.length || !J[0]?.length) return 0;
  const count = J[0].length;
  const columns = Array.from({ length: count }, (_, j) => J.map(row => row[j]));
  const norm = col => { let sum = 0; for (const value of col) sum += value * value; return Math.sqrt(sum); };
  for (const col of columns) {
    const length = norm(col);
    if (length > 1e-12) for (let i = 0; i < col.length; i++) col[i] /= length;
    else col.fill(0);
  }
  let rank = 0;
  for (; rank < count; rank++) {
    let pivot = rank, largest = norm(columns[pivot]);
    for (let j = rank + 1; j < count; j++) {
      const size = norm(columns[j]);
      if (size > largest) { largest = size; pivot = j; }
    }
    if (largest <= tolerance) break;
    [columns[rank], columns[pivot]] = [columns[pivot], columns[rank]];
    const unit = columns[rank].map(value => value / largest);
    for (let j = rank + 1; j < count; j++) {
      const col = columns[j];
      for (let pass = 0; pass < 2; pass++) {
        let projection = 0;
        for (let i = 0; i < col.length; i++) projection += unit[i] * col[i];
        for (let i = 0; i < col.length; i++) col[i] -= projection * unit[i];
      }
    }
  }
  return rank;
}

export function normOf(vector) {
  let sum = 0;
  for (const value of vector) sum += value * value;
  return Math.sqrt(sum);
}

/* One damped Gauss-Newton step: solve (JᵀJ + λI)δ = -Jᵀr and return δ.
   Kept apart from the loops so both solvers form the step the same way even
   though they accept and reject it differently — the sketch reverts variables
   on an object graph, the assembly re-poses components. */
export function gaussNewtonStep(J, r, damping) {
  const n = J[0]?.length || 0;
  const A = Array.from({ length: n }, () => Array(n).fill(0)), b = Array(n).fill(0);
  for (let i = 0; i < r.length; i++) {
    // Numerical mate Jacobians have many exact zero columns per row. Keep
    // the dense solver and accumulation order, but avoid multiplying those
    // zeros into every normal-equation entry.
    const row=J[i], nonzero=[];
    for(let column=0;column<n;column++)if(row[column]!==0)nonzero.push(column);
    for (let index = 0; index < nonzero.length; index++) {
      const j = nonzero[index];
      b[j] -= row[j] * r[i];
      A[j][j] += row[j] * row[j];
      for (let partner = 0; partner < index; partner++) {
        const k = nonzero[partner];
        A[j][k] += row[j] * row[k];
        A[k][j] = A[j][k];
      }
    }
  }
  for (let i = 0; i < n; i++) A[i][i] += damping;
  return solveLinear(A, b);
}
