// Stable strong- and weak-component IDs are the smallest vertex index in each component.
// Input is the same reverse adjacency used by the city multi-source distance search.
export function connectivity(offsets, incoming) {
  const n = offsets.length - 1;
  const start = new Uint32Array(n + 1);
  for (const v of incoming) start[v + 1]++;
  for (let v = 0; v < n; v++) start[v + 1] += start[v];
  const write = start.slice(),
    outgoing = new Uint32Array(incoming.length);
  for (let to = 0; to < n; to++)
    for (let e = offsets[to]; e < offsets[to + 1]; e++) outgoing[write[incoming[e]]++] = to;
  const visited = new Uint8Array(n),
    order = new Int32Array(n);
  const stack = new Int32Array(n),
    edgeStack = new Uint32Array(n);
  let count = 0;
  for (let v = 0; v < n; v++) {
    if (visited[v]) continue;
    let depth = 0;
    stack[0] = v;
    edgeStack[0] = start[v];
    visited[v] = 1;
    while (depth >= 0) {
      const at = stack[depth];
      if (edgeStack[depth] === start[at + 1]) {
        order[count++] = at;
        depth--;
        continue;
      }
      const next = outgoing[edgeStack[depth]++];
      if (!visited[next]) {
        visited[next] = 1;
        stack[++depth] = next;
        edgeStack[depth] = start[next];
      }
    }
  }
  function label(weak) {
    const id = new Int32Array(n).fill(-1),
      size = new Uint32Array(n),
      members = new Int32Array(n);
    for (let i = n - 1; i >= 0; i--) {
      const root = order[i];
      if (id[root] >= 0) continue;
      let head = 0,
        tail = 1,
        lowest = root;
      id[root] = root;
      members[0] = root;
      function add(v) {
        if (id[v] >= 0) return;
        id[v] = root;
        members[tail++] = v;
        lowest = Math.min(lowest, v);
      }
      while (head < tail) {
        const v = members[head++];
        for (let j = offsets[v]; j < offsets[v + 1]; j++) add(incoming[j]);
        if (weak) for (let j = start[v]; j < start[v + 1]; j++) add(outgoing[j]);
      }
      for (let j = 0; j < tail; j++) id[members[j]] = lowest;
      size[lowest] = tail;
    }
    return { id, size };
  }
  return { strong: label(false), weak: label(true), outgoing, start };
}

// Existence of a directed path from *each origin* to any attached eligible destination.
export function reverseReachable(offsets, incoming, destinations) {
  const seen = new Uint8Array(offsets.length - 1),
    queue = new Uint32Array(seen.length);
  let tail = 0;
  function add(v) {
    if (v >= 0 && !seen[v]) {
      seen[v] = 1;
      queue[tail++] = v;
    }
  }
  for (const v of destinations) add(v);
  for (let i = 0; i < tail; i++) {
    const v = queue[i];
    for (let e = offsets[v]; e < offsets[v + 1]; e++) add(incoming[e]);
  }
  return seen;
}
