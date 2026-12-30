package com.cyberops.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.annotation.PreDestroy;
import lombok.Getter;
import lombok.extern.slf4j.Slf4j;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.BinaryMessage;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.WebSocketSession;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Manages live outbound WebSocket connections from private relay agents
 * and bridges SSH TCP sessions to them over multiplexed binary streams.
 *
 * Frame layout: [1-byte type][4-byte big-endian streamId][payload...]
 */
@Component
@Slf4j
public class RelayBridgeManager {

    public static final byte FRAME_OPEN = 0x01;
    public static final byte FRAME_OPEN_OK = 0x02;
    public static final byte FRAME_DATA = 0x03;
    public static final byte FRAME_ERROR = 0x04;
    public static final byte FRAME_CLOSE = 0x05;
    public static final byte FRAME_PING = 0x06;
    public static final byte FRAME_PONG = 0x07;

    private static final int HEADER_SIZE = 5;
    private static final int DATA_CHUNK_SIZE = 16 * 1024;

    private final ConcurrentHashMap<Long, AgentConnection> activeAgents = new ConcurrentHashMap<>();
    private final ExecutorService executor = Executors.newCachedThreadPool();
    private final ObjectMapper objectMapper = new ObjectMapper();

    public void registerAgent(Long agentId, Long userId, WebSocketSession wsSession) {
        AgentConnection conn = new AgentConnection(agentId, userId, wsSession);
        AgentConnection previous = activeAgents.put(agentId, conn);
        if (previous != null && previous.wsSession != wsSession) {
            log.info("Replacing existing connection for relay agent {}", agentId);
            previous.closeAllStreams();
            closeWsQuietly(previous.wsSession, CloseStatus.NORMAL);
        }
        log.info("Relay agent {} connected for user {}", agentId, userId);
    }

    public void unregisterAgent(Long agentId, WebSocketSession wsSession) {
        AgentConnection current = activeAgents.get(agentId);
        if (current != null && current.wsSession == wsSession) {
            if (activeAgents.remove(agentId, current)) {
                current.closeAllStreams();
                log.info("Relay agent {} disconnected", agentId);
            }
        }
    }

    public void disconnectAgent(Long agentId) {
        AgentConnection conn = activeAgents.remove(agentId);
        if (conn != null) {
            conn.closeAllStreams();
            closeWsQuietly(conn.wsSession, new CloseStatus(4001, "Agent revoked or disabled"));
            log.info("Forcibly disconnected relay agent {}", agentId);
        }
    }

    public boolean isOnline(Long agentId) {
        if (agentId == null) return false;
        AgentConnection conn = activeAgents.get(agentId);
        return conn != null && conn.wsSession.isOpen();
    }

    public void handleBinaryFrame(Long agentId, ByteBuffer payload) {
        AgentConnection conn = activeAgents.get(agentId);
        if (conn == null) return;
        if (payload == null || payload.remaining() < HEADER_SIZE) {
            log.warn("Ignoring malformed relay frame from agent {}", agentId);
            return;
        }

        byte type = payload.get();
        int streamId = payload.getInt();
        byte[] body = new byte[payload.remaining()];
        payload.get(body);

        if (type == FRAME_PONG) {
            conn.lastPongAt = System.currentTimeMillis();
            return;
        }
        if (type == FRAME_PING) {
            sendFrameQuietly(conn, FRAME_PONG, 0, new byte[0]);
            return;
        }

        StreamState stream = conn.streams.get(streamId);
        if (stream == null) {
            return;
        }

        switch (type) {
            case FRAME_OPEN_OK -> stream.openFuture.complete(null);
            case FRAME_ERROR -> {
                String msg = body.length > 0
                        ? new String(body, StandardCharsets.UTF_8)
                        : "Remote relay agent failed to connect";
                if (!stream.openFuture.isDone()) {
                    stream.openFuture.completeExceptionally(new IOException(msg));
                }
                conn.streams.remove(streamId);
                stream.closeSocket();
            }
            case FRAME_DATA -> {
                try {
                    stream.writeFromAgent(body);
                } catch (IOException e) {
                    conn.streams.remove(streamId);
                    stream.closeSocket();
                    sendFrameQuietly(conn, FRAME_CLOSE, streamId, new byte[0]);
                }
            }
            case FRAME_CLOSE -> {
                conn.streams.remove(streamId);
                if (!stream.openFuture.isDone()) {
                    stream.openFuture.completeExceptionally(new IOException("Relay stream closed before opening"));
                }
                stream.closeSocket();
            }
            default -> log.warn("Unknown relay frame type {} from agent {}", type, agentId);
        }
    }

