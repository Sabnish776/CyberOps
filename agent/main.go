package main

import (
	"bufio"
	"crypto/rand"
	"crypto/sha1"
	"crypto/tls"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

const (
	frameOpen   byte = 0x01
	frameOpenOK byte = 0x02
	frameData   byte = 0x03
	frameError  byte = 0x04
	frameClose  byte = 0x05
	framePing   byte = 0x06
	framePong   byte = 0x07

	wsOpContinuation byte = 0x0
	wsOpText         byte = 0x1
	wsOpBinary       byte = 0x2
	wsOpClose        byte = 0x8
	wsOpPing         byte = 0x9
	wsOpPong         byte = 0xA

	headerSize      = 5
	dataChunkSize   = 16 * 1024
	wsGUID          = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
	maxFramePayload = 256 * 1024
)

type openRequest struct {
	Host string `json:"host"`
	Port int    `json:"port"`
}

type targetPolicy struct {
	allowAll     bool
	allowedCIDRs []*net.IPNet
	allowedPorts map[int]bool
}

func (p *targetPolicy) isAllowed(host string, port int) (string, error) {
	if port < 1 || port > 65535 {
		return "", fmt.Errorf("invalid target port %d", port)
	}
	if len(p.allowedPorts) > 0 && !p.allowedPorts[port] {
		return "", fmt.Errorf("port %d is not in --allow-ports policy", port)
	}

	cleanHost := strings.Trim(strings.TrimSpace(host), "[]")
	if cleanHost == "" {
		return "", errors.New("empty target host")
	}

	if p.allowAll {
		return net.JoinHostPort(cleanHost, strconv.Itoa(port)), nil
	}

	var ips []net.IP
	if parsed := net.ParseIP(cleanHost); parsed != nil {
		ips = []net.IP{parsed}
	} else {
		resolved, err := net.LookupIP(cleanHost)
		if err != nil || len(resolved) == 0 {
			return "", fmt.Errorf("could not resolve host %s: %v", cleanHost, err)
		}
		ips = resolved
	}

	for _, ip := range ips {
		for _, cidr := range p.allowedCIDRs {
			if cidr.Contains(ip) {
				return net.JoinHostPort(ip.String(), strconv.Itoa(port)), nil
			}
		}
	}

	return "", fmt.Errorf("target %s is blocked by --allow-cidr policy (restart agent with --allow-cidr matching your network)", cleanHost)
}

type wsClient struct {
	conn    net.Conn
	reader  *bufio.Reader
	writeMu sync.Mutex
	closed  bool
	closeMu sync.Mutex
}

var errAuthRejected = errors.New("authentication rejected (HTTP 401)")

func dialWebSocket(rawURL, token string, insecureTLS bool) (*wsClient, error) {
	u, err := normalizeAgentURL(rawURL)
	if err != nil {
		return nil, err
	}

	port := u.Port()
	if port == "" {
		if u.Scheme == "wss" {
			port = "443"
		} else {
			port = "80"
		}
	}
	addr := net.JoinHostPort(u.Hostname(), port)

	dialer := &net.Dialer{Timeout: 15 * time.Second, KeepAlive: 30 * time.Second}
	var conn net.Conn
	if u.Scheme == "wss" {
		tlsCfg := &tls.Config{
			ServerName:         u.Hostname(),
			InsecureSkipVerify: insecureTLS,
		}
		conn, err = tls.DialWithDialer(dialer, "tcp", addr, tlsCfg)
	} else {
		conn, err = dialer.Dial("tcp", addr)
	}
	if err != nil {
		return nil, err
	}

	keyBytes := make([]byte, 16)
	if _, err := rand.Read(keyBytes); err != nil {
		_ = conn.Close()
		return nil, err
	}
	wsKey := base64.StdEncoding.EncodeToString(keyBytes)

	requestPath := u.RequestURI()
	var req strings.Builder
	req.WriteString("GET " + requestPath + " HTTP/1.1\r\n")
	req.WriteString("Host: " + u.Host + "\r\n")
	req.WriteString("Upgrade: websocket\r\n")
	req.WriteString("Connection: Upgrade\r\n")
	req.WriteString("Sec-WebSocket-Key: " + wsKey + "\r\n")
	req.WriteString("Sec-WebSocket-Version: 13\r\n")
	req.WriteString("Authorization: Bearer " + token + "\r\n")
	req.WriteString("\r\n")

	if err := conn.SetDeadline(time.Now().Add(15 * time.Second)); err != nil {
		_ = conn.Close()
		return nil, err
	}
	if _, err := io.WriteString(conn, req.String()); err != nil {
		_ = conn.Close()
		return nil, err
	}

	reader := bufio.NewReaderSize(conn, 64*1024)
	resp, err := http.ReadResponse(reader, &http.Request{Method: http.MethodGet})
	if err != nil {
		_ = conn.Close()
		return nil, fmt.Errorf("failed reading handshake response: %w", err)
	}
	_ = resp.Body.Close()

	if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
		_ = conn.Close()
		return nil, fmt.Errorf("%w: status %d", errAuthRejected, resp.StatusCode)
	}
	if resp.StatusCode != http.StatusSwitchingProtocols {
		_ = conn.Close()
		return nil, fmt.Errorf("unexpected handshake status: %s", resp.Status)
	}

	expectedAccept := computeAcceptKey(wsKey)
	if resp.Header.Get("Sec-WebSocket-Accept") != expectedAccept {
		_ = conn.Close()
		return nil, errors.New("invalid Sec-WebSocket-Accept header")
	}

	_ = conn.SetDeadline(time.Time{})
	return &wsClient{conn: conn, reader: reader}, nil
}

