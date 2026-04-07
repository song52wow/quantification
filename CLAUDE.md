# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Quantitative automated spot trading system for OKX exchange. Users create trading tasks with technical indicator conditions; a cron-based engine evaluates conditions every minute and places orders automatically with take-profit/stop-loss management.

## Development Commands

```bash
# Setup (requires external sync-indicator service on port 3001)
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env

# Backend
cd backend && npm install
npm start          # production
npm run dev        # --watch mode

# Frontend
cd frontend && npm install
npm run dev        # Vite dev server on :5173
npm run build      # production build to frontend/dist/

# Debug scripts (run from backend/)
node debug_indicators.js      # print indicator values for BTC-USDT
node verify_indicators.js     # test if trading conditions trigger
```

## Architecture

### Backend (Node.js + Express + SQLite)

- **Entry**: `backend/src/index.js` — initializes DB, mounts routes, starts cron scheduler
- **Routes** (`backend/src/routes/`): REST API for tasks, orders, apikeys, indicators, notification
- **Services** (`backend/src/services/`):
  - `taskRunner.js` — core engine: cron job (`* * * * *`) evaluates strategy conditions, places orders, manages TP/SL
  - `okx.js` — OKX REST API client with HMAC-SHA256 signing, simulated mode support
  - `indicator.js` — HTTP client for external sync-indicator service, converts frontend conditions to query params
  - `telegram.js` — Telegram Bot API notifications on task success/failure
- **Database** (`backend/src/models/db.js`): SQLite with WAL mode, 5 tables (api_keys, tasks, orders, task_logs, notification_config). Schema created via `CREATE TABLE IF NOT EXISTS` on startup — no migration system.

### Frontend (React 18 + Vite + React Router v6)

- **Pages** (`frontend/src/pages/`): TaskList, TaskForm (create/edit with strategy builder), TaskDetail, ApiKeyConfig, NotificationConfig
- **API layer** (`frontend/src/services/api.js`): centralized Axios instance, 4 API groups (task, order, apiKey, indicator)
- **State**: local useState/useEffect per page, no global state library. TaskDetail polls every 10s.
- **Styling**: pure CSS with custom properties in `index.css`, no framework

### Data Flow

Frontend → Vite proxy (`/api`) → Express backend → (1) SQLite for persistence, (2) sync-indicator service for market data, (3) OKX API for order execution

### Strategy Engine

Strategy config is a JSON object stored in `tasks.strategy_config` with:
- `conditions[]`: each has `indicator` (RSI/EMA/MACD/BB/VOLUME/ATR/ADX etc.), `operator`, `value`, `params`
- `logic`: "AND" or "OR" combining conditions

TP/SL modes (`tp_sl_mode`): mode_a (SL at entry low - 0.2%, trailing TP at 2x ATR) or mode_b (SL at entry low - 0.3%, trailing TP at 3x ATR)

## Key Safety Behaviors

- 5-minute debounce per task prevents duplicate orders
- Auto-pause after 5 consecutive failures
- API keys encrypted with AES (CryptoJS) before SQLite storage, never returned in plaintext
- Simulated mode available for testing without real trades
