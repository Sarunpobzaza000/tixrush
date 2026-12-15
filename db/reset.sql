TRUNCATE bookings RESTART IDENTITY;
UPDATE seats SET status = 'available';