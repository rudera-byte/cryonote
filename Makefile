.PHONY: build-engine build-web local test

build-engine:
	g++ -O3 -std=c++17 -o engine/cryo_solver engine/cryo_solver.cpp

build-web:
	cd web && npm run build

local: build-engine
	@echo "Starting CryoNote local C++ API (8787) + Vite dev server (5173)..."
	@python3 local_server.py & SERVER_PID=$$!; \
	trap "kill $$SERVER_PID 2>/dev/null || true" EXIT; \
	cd web && npm run dev

test: build-engine
	python3 -m unittest discover -s tests -v
	node --experimental-strip-types tests/test_export.mjs
	node --experimental-strip-types tests/test_optical_record.mjs
