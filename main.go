package main

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"os"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

// 🆕 error ที่เรากำหนดเอง ใช้บอกว่าการจองไม่สำเร็จเพราะอะไร
var (
	errSeatNotFound = errors.New("seat not found")
	errSeatTaken    = errors.New("seat already booked")
)

type server struct {
	db       *pgxpool.Pool
	lockMode string // 🆕 "naive" หรือ "pessimistic"
}

type seat struct {
	ID     int    `json:"id"`
	SeatNo string `json:"seat_no"`
	Status string `json:"status"`
}

type bookingReq struct {
	SeatID int    `json:"seat_id"`
	UserID string `json:"user_id"`
}

func main() {
	dsn := os.Getenv("DATABASE_URL")
	if dsn == "" {
		dsn = "postgres://tixrush:tixrush@localhost:5432/tixrush"
	}

	// 🆕 เลือกวิธีจองตอนรัน ค่าเริ่มต้นคือ pessimistic
	lockMode := os.Getenv("LOCK_MODE")
	if lockMode == "" {
		lockMode = "pessimistic"
	}
	if lockMode != "naive" && lockMode != "pessimistic" {
		log.Fatalf("unknown LOCK_MODE %q (use naive or pessimistic)", lockMode)
	}

	db, err := pgxpool.New(context.Background(), dsn)
	if err != nil {
		log.Fatal(err)
	}
	defer db.Close()
	if err := db.Ping(context.Background()); err != nil {
		log.Fatal("cannot connect to database: ", err)
	}

	s := &server{db: db, lockMode: lockMode}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /events/{id}/seats", s.listSeats)
	mux.HandleFunc("POST /bookings", s.createBooking)

	log.Printf("listening on :8080 (lock mode: %s)", lockMode)
	log.Fatal(http.ListenAndServe(":8080", mux))
}

func (s *server) listSeats(w http.ResponseWriter, r *http.Request) {
	eventID, err := strconv.Atoi(r.PathValue("id"))
	if err != nil {
		http.Error(w, "invalid event id", http.StatusBadRequest)
		return
	}

	rows, err := s.db.Query(r.Context(),
		"SELECT id, seat_no, status FROM seats WHERE event_id = $1 ORDER BY id", eventID)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	defer rows.Close()

	seats := []seat{}
	for rows.Next() {
		var st seat
		if err := rows.Scan(&st.ID, &st.SeatNo, &st.Status); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		seats = append(seats, st)
	}
	writeJSON(w, http.StatusOK, seats)
}

// 🆕 handler ทำหน้าที่แค่รับ request เลือกวิธีจอง และแปลง error เป็น HTTP status
func (s *server) createBooking(w http.ResponseWriter, r *http.Request) {
	var req bookingReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}

	var bookingID int
	var err error
	if s.lockMode == "naive" {
		bookingID, err = s.bookNaive(r.Context(), req)
	} else {
		bookingID, err = s.bookPessimistic(r.Context(), req)
	}

	switch {
	case err == nil:
		writeJSON(w, http.StatusCreated, map[string]any{"booking_id": bookingID, "seat_id": req.SeatID})
	case errors.Is(err, errSeatNotFound):
		writeJSON(w, http.StatusNotFound, map[string]string{"error": err.Error()})
	case errors.Is(err, errSeatTaken), isUniqueViolation(err):
		writeJSON(w, http.StatusConflict, map[string]string{"error": "seat already booked"})
	default:
		log.Printf("booking error: %v", err)
		http.Error(w, "internal error", http.StatusInternalServerError)
	}
}

// แบบเดิม (มีช่องโหว่ check-then-act) เก็บไว้เปรียบเทียบ
func (s *server) bookNaive(ctx context.Context, req bookingReq) (int, error) {
	var status string
	err := s.db.QueryRow(ctx, "SELECT status FROM seats WHERE id = $1", req.SeatID).Scan(&status)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, errSeatNotFound
	}
	if err != nil {
		return 0, err
	}
	if status != "available" {
		return 0, errSeatTaken
	}

	time.Sleep(50 * time.Millisecond) // จำลองงานอื่น

	if _, err := s.db.Exec(ctx, "UPDATE seats SET status = 'booked' WHERE id = $1", req.SeatID); err != nil {
		return 0, err
	}

	var id int
	err = s.db.QueryRow(ctx,
		"INSERT INTO bookings (seat_id, user_id) VALUES ($1, $2) RETURNING id",
		req.SeatID, req.UserID).Scan(&id)
	return id, err
}

// 🆕 แบบใหม่: ทำทุกขั้นใน transaction เดียว และล็อกแถวของที่นั่งด้วย FOR UPDATE
func (s *server) bookPessimistic(ctx context.Context, req bookingReq) (int, error) {
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return 0, err
	}
	// ถ้า return ก่อน commit (เช่นเจอ error) จะยกเลิกทุกอย่างใน transaction
	// ถ้า commit ไปแล้ว คำสั่งนี้จะไม่มีผลอะไร
	defer tx.Rollback(ctx)

	var status string
	err = tx.QueryRow(ctx,
		"SELECT status FROM seats WHERE id = $1 FOR UPDATE", req.SeatID).Scan(&status)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, errSeatNotFound
	}
	if err != nil {
		return 0, err
	}
	if status != "available" {
		return 0, errSeatTaken
	}

	time.Sleep(50 * time.Millisecond) // จำลองงานอื่น (ให้ยุติธรรมกับแบบ naive)

	if _, err := tx.Exec(ctx, "UPDATE seats SET status = 'booked' WHERE id = $1", req.SeatID); err != nil {
		return 0, err
	}

	var id int
	err = tx.QueryRow(ctx,
		"INSERT INTO bookings (seat_id, user_id) VALUES ($1, $2) RETURNING id",
		req.SeatID, req.UserID).Scan(&id)
	if err != nil {
		return 0, err
	}

	if err := tx.Commit(ctx); err != nil {
		return 0, err
	}
	return id, nil
}

// 🆕 เช็กว่า error มาจาก UNIQUE constraint หรือไม่ (รหัส 23505 ของ PostgreSQL)
func isUniqueViolation(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == "23505"
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(v)
}