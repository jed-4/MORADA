-- Round 5 §30: the markup % new lines on this estimate start with.
-- Copied onto each line when it's created; pricing never reads it, so it
-- changes no existing line or total. Additive, safe to re-run, any order.
ALTER TABLE estimates ADD COLUMN IF NOT EXISTS default_line_markup_percent double precision;
