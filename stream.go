package main

// 🆕 Step 6: Server-Sent Events (SSE)
// เบราว์เซอร์เปิด HTTP connection ยาว ๆ ไว้หนึ่งเส้นที่ GET /events/{id}/stream
// เมื่อที่นั่งเปลี่ยน server จะส่งรายการที่นั่งทั้งหมดลงมาทางเส้นนั้นทันที
// ทุกหน้าที่เปิดอยู่จึงอัปเดตเอง ไม่ต้องถามซ้ำทุก 2 วินาที

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	// handler ของเราส่งข้อความมาที่นี่หลัง hold, release หรือ booking สำเร็จ
	seatsChangedChannel = "seats:changed"
	// Redis ส่งข้อความมาที่นี่เมื่อ key หมดอายุ (ต้องเปิด notify-keyspace-events "Ex")
	expiredChannel = "__keyevent@0__:expired"
)

// hub เก็บ channel ไว้ปลุก SSE connection ที่เปิดอยู่ทีละเส้น
type hub struct {
	mu      sync.Mutex
	clients map[chan struct{}]struct{}
}

func newHub() *hub {
	return &hub{clients: make(map[chan struct{}]struct{})}
}

func (h *hub) subscribe() chan struct{} {
	ch := make(chan struct{}, 1) // buffer 1 ช่อง: เปลี่ยนติดกันหลายครั้งจะรวมเป็นการปลุกครั้งเดียว
	h.mu.Lock()
	h.clients[ch] = struct{}{}
	h.mu.Unlock()
	return ch
}

func (h *hub) unsubscribe(ch chan struct{}) {
	h.mu.Lock()
	delete(h.clients, ch)
	h.mu.Unlock()
}

func (h *hub) broadcast() {
	h.mu.Lock()
	defer h.mu.Unlock()
	for ch := range h.clients {
		select {
		case ch <- struct{}{}:
		default: // client นี้มีการปลุกรออยู่แล้ว ข้ามไป
		}
	}
}

// notifySeatsChanged ส่งผ่าน Redis Pub/Sub (ไม่เรียก hub ตรง ๆ)
// เพื่อให้ Go server ทุกตัวได้ยิน ถ้าวันหนึ่งรันหลายตัว
func (s *server) notifySeatsChanged(ctx context.Context) {
	if err := s.rdb.Publish(ctx, seatsChangedChannel, "1").Err(); err != nil {
		log.Printf("publish seats changed: %v", err)
	}
}

// runSeatEvents รันบน goroutine แยกตลอดอายุของ server
func (s *server) runSeatEvents(ctx context.Context) {
	// E = ช่อง keyevent, x = เหตุการณ์ key หมดอายุ ถ้าไม่เปิด hold ที่หมดเวลา
	// จะไปโผล่บนหน้าเว็บก็ต่อเมื่อมี hold, release หรือ booking ครั้งถัดไป
	if err := s.rdb.ConfigSet(ctx, "notify-keyspace-events", "Ex").Err(); err != nil {
		log.Printf("warning: cannot enable Redis expiry events: %v", err)
	}

	pubsub := s.rdb.Subscribe(ctx, seatsChangedChannel, expiredChannel)
	defer pubsub.Close()

	for msg := range pubsub.Channel() {
		// queue token และ access pass ก็หมดอายุเหมือนกัน แต่มีแค่ key ของ hold ที่ทำให้ผังที่นั่งเปลี่ยน
		if msg.Channel == expiredChannel && !strings.HasPrefix(msg.Payload, "hold:seat:") {
			continue
		}
		s.hub.broadcast()
	}
}

// GET /events/{id}/stream
func (s *server) streamSeats(w http.ResponseWriter, r *http.Request) {
	eventID, err := strconv.Atoi(r.PathValue("id"))
	if err != nil {
		http.Error(w, "invalid event id", http.StatusBadRequest)
		return
	}

	h := w.Header()
	h.Set("Content-Type", "text/event-stream")
	// no-transform: บอก proxy (รวมถึง proxy ของ Next.js) ว่าห้าม gzip response นี้
	// เพราะการบีบอัดจะกักข้อมูลไว้จนกว่า connection จะปิด หน้าเว็บจะไม่ได้อะไรเลย
	h.Set("Cache-Control", "no-cache, no-transform")
	h.Set("Connection", "keep-alive")
	h.Set("X-Accel-Buffering", "no")

	rc := http.NewResponseController(w)
	ctx := r.Context()
	wake := s.hub.subscribe()
	defer s.hub.unsubscribe(wake)

	send := func() error {
		seats, err := s.seatSnapshot(ctx, eventID)
		if err != nil {
			return err
		}
		data, err := json.Marshal(seats)
		if err != nil {
			return err
		}
		if _, err := fmt.Fprintf(w, "event: seats\ndata: %s\n\n", data); err != nil {
			return err
		}
		return rc.Flush()
	}

	// retry: บอกเบราว์เซอร์ให้ต่อใหม่หลัง 2 วินาทีถ้า connection หลุด
	fmt.Fprint(w, "retry: 2000\n\n")
	if err := send(); err != nil {
		log.Printf("sse first send: %v", err)
		return
	}

	// ส่งบรรทัด comment ทุก 15 วินาที กัน proxy ตัด connection ที่เงียบนาน
	heartbeat := time.NewTicker(15 * time.Second)
	defer heartbeat.Stop()

	for {
		select {
		case <-ctx.Done(): // เบราว์เซอร์ปิดหน้าไปแล้ว
			return
		case <-wake:
			if err := send(); err != nil {
				if ctx.Err() == nil {
					log.Printf("sse send: %v", err)
				}
				return
			}
		case <-heartbeat.C:
			if _, err := fmt.Fprint(w, ": ping\n\n"); err != nil {
				return
			}
			if err := rc.Flush(); err != nil {
				return
			}
		}
	}
}
