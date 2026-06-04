# LeadGuard Call Center v2.0 — Production Ready

A **production-grade**, full-stack call center lead management system with **PostgreSQL**, **JWT authentication**, **2FA**, **IP whitelisting**, **immutable audit logs**, and **real-time updates**.

---

## Architecture

```
LeadGuard/
├── server/                      # Backend API
│   ├── server.js                # Express + Socket.io + HTTPS
│   ├── config.js                # Environment configuration
│   ├── db/
│   │   ├── postgres.js          # PostgreSQL connection pool
│   │   ├── migrations.js        # Database migration system
│   │   └── seed.js              # Demo data seeding
│   ├── middleware/
│   │   └── auth.js              # JWT + Session + IP checks
│   ├── routes/
│   │   ├── auth.js              # Login, 2FA, logout, password change
│   │   ├── users.js             # User CRUD
│   │   ├── campaigns.js         # Campaign CRUD
│   │   ├── leads.js             # Lead queue, lock, reveal, import
│   │   ├── attempts.js          # Call status submissions
│   │   ├── audit.js             # Immutable audit logs
│   │   ├── alerts.js            # Security alerts
│   │   ├── dashboard.js         # Analytics & stats
│   │   ├── export.js            # CSV export
│   │   ├── settings.js          # Policy settings
│   │   └── ip-whitelist.js      # IP restriction management
│   └── utils/
│       ├── security.js          # Password validation, IP check
│       └── backup.js            # Automated pg_dump backups
├── public/                      # Frontend SPA
│   ├── login.html               # Secure login with 2FA
│   ├── index.html               # Main application
│   ├── css/styles.css           # Responsive UI
│   └── js/
│       ├── api.js               # REST API client
│       ├── auth.js              # Auth + idle timeout
│       ├── dashboard.js         # Chart.js analytics
│       └── app.js               # Main application logic
├── .env                         # Environment variables
├── package.json
└── README.md
```

---

## Production Features

### Security
- **JWT Authentication** with server-side session tracking (revocable tokens)
- **bcrypt password hashing** (12 rounds)
- **Strong password policy** (8+ chars, uppercase, lowercase, number, special)
- **TOTP 2FA** (Google Authenticator compatible)
- **IP Whitelist** — restrict logins to office IPs only
- **Rate limiting** — 300 req/15min general, 10 req/15min for login
- **Helmet.js** security headers + CSP
- **Immutable audit logs** with IP + user agent tracking
- **Manual copy blocking** with security alerts
- **Session idle timeout** — auto logout after 15 min inactivity
- **Input validation** via express-validator

### Database
- **PostgreSQL** — production-grade relational database
- **Migration system** — versioned schema changes
- **Database indexes** — optimized for lead queue, audit, alerts
- **Automated backups** — pg_dump every 24 hours with 7-day retention

### Real-time
- **Socket.io** live events for lead locks, reveals, imports
- **Connection status indicator**

### Monitoring
- **Health check endpoint** (`/health`)
- **Graceful shutdown** on SIGTERM/SIGINT

---

## Quick Start

### Prerequisites
- Node.js 18+
- PostgreSQL 14+

### 1. Install Dependencies

```bash
npm install
```

### 2. Configure Environment

Edit `.env`:

```env
NODE_ENV=production
PORT=8765

# PostgreSQL
DB_HOST=localhost
DB_PORT=5432
DB_NAME=leadguard
DB_USER=postgres
DB_PASSWORD=your_password

# Security
JWT_SECRET=your-super-secret-key-min-32-chars
BCRYPT_ROUNDS=12

# 2FA
TOTP_ISSUER=LeadGuard

# IP Whitelist (comma-separated, empty = allow all)
ALLOWED_IPS=

# Backup
BACKUP_ENABLED=true
BACKUP_DIR=./backups
```

### 3. Create PostgreSQL Database

```bash
psql -U postgres -c "CREATE DATABASE leadguard;"
```

### 4. Start Server

```bash
npm start
```

Open: **http://127.0.0.1:8765**

---

## Demo Accounts

| Email | Password | Role |
|-------|----------|------|
| sohail@leadguard.com | admin123 | Super Admin |
| admin@leadguard.com | admin123 | Super Admin |
| manager@leadguard.com | manager123 | Manager |
| agent1@leadguard.com | agent123 | Agent |
| auditor@leadguard.com | auditor123 | Auditor |