func normalizeAgentURL(raw string) (*url.URL, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return nil, errors.New("--server URL is required")
	}
	if !strings.Contains(trimmed, "://") {
		trimmed = "wss://" + trimmed
	}
	u, err := url.Parse(trimmed)
	if err != nil {
		return nil, err
	}
	switch strings.ToLower(u.Scheme) {
	case "https":
		u.Scheme = "wss"
	case "http":
		u.Scheme = "ws"
	case "ws", "wss":
	default:
		return nil, fmt.Errorf("unsupported URL scheme: %s", u.Scheme)
	}
	if u.Path == "" || u.Path == "/" {
		u.Path = "/ws/agent"
	}
	return u, nil
}

func computeAcceptKey(key string) string {
	h := sha1.New()
	_, _ = h.Write([]byte(key + wsGUID))
	return base64.StdEncoding.EncodeToString(h.Sum(nil))
}

func (c *wsClient) writeFrame(opcode byte, payload []byte) error {
	c.writeMu.Lock()
	defer c.writeMu.Unlock()

	if c.isClosed() {
		return net.ErrClosed
	}

	var header []byte
	header = append(header, 0x80|opcode) // FIN = 1

	length := len(payload)
	switch {
	case length < 126:
		header = append(header, 0x80|byte(length)) // MASK = 1
	case length <= 65535:
		header = append(header, 0x80|126, byte(length>>8), byte(length))
	default:
		header = append(header, 0x80|127)
		lenBuf := make([]byte, 8)
		binary.BigEndian.PutUint64(lenBuf, uint64(length))
		header = append(header, lenBuf...)
	}

	maskKey := make([]byte, 4)
	if _, err := rand.Read(maskKey); err != nil {
		return err
	}
	header = append(header, maskKey...)

	masked := make([]byte, length)
	for i := 0; i < length; i++ {
		masked[i] = payload[i] ^ maskKey[i%4]
	}

	_ = c.conn.SetWriteDeadline(time.Now().Add(20 * time.Second))
	if _, err := c.conn.Write(header); err != nil {
		return err
	}
	if length > 0 {
		if _, err := c.conn.Write(masked); err != nil {
			return err
		}
	}
	return nil
}

