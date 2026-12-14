package main

import (
	"context"
	"encoding/json"
	"log"
	"net/http"
	"os"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

type server struct {
	db *pgxpool.Pool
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

	db, err := pgxpool.New(context.Background(), dsn)
	if err != nil {
		log.Fatal(err)
	}
	defer db.Close()
	if err := db.Ping(context.Background()); err != nil {
		log.Fatal("cannot connect to database: ", err)
	}

	s := &server{db: db}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /events/{id}/seats", s.listSeats)
	mux.HandleFunc("POST /bookings", s.createBooking)

	log.Println("listening on :8080")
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

// ⚠️ ตั้งใจเขียนแบบมีช่องโหว่ "check-then-act":
// เช็กว่าว่าง -> แล้วค่อยจอง ซึ่งระหว่างสองขั้นนี้ คนอื่นแทรกเข้ามาได้
func (s *server) createBooking(w http.ResponseWriter, r *http.Request) {
	var req bookingReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	ctx := r.Context()

	var status string
	err := s.db.QueryRow(ctx, "SELECT status FROM seats WHERE id = $1", req.SeatID).Scan(&status)
	if err != nil {
		http.Error(w, "seat not found", http.StatusNotFound)
		return
	}
	if status != "available" {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "seat already booked"})
		return
	}

	time.Sleep(50 * time.Millisecond) // จำลองงานอื่น เช่น เช็กข้อมูลผู้ใช้ เพื่อให้เห็นปัญหาชัดขึ้น

	if _, err := s.db.Exec(ctx, "UPDATE seats SET status = 'booked' WHERE id = $1", req.SeatID); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}

	var bookingID int
	err = s.db.QueryRow(ctx,
		"INSERT INTO bookings (seat_id, user_id) VALUES ($1, $2) RETURNING id",
		req.SeatID, req.UserID).Scan(&bookingID)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}

	writeJSON(w, http.StatusCreated, map[string]any{"booking_id": bookingID, "seat_id": req.SeatID})
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(v)
}