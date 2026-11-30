-- Speed metrics of the pages (src/vitals.ts): counts per day, route template, metric and value
-- bucket. No path, no person, no IP: the pages send the route template ("/t/:slug"), never the
-- real address. Additive only.
CREATE TABLE speed_buckets (
  day TEXT NOT NULL,
  route TEXT NOT NULL,
  metric TEXT NOT NULL,
  bucket INTEGER NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, route, metric, bucket)
);

-- The element or event behind a value (attribution), e.g. "button.plus" for an INP: counts and
-- the worst value per day. The page builds the name from tag, id, data-slot and class only.
CREATE TABLE speed_targets (
  day TEXT NOT NULL,
  route TEXT NOT NULL,
  metric TEXT NOT NULL,
  target TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  worst INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, route, metric, target)
);
