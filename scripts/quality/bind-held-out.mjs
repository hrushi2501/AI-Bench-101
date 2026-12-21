const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Bind a portable held-out dataset (with stable source observation keys) to a
 * concrete candidate publication ID and DB observation UUIDs, keeping reviewed
 * case labels fixed and failing on missing, duplicate, ambiguous, or
 * wrong-publication bindings.
 */
export function bindHeldOutDataset(dataset, { publicationId, bindings }) {
  if (!publicationId || typeof publicationId !== "string") {
    throw new Error("A concrete publicationId is required to bind the held-out dataset");
  }
  let bindingMap = bindings;
  if (bindings && typeof bindings === "object" && Object.hasOwn(bindings, "bindings")) {
    if (bindings.publicationId && bindings.publicationId !== publicationId) {
      throw new Error(
        `Wrong publication in bindings: expected ${publicationId}, got ${bindings.publicationId}`,
      );
    }
    bindingMap = bindings.bindings;
  }

  const boundCases = dataset.cases.map((item) => {
    const nextEvidence = {};
    for (const [model, keys] of Object.entries(item.eligibleEvidence ?? {})) {
      const seenKeys = new Set();
      const resolvedIds = [];
      for (const key of keys) {
        if (seenKeys.has(key)) {
          throw new Error(`Duplicate evidence key for ${item.id} / ${model}: ${key}`);
        }
        seenKeys.add(key);
        if (key === "none" || UUID_RE.test(key)) {
          resolvedIds.push(key);
          continue;
        }
        if (!bindingMap || !Object.hasOwn(bindingMap, key)) {
          throw new Error(`Missing evidence binding for ${item.id} / ${model}: ${key}`);
        }
        const mapped = bindingMap[key];
        if (Array.isArray(mapped)) {
          if (mapped.length === 0) {
            throw new Error(`Missing evidence binding for ${item.id} / ${model}: ${key}`);
          }
          if (mapped.length > 1) {
            throw new Error(`Ambiguous evidence binding for ${item.id} / ${model}: ${key}`);
          }
          if (!UUID_RE.test(mapped[0])) {
            throw new Error(`Invalid evidence binding UUID for ${item.id} / ${model}: ${key}`);
          }
          resolvedIds.push(mapped[0]);
        } else if (typeof mapped === "string" && UUID_RE.test(mapped)) {
          resolvedIds.push(mapped);
        } else {
          throw new Error(`Invalid evidence binding for ${item.id} / ${model}: ${key}`);
        }
      }
      nextEvidence[model] = resolvedIds;
    }
    return { ...item, eligibleEvidence: nextEvidence };
  });

  return {
    ...dataset,
    publicationId,
    cases: boundCases,
  };
}