func (c *wsClient) readRawFrame() (fin bool, opcode byte, payload []byte, err error) {
	hdr := make([]byte, 2)
	if _, err = io.ReadFull(c.reader, hdr); err != nil {
		return false, 0, nil, err
	}
	fin = (hdr[0] & 0x80) != 0
	opcode = hdr[0] & 0x0F
	masked := (hdr[1] & 0x80) != 0
	length := uint64(hdr[1] & 0x7F)

	switch length {
	case 126:
		ext := make([]byte, 2)
		if _, err = io.ReadFull(c.reader, ext); err != nil {
			return false, 0, nil, err
		}
		length = uint64(binary.BigEndian.Uint16(ext))
	case 127:
		ext := make([]byte, 8)
		if _, err = io.ReadFull(c.reader, ext); err != nil {
			return false, 0, nil, err
		}
		length = binary.BigEndian.Uint64(ext)
	}

	if length > maxFramePayload {
		return false, 0, nil, fmt.Errorf("frame payload too large: %d bytes", length)
	}

	var maskKey [4]byte
	if masked {
		if _, err = io.ReadFull(c.reader, maskKey[:]); err != nil {
			return false, 0, nil, err
		}
	}

	payload = make([]byte, length)
	if length > 0 {
		if _, err = io.ReadFull(c.reader, payload); err != nil {
			return false, 0, nil, err
		}
		if masked {
			for i := range payload {
				payload[i] ^= maskKey[i%4]
			}
		}
	}

	return fin, opcode, payload, nil
}

func (c *wsClient) sendRelayFrame(frameType byte, streamID uint32, body []byte) error {
	buf := make([]byte, headerSize+len(body))
	buf[0] = frameType
	binary.BigEndian.PutUint32(buf[1:5], streamID)
	copy(buf[5:], body)
	return c.writeFrame(wsOpBinary, buf)
}

func (c *wsClient) isClosed() bool {
	c.closeMu.Lock()
	defer c.closeMu.Unlock()
	return c.closed
}

func (c *wsClient) close() {
	c.closeMu.Lock()
	if c.closed {
		c.closeMu.Unlock()
		return
	}
	c.closed = true
	c.closeMu.Unlock()

	_ = c.writeFrame(wsOpClose, []byte{0x03, 0xE8})
	_ = c.conn.Close()
}

type streamSession struct {
	mu     sync.Mutex
	conn   net.Conn
	closed bool
}

func (s *streamSession) write(data []byte) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed || s.conn == nil {
		return net.ErrClosed
	}
	_, err := s.conn.Write(data)
	return err
}

func (s *streamSession) close() {
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return
	}
	s.closed = true
	conn := s.conn
	s.conn = nil
	s.mu.Unlock()
	if conn != nil {
		_ = conn.Close()
	}
}

func runSession(serverURL, token string, policy *targetPolicy, insecureTLS bool, stopCh <-chan struct{}) error {
	ws, err := dialWebSocket(serverURL, token, insecureTLS)
	if err != nil {
		return err
	}
	defer ws.close()

	log.Printf("Connected to CyberOps relay at %s", serverURL)

	var streamsMu sync.Mutex
	streams := make(map[uint32]*streamSession)

	cleanupStreams := func() {
		streamsMu.Lock()
		defer streamsMu.Unlock()
		for id, st := range streams {
			st.close()
			delete(streams, id)
		}
	}
	defer cleanupStreams()

	done := make(chan struct{})
	defer close(done)

	go func() {
		select {
		case <-stopCh:
			ws.close()
		case <-done:
		}
	}()

	var fragBuf []byte
	var fragActive bool

	for {
		fin, opcode, payload, err := ws.readRawFrame()
		if err != nil {
			return err
		}

		switch opcode {
		case wsOpPing:
			_ = ws.writeFrame(wsOpPong, payload)
			continue
		case wsOpPong:
			continue
		case wsOpClose:
			return errors.New("server closed WebSocket connection")
		case wsOpText:
			continue
		case wsOpBinary:
			if !fin {
				fragBuf = append([]byte(nil), payload...)
				fragActive = true
				continue
			}
			fragActive = false
		case wsOpContinuation:
			if !fragActive {
				continue
			}
			fragBuf = append(fragBuf, payload...)
			if len(fragBuf) > maxFramePayload {
				return errors.New("fragmented frame exceeded max payload size")
			}
			if !fin {
				continue
			}
			payload = fragBuf
			fragBuf = nil
			fragActive = false
		default:
			continue
		}

		if len(payload) < headerSize {
			continue
		}
		fType := payload[0]
		streamID := binary.BigEndian.Uint32(payload[1:5])
		body := payload[5:]

		switch fType {
		case framePing:
			_ = ws.sendRelayFrame(framePong, 0, nil)
		case framePong:
			// keepalive ack
		case frameOpen:
			go handleOpen(ws, policy, &streamsMu, streams, streamID, body)
		case frameData:
			streamsMu.Lock()
			st := streams[streamID]
			streamsMu.Unlock()
			if st != nil {
				if err := st.write(body); err != nil {
					streamsMu.Lock()
					delete(streams, streamID)
					streamsMu.Unlock()
					st.close()
					_ = ws.sendRelayFrame(frameClose, streamID, nil)
				}
			}
		case frameClose:
			streamsMu.Lock()
			st := streams[streamID]
			delete(streams, streamID)
			streamsMu.Unlock()
			if st != nil {
				st.close()
			}
		}
	}
}

