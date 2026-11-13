# Build context is the repository root:
#   docker build -f backend/Dockerfile .
FROM golang:1.25-bookworm AS builder

WORKDIR /src

# CGO is required by go-sqlite3
RUN apt-get update && apt-get install -y --no-install-recommends build-essential && rm -rf /var/lib/apt/lists/*

COPY backend/go.mod backend/go.sum ./
RUN go mod download

COPY backend/ ./
RUN CGO_ENABLED=1 GOOS=linux go build -buildvcs=false -o /out/racklog .

FROM debian:bookworm-slim

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*

COPY --from=builder /out/racklog ./racklog

RUN mkdir -p /app/data /app/export /app/input

EXPOSE 8080

CMD ["./racklog"]
