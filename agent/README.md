# CyberOps Private Relay Agent (Go)

A tiny, zero-dependency Go binary that connects **outbound** over `wss://` to your CyberOps backend so you can manage servers inside **Tailscale (`100.64.0.0/10`), ZeroTier, WireGuard, home LAN (`192.168.x.x`), or NAT** without opening inbound ports or sharing VPN keys.

## Build (zero external dependencies)

```bash
cd agent

# Current platform
go build -o cyberops-agent .

# Cross-compile static binaries
GOOS=linux   GOARCH=amd64 go build -ldflags="-s -w" -o cyberops-agent-linux-amd64 .
GOOS=linux   GOARCH=arm64 go build -ldflags="-s -w" -o cyberops-agent-linux-arm64 .
GOOS=darwin  GOARCH=arm64 go build -ldflags="-s -w" -o cyberops-agent-darwin-arm64 .
GOOS=windows GOARCH=amd64 go build -ldflags="-s -w" -o cyberops-agent.exe .
```

## Run

1. In CyberOps, open **Private Agents** → create a new agent → copy the one-time pairing token.
2. Run **one** of these inside your private network:

```bash
# Single standalone machine (default allows 127.0.0.1 / ::1 only)
./cyberops-agent --server wss://YOUR-BACKEND-URL --token <PAIRING_TOKEN>

# Bridge / jump host for your whole Tailscale + home LAN
./cyberops-agent --server wss://YOUR-BACKEND-URL \
  --token <PAIRING_TOKEN> \
  --allow-cidr 100.64.0.0/10,192.168.1.0/24

# Pass token via env var instead of CLI args (keeps token out of `ps`)
CYBEROPS_AGENT_TOKEN=<PAIRING_TOKEN> ./cyberops-agent \
  --server wss://YOUR-BACKEND-URL \
  --allow-cidr 100.64.0.0/10
```

3. In CyberOps → **Add Server** → set **Connection Mode** to **Via Private Agent**, pick your agent, and enter the private IP & port (e.g. `100.72.241.78:8022`).

## Flags

| Flag | Default | Description |
| :--- | :--- | :--- |
| `--server` | *(required)* | CyberOps backend URL (`wss://...`, `https://...`, or `http://localhost:8080`) |
| `--token` | `$CYBEROPS_AGENT_TOKEN` | One-time pairing token from CyberOps |
| `--allow-cidr` | `127.0.0.1/32,::1/128` | Comma-separated allowed target IPs or CIDRs |
| `--allow-ports` | *(all ports)* | Optional comma-separated allowed target ports (e.g. `22,8022`) |
| `--allow-all` | `false` | Allow dialing any TCP host reachable from this machine |
| `--insecure` | `false` | Skip TLS verification (local dev only) |