    /**
     * Opens a multiplexed TCP stream through the specified relay agent and exposes it
     * on an ephemeral loopback port (127.0.0.1:0) for Apache MINA SSHD.
     */
    public RelayBridge openBridge(Long agentId, Long ownerUserId, String targetHost, int targetPort, long timeoutMs) throws IOException {
        AgentConnection conn = activeAgents.get(agentId);
        if (conn == null || !conn.wsSession.isOpen()) {
            throw new IOException("Private relay agent is offline. Start the agent on your private network and retry.");
        }
        if (!conn.userId.equals(ownerUserId)) {
            throw new SecurityException("Unauthorized access to relay agent");
        }

        int streamId = conn.nextStreamId.getAndIncrement();
        StreamState stream = new StreamState(streamId, conn);
        conn.streams.put(streamId, stream);

        byte[] openJson = objectMapper.writeValueAsBytes(Map.of(
                "host", targetHost,
                "port", targetPort
        ));

        try {
            sendFrame(conn, FRAME_OPEN, streamId, openJson);
            stream.openFuture.get(Math.max(timeoutMs, 3000L), TimeUnit.MILLISECONDS);
        } catch (TimeoutException e) {
            conn.streams.remove(streamId);
            sendFrameQuietly(conn, FRAME_CLOSE, streamId, new byte[0]);
            throw new IOException("Timed out waiting for relay agent to reach " + targetHost + ":" + targetPort, e);
        } catch (ExecutionException e) {
            conn.streams.remove(streamId);
            Throwable cause = e.getCause();
            String msg = (cause != null && cause.getMessage() != null) ? cause.getMessage() : "Relay open failed";
            throw new IOException("Relay error: " + msg, cause);
        } catch (InterruptedException e) {
            conn.streams.remove(streamId);
            Thread.currentThread().interrupt();
            throw new IOException("Interrupted while opening relay stream", e);
        } catch (IOException e) {
            conn.streams.remove(streamId);
            throw e;
        }

        ServerSocket serverSocket = new ServerSocket(0, 1, InetAddress.getLoopbackAddress());
        serverSocket.setSoTimeout((int) Math.min(Math.max(timeoutMs, 5000L), 30000L));
        RelayBridge bridge = new RelayBridge(serverSocket, stream, conn);

        executor.submit(() -> {
            Socket socket = null;
            try {
                socket = serverSocket.accept();
                socket.setTcpNoDelay(true);
                socket.setKeepAlive(true);
                try {
                    serverSocket.close();
                } catch (IOException ignored) {}

                stream.attachSocket(socket);

                InputStream in = socket.getInputStream();
                byte[] buffer = new byte[DATA_CHUNK_SIZE];
                int read;
                while (!stream.closed.get() && (read = in.read(buffer)) != -1) {
                    if (read > 0) {
                        byte[] chunk = new byte[read];
                        System.arraycopy(buffer, 0, chunk, 0, read);
                        sendFrame(conn, FRAME_DATA, streamId, chunk);
                    }
                }
            } catch (IOException e) {
                if (!stream.closed.get()) {
                    log.debug("Relay bridge stream {} ended: {}", streamId, e.getMessage());
                }
            } finally {
                bridge.close();
                if (socket != null && !socket.isClosed()) {
                    try { socket.close(); } catch (IOException ignored) {}
                }
            }
        });

        return bridge;
    }

    @Scheduled(fixedDelay = 25000)
    public void sendHeartbeats() {
        long now = System.currentTimeMillis();
        for (Map.Entry<Long, AgentConnection> entry : activeAgents.entrySet()) {
            AgentConnection conn = entry.getValue();
            if (!conn.wsSession.isOpen() || (now - conn.lastPongAt) > 90_000L) {
                log.warn("Reaping stale relay agent connection {}", entry.getKey());
                if (activeAgents.remove(entry.getKey(), conn)) {
                    conn.closeAllStreams();
                    closeWsQuietly(conn.wsSession, CloseStatus.SESSION_NOT_RELIABLE);
                }
                continue;
            }
            sendFrameQuietly(conn, FRAME_PING, 0, new byte[0]);
        }
    }

    @PreDestroy
    public void shutdown() {
        for (AgentConnection conn : activeAgents.values()) {
            conn.closeAllStreams();
            closeWsQuietly(conn.wsSession, CloseStatus.GOING_AWAY);
        }
        activeAgents.clear();
        executor.shutdownNow();
    }

