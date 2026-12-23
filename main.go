package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"
)

var (
	errSeatNotFound = errors.New("seat not found")
	errSeatTaken    = errors.New("seat already booked")
	errSeatHeld     = errors.New("seat is held by someone else") // 🆕
	errInvalidHold  = errors.New("hold expired or invalid")      // 🆕
)

// 🆕 ลบ key เฉพาะเมื่อ token ยังตรงกับของเรา (ทำในขั้นเดียวภายใน Redis)
var releaseScript = redis.NewScript(`
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("DEL", KEYS[1])
end
return 0
`)

type server struct {
	db              *pgxpool.Pool
	rdb             *redis.Client
	lockMode        string        // "naive", "pessimistic" หรือ "redis"
	holdTTL         time.Duration // ถือที่นั่งได้นานเท่าไร
	waitingRoom     bool          // 🆕 เปิดหรือปิด waiting room
	releaseRate     int           // 🆕 ปล่อยครั้งละกี่คน
	releaseInterval time.Duration // 🆕 ปล่อยทุกกี่วินาที
	accessTTL       time.Duration // 🆕 บัตรผ่านมีอายุนานเท่าไร
	hub             *hub          // 🆕 Step 6: ผู้ฟัง SSE ทุกคน (ดู stream.go)
}

type seat struct {
	ID     int    `json:"id"`
	SeatNo string `json:"seat_no"`
	Status string `json:"status"`
}

type holdReq struct { // 🆕
	SeatID int    `json:"seat_id"`
	UserID string `json:"user_id"`
}

type bookingReq struct {
	SeatID    int    `json:"seat_id"`
	UserID    string `json:"user_id"`
	HoldToken string `json:"hold_token"` // 🆕 ใช้ในโหมด redis
}

// 🆕 ชื่อ key ใน Redis เช่น hold:seat:5
func holdKey(seatID int) string {
	return fmt.Sprintf("hold:seat:%d", seatID)
}

