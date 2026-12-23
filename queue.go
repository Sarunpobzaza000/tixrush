package main

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"time"

	"github.com/redis/go-redis/v9"
)

const (
	queueKey    = "queue:event:1"     // Sorted Set ของคนที่รอคิว
	queueSeqKey = "queue:event:1:seq" // ตัวออกเลขลำดับ
)

// บัตรผ่านเก็บเป็น key แยก เช่น access:<token> และมี TTL
func accessKey(token string) string {
	return "access:" + token
}

// ดึงคนหน้าสุดออกจากคิว และให้บัตรผ่าน ในขั้นเดียว (atomic) แก้ BUG-01
// ZPOPMIN คืนค่าเป็น [token1, score1, token2, score2, ...] จึงวน loop ทีละ 2
var releaseQueueScript = redis.NewScript(`
local popped = redis.call("ZPOPMIN", KEYS[1], ARGV[1])
for i = 1, #popped, 2 do
  redis.call("SET", "access:" .. popped[i], "1", "EX", ARGV[2])
end
return #popped / 2
`)

type joinReq struct {
	UserID string `json:"user_id"`
}

// POST /queue/join: เข้าคิว
func (s *server) joinQueue(w http.ResponseWriter, r *http.Request) {
	var req joinReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	ctx := r.Context()

	token, err := newToken()
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}

	// 1. ขอเลขลำดับ
	seq, err := s.rdb.Incr(ctx, queueSeqKey).Result()
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}

	// 2. เข้าคิว โดยใช้เลขลำดับเป็นคะแนน
	if err := s.rdb.ZAdd(ctx, queueKey, redis.Z{Score: float64(seq), Member: token}).Err(); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}

	// 3. บอกลำดับคิว (ถ้าตัวปล่อยคิวดึงออกไปแล้วในเสี้ยววินาทีนี้ จะได้ position 0)
	position := int64(0)
	rank, err := s.rdb.ZRank(ctx, queueKey, token).Result()
	if err == nil {
		position = rank + 1
	} else if !errors.Is(err, redis.Nil) {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}

	writeJSON(w, http.StatusCreated, map[string]any{"queue_token": token, "position": position})
}

// GET /queue/status: ถามว่าถึงคิวหรือยัง (ส่ง token มาใน header X-Queue-Token)
// เช็กคิวก่อน แล้วค่อยเช็กบัตรผ่าน เพราะ token ย้ายได้ทางเดียว: คิว → บัตรผ่าน (แก้ BUG-01)
func (s *server) queueStatus(w http.ResponseWriter, r *http.Request) {
	token := r.Header.Get("X-Queue-Token")
	if token == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "missing X-Queue-Token"})
		return
	}
	ctx := r.Context()

	// 1. ยังอยู่ในคิวไหม
	rank, err := s.rdb.ZRank(ctx, queueKey, token).Result()
	if err == nil {
		writeJSON(w, http.StatusOK, map[string]any{"status": "waiting", "position": rank + 1})
		return
	}
	if !errors.Is(err, redis.Nil) {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}

	// 2. ไม่อยู่ในคิวแล้ว ได้บัตรผ่านหรือยัง
	n, err := s.rdb.Exists(ctx, accessKey(token)).Result()
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	if n == 1 {
		writeJSON(w, http.StatusOK, map[string]any{"status": "admitted", "access_token": token})
		return
	}

	// 3. ไม่อยู่ทั้งสองที่ = token ปลอม หรือบัตรผ่านหมดอายุแล้ว
	writeJSON(w, http.StatusNotFound, map[string]string{"error": "unknown or expired queue token"})
}

// ตัวปล่อยคิว: ทำงานเป็นจังหวะตลอดเวลาที่ server เปิดอยู่
func (s *server) runReleaser(ctx context.Context) {
	ticker := time.NewTicker(s.releaseInterval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if err := s.releaseBatch(ctx); err != nil {
				log.Printf("releaser error: %v", err)
			}
		}
	}
}

// ปล่อยคนหน้าสุดของคิว releaseRate คน และให้บัตรผ่าน
func (s *server) releaseBatch(ctx context.Context) error {
	released, err := releaseQueueScript.Run(ctx, s.rdb,
		[]string{queueKey}, s.releaseRate, int(s.accessTTL.Seconds())).Int()
	if err != nil {
		return err
	}
	if released == 0 {
		return nil
	}

	waiting, _ := s.rdb.ZCard(ctx, queueKey).Result()
	log.Printf("released %d users, %d still waiting", released, waiting)
	return nil
}

// middleware: ครอบ handler ที่ต้องมีบัตรผ่านก่อนเข้า
func (s *server) requireAccess(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !s.waitingRoom {
			next(w, r)
			return
		}
		token := r.Header.Get("X-Access-Token")
		if token == "" {
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "access token required, join the queue first"})
			return
		}
		n, err := s.rdb.Exists(r.Context(), accessKey(token)).Result()
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		if n == 0 {
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "access token invalid or expired"})
			return
		}
		next(w, r)
	}
}