    private void sendFrame(AgentConnection conn, byte type, int streamId, byte[] body) throws IOException {
        if (!conn.wsSession.isOpen()) {
            throw new IOException("Relay agent WebSocket is closed");
        }
        int bodyLen = body != null ? body.length : 0;
        ByteBuffer buf = ByteBuffer.allocate(HEADER_SIZE + bodyLen);
        buf.put(type);
        buf.putInt(streamId);
        if (bodyLen > 0) {
            buf.put(body);
        }
        buf.flip();
        synchronized (conn.sendLock) {
            if (!conn.wsSession.isOpen()) {
                throw new IOException("Relay agent WebSocket is closed");
            }
            conn.wsSession.sendMessage(new BinaryMessage(buf));
        }
    }

    private void sendFrameQuietly(AgentConnection conn, byte type, int streamId, byte[] body) {
        try {
            sendFrame(conn, type, streamId, body);
        } catch (Exception ignored) {}
    }

    private void closeWsQuietly(WebSocketSession session, CloseStatus status) {
        try {
            if (session != null && session.isOpen()) {
                session.close(status);
            }
        } catch (Exception ignored) {}
    }

    private static final class AgentConnection {
        final Long agentId;
        final Long userId;
        final WebSocketSession wsSession;
        final Object sendLock = new Object();
        final AtomicInteger nextStreamId = new AtomicInteger(1);
        final ConcurrentHashMap<Integer, StreamState> streams = new ConcurrentHashMap<>();
        volatile long lastPongAt = System.currentTimeMillis();

        AgentConnection(Long agentId, Long userId, WebSocketSession wsSession) {
            this.agentId = agentId;
            this.userId = userId;
            this.wsSession = wsSession;
        }

        void closeAllStreams() {
            for (StreamState stream : streams.values()) {
                if (!stream.openFuture.isDone()) {
                    stream.openFuture.completeExceptionally(new IOException("Relay agent disconnected"));
                }
                stream.closeSocket();
            }
            streams.clear();
        }
    }

    private static final class StreamState {
        final int streamId;
        final AgentConnection conn;
        final CompletableFuture<Void> openFuture = new CompletableFuture<>();
        final AtomicBoolean closed = new AtomicBoolean(false);
        final Object ioLock = new Object();
        final ByteArrayOutputStream earlyBuffer = new ByteArrayOutputStream();
        volatile Socket socket;
        volatile OutputStream socketOut;

        StreamState(int streamId, AgentConnection conn) {
            this.streamId = streamId;
            this.conn = conn;
        }

        void attachSocket(Socket s) throws IOException {
            synchronized (ioLock) {
                if (closed.get()) {
                    s.close();
                    return;
                }
                this.socket = s;
                this.socketOut = s.getOutputStream();
                if (earlyBuffer.size() > 0) {
                    this.socketOut.write(earlyBuffer.toByteArray());
                    this.socketOut.flush();
                    earlyBuffer.reset();
                }
            }
        }

        void writeFromAgent(byte[] data) throws IOException {
            if (data == null || data.length == 0) return;
            synchronized (ioLock) {
                if (closed.get()) return;
                if (socketOut != null) {
                    socketOut.write(data);
                    socketOut.flush();
                } else {
                    if (earlyBuffer.size() + data.length > 256 * 1024) {
                        throw new IOException("Relay early buffer overflow");
                    }
                    earlyBuffer.write(data);
                }
            }
        }

        void closeSocket() {
            closed.set(true);
            synchronized (ioLock) {
                earlyBuffer.reset();
                if (socketOut != null) {
                    try { socketOut.close(); } catch (IOException ignored) {}
                    socketOut = null;
                }
                if (socket != null) {
                    try { socket.close(); } catch (IOException ignored) {}
                    socket = null;
                }
            }
        }
    }

    public final class RelayBridge implements AutoCloseable {
        private final ServerSocket serverSocket;
        private final StreamState stream;
        private final AgentConnection conn;
        private final AtomicBoolean bridgeClosed = new AtomicBoolean(false);

        @Getter
        private final int localPort;

        RelayBridge(ServerSocket serverSocket, StreamState stream, AgentConnection conn) {
            this.serverSocket = serverSocket;
            this.stream = stream;
            this.conn = conn;
            this.localPort = serverSocket.getLocalPort();
        }

        @Override
        public void close() {
            if (bridgeClosed.compareAndSet(false, true)) {
                conn.streams.remove(stream.streamId);
                sendFrameQuietly(conn, FRAME_CLOSE, stream.streamId, new byte[0]);
                stream.closeSocket();
                try {
                    if (!serverSocket.isClosed()) {
                        serverSocket.close();
                    }
                } catch (IOException ignored) {}
            }
        }
    }
}
