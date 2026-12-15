SELECT
  COUNT(*)                           AS total_bookings,
  COUNT(DISTINCT seat_id)            AS unique_seats,
  COUNT(*) - COUNT(DISTINCT seat_id) AS double_bookings
FROM bookings;