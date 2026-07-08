#!/usr/bin/env bash
# Stage 1 harness gate for video_agent (test-skill).
#   Gate A: all tests green
#   Gate B: coverage on core/
set -euo pipefail
cd "$(dirname "$0")"

echo "== Gate A+B: tests + coverage =="
python3 -m pytest tests/ --cov=core --cov=modules --cov-report=term-missing

echo
echo "Harness green. (Gate C mutation smoke is run ad-hoc; see commit notes.)"
