#!/bin/sh
set -eu
exec node scripts/collect.ts "$@"