func handleOpen(ws *wsClient, policy *targetPolicy, mu *sync.Mutex, streams map[uint32]*streamSession, streamID uint32, body []byte) {
	var req openRequest
	if err := json.Unmarshal(body, &req); err != nil {
		_ = ws.sendRelayFrame(frameError, streamID, []byte("invalid OPEN payload"))
		return
	}

	dialAddr, err := policy.isAllowed(req.Host, req.Port)
	if err != nil {
		log.Printf("[stream %d] DENIED %s:%d - %v", streamID, req.Host, req.Port, err)
		_ = ws.sendRelayFrame(frameError, streamID, []byte(err.Error()))
		return
	}

	targetConn, err := net.DialTimeout("tcp", dialAddr, 10*time.Second)
	if err != nil {
		log.Printf("[stream %d] DIAL FAILED %s:%d - %v", streamID, req.Host, req.Port, err)
		_ = ws.sendRelayFrame(frameError, streamID, []byte(fmt.Sprintf("could not connect to %s:%d: %v", req.Host, req.Port, err)))
		return
	}
	if tcp, ok := targetConn.(*net.TCPConn); ok {
		_ = tcp.SetNoDelay(true)
		_ = tcp.SetKeepAlive(true)
	}

	st := &streamSession{conn: targetConn}
	mu.Lock()
	streams[streamID] = st
	mu.Unlock()

	if err := ws.sendRelayFrame(frameOpenOK, streamID, nil); err != nil {
		mu.Lock()
		delete(streams, streamID)
		mu.Unlock()
		st.close()
		return
	}

	log.Printf("[stream %d] OPEN %s:%d", streamID, req.Host, req.Port)

	buf := make([]byte, dataChunkSize)
	for {
		n, err := targetConn.Read(buf)
		if n > 0 {
			if sendErr := ws.sendRelayFrame(frameData, streamID, buf[:n]); sendErr != nil {
				break
			}
		}
		if err != nil {
			break
		}
	}

	mu.Lock()
	delete(streams, streamID)
	mu.Unlock()
	st.close()
	_ = ws.sendRelayFrame(frameClose, streamID, nil)
	log.Printf("[stream %d] CLOSED %s:%d", streamID, req.Host, req.Port)
}

