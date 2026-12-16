#!/bin/sh
set -eu
exec node scripts/sync.ts - --dry-run
