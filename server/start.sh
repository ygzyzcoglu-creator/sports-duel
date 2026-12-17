#!/bin/sh
# Container start: load/refresh the card catalog (idempotent), then run the server.
# Both steps apply pending database migrations first.
set -e
node dist/seed.js
exec node dist/index.js
