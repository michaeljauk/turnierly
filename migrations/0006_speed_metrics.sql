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

-- Upserts a day per sender pool (src/vitals.ts): "*" for the whole deployment, "org:<id>" for
-- signed-in users of an organisation, "public" for everyone else. The caps on these counters keep
-- the D1 writes bounded and keep one pool from using up the day of the others.
CREATE TABLE speed_quota (
  day TEXT NOT NULL,
  pool TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, pool)
);
