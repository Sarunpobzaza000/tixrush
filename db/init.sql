CREATE TABLE events (
  id   SERIAL PRIMARY KEY,
  name TEXT NOT NULL
);

CREATE TABLE seats (
  id       SERIAL PRIMARY KEY,
  event_id INT  NOT NULL REFERENCES events(id),
  seat_no  TEXT NOT NULL,
  status   TEXT NOT NULL DEFAULT 'available'
);

CREATE TABLE bookings (
  id         SERIAL PRIMARY KEY,
  seat_id    INT  NOT NULL UNIQUE REFERENCES seats(id),
  user_id    TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO events (name) VALUES ('Concert A');
INSERT INTO seats (event_id, seat_no)
SELECT 1, 'A' || g FROM generate_series(1, 100) AS g;