---

## API Endpoints

| Endpoint | Method | Auth | Description |
|----------|--------|------|-------------|
| `/api/auth/login` | POST | No | Step 1: Email + Password |
| `/api/auth/login/2fa` | POST | No | Step 2: TOTP Code |
| `/api/auth/logout` | POST | Yes | Revoke session |
| `/api/auth/me` | GET | Yes | Current user |
| `/api/auth/2fa/setup` | POST | Yes | Generate 2FA QR |
| `/api/auth/2fa/enable` | POST | Yes | Enable 2FA |
| `/api/auth/2fa/disable` | POST | Yes | Disable 2FA |
| `/api/auth/change-password` | POST | Yes | Change password |
| `/api/users` | GET/POST | Yes | List / create users |
| `/api/campaigns` | GET/POST | Yes | List / create campaigns |
| `/api/leads` | GET | Yes | List leads (search, filter) |
| `/api/leads/next` | POST | Yes | Get & lock next lead |
| `/api/leads/:id/reveal` | POST | Yes | Reveal phone number |
| `/api/leads/import` | POST | Yes | CSV import |
| `/api/attempts` | GET/POST | Yes | Call attempts |
| `/api/audit` | GET | Yes | Audit logs |
| `/api/alerts` | GET/PUT | Yes | Security alerts |
| `/api/settings` | GET/PUT | Yes | Policy settings |
| `/api/ip-whitelist` | GET/POST | Yes | IP restrictions |
| `/api/dashboard/stats` | GET | Yes | System stats |
| `/api/export/leads` | GET | Yes | CSV download |
| `/health` | GET | No | Health check |

---

## Deployment Options

### Option A: VPS (Recommended for Production)

```bash
# Ubuntu server
sudo apt update && sudo apt install -y nodejs npm postgresql nginx

# Clone & setup
git clone <repo>
cd leadguard
npm install

# Setup PostgreSQL
sudo -u postgres psql -c "CREATE DATABASE leadguard;"
sudo -u postgres psql -c "CREATE USER leadguard WITH PASSWORD 'strong_password';"
sudo -u postgres psql -c "GRANT ALL PRIVILEGES ON DATABASE leadguard TO leadguard;"

# Configure .env
# Set HTTPS_ENABLED=true with proper SSL certs
# Set strong JWT_SECRET
# Set ALLOWED_IPS for office network

# Setup SSL (Let's Encrypt)
sudo certbot certonly --standalone -d your-domain.com

# Setup Nginx reverse proxy
# Setup PM2 for process management
npm install -g pm2
pm2 start server/server.js --name leadguard
pm2 save
pm2 startup
```

### Option B: Docker (Coming Soon)

```bash
# docker-compose up -d
```

### Option C: Render/Railway (Free Tier)

1. Push to GitHub
2. Connect to Render.com
3. Add PostgreSQL addon
4. Set environment variables
5. Auto-deploy

---

## Security Checklist Before Going Live

- [ ] Change `JWT_SECRET` to a strong random string (64+ chars)
- [ ] Set `HTTPS_ENABLED=true` with valid SSL certificates
- [ ] Configure `ALLOWED_IPS` with office IP addresses
- [ ] Enable 2FA for all admin accounts
- [ ] Change all demo passwords
- [ ] Set strong database password
- [ ] Enable firewall (ufw) — allow only 80, 443, 22
- [ ] Set up daily off-site backups
- [ ] Configure log rotation
- [ ] Remove `.env` from version control
- [ ] Enable PostgreSQL SSL

---

## What Changed from MVP v1.0

| Feature v1.0 | Production v2.0 |
|-------------|-----------------|
| localStorage | PostgreSQL database |
| Dropdown "login" | Real JWT + bcrypt + sessions |
| No 2FA | TOTP 2FA (Google Authenticator) |
| No IP restriction | IP whitelist (DB + env) |
| Client-side audit | Immutable server-side audit logs |
| Weak passwords | Strong password validation |
| No timeout | 15-min idle auto-logout |
| SQLite | PostgreSQL with migrations |
| No backups | Automated pg_dump backups |
| No HTTPS | HTTPS support ready |
| Basic rate limit | Advanced rate limiting |
| No health check | `/health` endpoint |
| Hardcoded secrets | `.env` configuration |
| No graceful shutdown | SIGTERM/SIGINT handling |

---

## License

MIT