func main() {
	dsn := envOr("DATABASE_URL", "postgres://tixrush:tixrush@localhost:5432/tixrush")
	redisAddr := envOr("REDIS_ADDR", "localhost:6379")

	lockMode := envOr("LOCK_MODE", "redis") // 🆕 ค่าเริ่มต้นเปลี่ยนเป็น redis
	if lockMode != "naive" && lockMode != "pessimistic" && lockMode != "redis" {
		log.Fatalf("unknown LOCK_MODE %q (use naive, pessimistic or redis)", lockMode)
	}

	holdTTL, err := time.ParseDuration(envOr("HOLD_TTL", "5m")) // 🆕 เช่น 5m, 20s
	if err != nil {
		log.Fatal("invalid HOLD_TTL: ", err)
	}

	// 🆕 ค่าตั้งค่าของ waiting room
	waitingRoomMode := envOr("WAITING_ROOM", "on")
	releaseRate, err := strconv.Atoi(envOr("RELEASE_RATE", "50"))
	if err != nil || releaseRate < 1 {
		log.Fatal("invalid RELEASE_RATE: must be a number >= 1")
	}
	releaseInterval, err := time.ParseDuration(envOr("RELEASE_INTERVAL", "1s"))
	if err != nil {
		log.Fatal("invalid RELEASE_INTERVAL: ", err)
	}
	accessTTL, err := time.ParseDuration(envOr("ACCESS_TTL", "10m"))
	if err != nil || accessTTL < time.Second {
		log.Fatal("invalid ACCESS_TTL: must be at least 1s")
	}

	ctx := context.Background()

	db, err := pgxpool.New(ctx, dsn)
	if err != nil {
		log.Fatal(err)
	}
	defer db.Close()
	if err := db.Ping(ctx); err != nil {
		log.Fatal("cannot connect to database: ", err)
	}

	// 🆕 เชื่อมต่อ Redis
	rdb := redis.NewClient(&redis.Options{Addr: redisAddr})
	defer rdb.Close()
	if err := rdb.Ping(ctx).Err(); err != nil {
		log.Fatal("cannot connect to redis: ", err)
	}

	s := &server{
		db:              db,
		rdb:             rdb,
		lockMode:        lockMode,
		holdTTL:         holdTTL,
		waitingRoom:     waitingRoomMode == "on",
		releaseRate:     releaseRate,
		releaseInterval: releaseInterval,
		accessTTL:       accessTTL,
		hub:             newHub(),
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /events/{id}/seats", s.listSeats)
	mux.HandleFunc("GET /events/{id}/stream", s.streamSeats)     // 🆕 Step 6: SSE
	mux.HandleFunc("POST /queue/join", s.joinQueue)              // 🆕
	mux.HandleFunc("GET /queue/status", s.queueStatus)           // 🆕
	mux.HandleFunc("POST /holds", s.requireAccess(s.createHold)) // 🆕 ครอบด้วย middleware
	mux.HandleFunc("DELETE /holds/{seatID}", s.releaseHold)
	mux.HandleFunc("POST /bookings", s.createBooking)

	go s.runSeatEvents(ctx) // 🆕 Step 6: ฟังการเปลี่ยนแปลงของที่นั่งจาก Redis แล้วส่งต่อให้ SSE

	if s.waitingRoom {
		go s.runReleaser(ctx) // 🆕 คำว่า go = รันฟังก์ชันนี้บน goroutine แยก ทำงานคู่ขนานกับ server
	}

	log.Printf("listening on :8080 (lock mode: %s, hold TTL: %s)", lockMode, holdTTL)
	log.Printf("waiting room: %s (release %d every %s, access TTL %s)", waitingRoomMode, releaseRate, releaseInterval, accessTTL)
	log.Fatal(http.ListenAndServe(":8080", mux))
}

func envOr(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

func (s *server) listSeats(w http.ResponseWriter, r *http.Request) {
	eventID, err := strconv.Atoi(r.PathValue("id"))
	if err != nil {
		http.Error(w, "invalid event id", http.StatusBadRequest)
		return
	}
	seats, err := s.seatSnapshot(r.Context(), eventID)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, seats)
}

// 🆕 Step 6: แยกออกมาจาก listSeats เพื่อให้ SSE (stream.go) ใช้ร่วมกันได้
// อ่านสถานะจาก PostgreSQL แล้วเช็ก hold ใน Redis ด้วย MGET
func (s *server) seatSnapshot(ctx context.Context, eventID int) ([]seat, error) {
	rows, err := s.db.Query(ctx,
		"SELECT id, seat_no, status FROM seats WHERE event_id = $1 ORDER BY id", eventID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	seats := []seat{}
	for rows.Next() {
		var st seat
		if err := rows.Scan(&st.ID, &st.SeatNo, &st.Status); err != nil {
			return nil, err
		}
		seats = append(seats, st)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	// ที่นั่งที่ว่างแต่มีคน hold อยู่ จะแสดงเป็น "held"
	if len(seats) > 0 {
		keys := make([]string, len(seats))
		for i, st := range seats {
			keys[i] = holdKey(st.ID)
		}
		holds, err := s.rdb.MGet(ctx, keys...).Result()
		if err != nil {
			return nil, err
		}
		for i, h := range holds {
			if h != nil && seats[i].Status == "available" {
				seats[i].Status = "held"
			}
		}
	}
	return seats, nil
}

// 🆕 POST /holds: กันที่นั่งไว้ชั่วคราว
func (s *server) createHold(w http.ResponseWriter, r *http.Request) {
	var req holdReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	ctx := r.Context()

	// 1. ที่นั่งนี้ขายไปแล้วหรือยัง
	var status string
	err := s.db.QueryRow(ctx, "SELECT status FROM seats WHERE id = $1", req.SeatID).Scan(&status)
	if errors.Is(err, pgx.ErrNoRows) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": errSeatNotFound.Error()})
		return
	}
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	if status != "available" {
		writeJSON(w, http.StatusConflict, map[string]string{"error": errSeatTaken.Error()})
		return
	}

	// 2. ลองสร้าง hold: SET hold:seat:N <token> NX EX <ttl>
	token, err := newToken()
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	ok, err := s.rdb.SetNX(ctx, holdKey(req.SeatID), token, s.holdTTL).Result()
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	if !ok { // มี key อยู่แล้ว = มีคนอื่น hold อยู่
		writeJSON(w, http.StatusConflict, map[string]string{"error": errSeatHeld.Error()})
		return
	}
	s.notifySeatsChanged(ctx) // 🆕 Step 6

	writeJSON(w, http.StatusCreated, map[string]any{
		"seat_id":            req.SeatID,
		"hold_token":         token,
		"expires_in_seconds": int(s.holdTTL.Seconds()),
	})
}

// 🆕 DELETE /holds/{seatID}: ยกเลิก hold (ต้องส่ง token มาใน header X-Hold-Token)
func (s *server) releaseHold(w http.ResponseWriter, r *http.Request) {
	seatID, err := strconv.Atoi(r.PathValue("seatID"))
	if err != nil {
		http.Error(w, "invalid seat id", http.StatusBadRequest)
		return
	}
	token := r.Header.Get("X-Hold-Token")

	deleted, err := releaseScript.Run(r.Context(), s.rdb, []string{holdKey(seatID)}, token).Int()
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	if deleted == 0 {
		writeJSON(w, http.StatusConflict, map[string]string{"error": errInvalidHold.Error()})
		return
	}
	s.notifySeatsChanged(r.Context()) // 🆕 Step 6
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) createBooking(w http.ResponseWriter, r *http.Request) {
	var req bookingReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}

	var bookingID int
	var err error
	switch s.lockMode {
	case "naive":
		bookingID, err = s.bookNaive(r.Context(), req)
	case "pessimistic":
		bookingID, err = s.bookPessimistic(r.Context(), req)
	case "redis": // 🆕
		bookingID, err = s.bookWithHold(r.Context(), req)
	}

	switch {
	case err == nil:
		s.notifySeatsChanged(r.Context()) // 🆕 Step 6
		writeJSON(w, http.StatusCreated, map[string]any{"booking_id": bookingID, "seat_id": req.SeatID})
	case errors.Is(err, errSeatNotFound):
		writeJSON(w, http.StatusNotFound, map[string]string{"error": err.Error()})
	case isUniqueViolation(err):
		writeJSON(w, http.StatusConflict, map[string]string{"error": errSeatTaken.Error()})
	case errors.Is(err, errSeatTaken), errors.Is(err, errSeatHeld), errors.Is(err, errInvalidHold):
		writeJSON(w, http.StatusConflict, map[string]string{"error": err.Error()})
	default:
		log.Printf("booking error: %v", err)
		http.Error(w, "internal error", http.StatusInternalServerError)
	}
}

// 🆕 จองได้เฉพาะคนที่ถือ hold ที่ยังไม่หมดเวลา
func (s *server) bookWithHold(ctx context.Context, req bookingReq) (int, error) {
	current, err := s.rdb.Get(ctx, holdKey(req.SeatID)).Result()
	if errors.Is(err, redis.Nil) { // ไม่มี key = หมดเวลาแล้ว หรือไม่เคย hold
		return 0, errInvalidHold
	}
	if err != nil {
		return 0, err
	}
	if req.HoldToken == "" || current != req.HoldToken {
		return 0, errInvalidHold
	}

	// database ยังเป็นด่านสุดท้ายเหมือนเดิม (FOR UPDATE + UNIQUE)
	// ไม่ลบ hold หลังจองสำเร็จ ปล่อยให้หมดเวลาเอง เพื่อปิดช่องว่างที่คนอื่นจะ hold แทรกเข้ามา
	return s.bookPessimistic(ctx, req)
}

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

	time.Sleep(50 * time.Millisecond)

	if _, err := s.db.Exec(ctx, "UPDATE seats SET status = 'booked' WHERE id = $1", req.SeatID); err != nil {
		return 0, err
	}

	var id int
	err = s.db.QueryRow(ctx,
		"INSERT INTO bookings (seat_id, user_id) VALUES ($1, $2) RETURNING id",
		req.SeatID, req.UserID).Scan(&id)
	return id, err
}

func (s *server) bookPessimistic(ctx context.Context, req bookingReq) (int, error) {
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return 0, err
	}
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

	time.Sleep(50 * time.Millisecond) // จำลองการยืนยันการจ่ายเงิน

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

// 🆕 สร้าง token สุ่ม 32 ตัวอักษร ที่เดาไม่ได้
func newToken() (string, error) {
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

func isUniqueViolation(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == "23505"
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(v)
}