func parsePolicy(allowCIDRsRaw, allowPortsRaw string, allowAll bool) (*targetPolicy, error) {
	policy := &targetPolicy{
		allowAll:     allowAll,
		allowedPorts: make(map[int]bool),
	}

	if !allowAll {
		for _, part := range strings.Split(allowCIDRsRaw, ",") {
			cidrStr := strings.TrimSpace(part)
			if cidrStr == "" {
				continue
			}
			if !strings.Contains(cidrStr, "/") {
				ip := net.ParseIP(cidrStr)
				if ip == nil {
					return nil, fmt.Errorf("invalid IP/CIDR entry: %s", cidrStr)
				}
				if ip.To4() != nil {
					cidrStr += "/32"
				} else {
					cidrStr += "/128"
				}
			}
			_, ipNet, err := net.ParseCIDR(cidrStr)
			if err != nil {
				return nil, fmt.Errorf("invalid CIDR %q: %w", cidrStr, err)
			}
			policy.allowedCIDRs = append(policy.allowedCIDRs, ipNet)
		}
		if len(policy.allowedCIDRs) == 0 {
			return nil, errors.New("at least one --allow-cidr entry is required (or pass --allow-all)")
		}
	}

	if strings.TrimSpace(allowPortsRaw) != "" {
		for _, part := range strings.Split(allowPortsRaw, ",") {
			pStr := strings.TrimSpace(part)
			if pStr == "" {
				continue
			}
			port, err := strconv.Atoi(pStr)
			if err != nil || port < 1 || port > 65535 {
				return nil, fmt.Errorf("invalid port in --allow-ports: %s", pStr)
			}
			policy.allowedPorts[port] = true
		}
	}

	return policy, nil
}

func main() {
	serverFlag := flag.String("server", "", "CyberOps backend URL (e.g. wss://api.example.com or http://localhost:8080)")
	tokenFlag := flag.String("token", os.Getenv("CYBEROPS_AGENT_TOKEN"), "Pairing token from CyberOps Private Agents (or CYBEROPS_AGENT_TOKEN env var)")
	allowCIDRs := flag.String("allow-cidr", "127.0.0.1/32,::1/128", "Comma-separated allowed target CIDRs/IPs (e.g. 100.64.0.0/10,192.168.1.0/24)")
	allowPorts := flag.String("allow-ports", "", "Optional comma-separated allowed target ports (empty = allow all ports on allowed IPs)")
	allowAll := flag.Bool("allow-all", false, "Allow dialing any host/IP reachable from this machine")
	insecureTLS := flag.Bool("insecure", false, "Skip TLS certificate verification (dev only)")
	flag.Parse()

	if strings.TrimSpace(*serverFlag) == "" || strings.TrimSpace(*tokenFlag) == "" {
		fmt.Fprintln(os.Stderr, "Usage: cyberops-agent --server wss://your-backend --token <PAIRING_TOKEN> [--allow-cidr 100.64.0.0/10,192.168.1.0/24]")
		flag.PrintDefaults()
		os.Exit(1)
	}

	policy, err := parsePolicy(*allowCIDRs, *allowPorts, *allowAll)
	if err != nil {
		log.Fatalf("Invalid target policy: %v", err)
	}

	if *allowAll {
		log.Println("WARNING: --allow-all is enabled; CyberOps can dial any TCP host reachable from this machine.")
	} else {
		log.Printf("Target allow-list: %s", *allowCIDRs)
	}

	stopCh := make(chan struct{})
	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, os.Interrupt, syscall.SIGTERM)
	go func() {
		<-sigCh
		log.Println("Shutting down relay agent...")
		close(stopCh)
	}()

	backoff := time.Second
	const maxBackoff = 30 * time.Second

	for {
		select {
		case <-stopCh:
			return
		default:
		}

		start := time.Now()
		err := runSession(*serverFlag, strings.TrimSpace(*tokenFlag), policy, *insecureTLS, stopCh)
		if errors.Is(err, errAuthRejected) {
			log.Fatalf("Relay token rejected (%v). Check or regenerate your token in CyberOps.", err)
		}

		select {
		case <-stopCh:
			return
		default:
		}

		if time.Since(start) > 15*time.Second {
			backoff = time.Second
		}
		log.Printf("Disconnected (%v). Reconnecting in %v...", err, backoff)
		select {
		case <-stopCh:
			return
		case <-time.After(backoff):
		}
		backoff *= 2
		if backoff > maxBackoff {
			backoff = maxBackoff
		}
	}
}
