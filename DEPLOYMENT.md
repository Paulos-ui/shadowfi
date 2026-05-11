# ShadowFi — Deployment Guide

## Architecture (what deploys where)

```
┌──────────────────────────────────────────────────────┐
│               VERCEL  (one deployment)               │
│                                                      │
│  pages/          → Frontend (React / Next.js)        │
│  pages/api/      → Backend (serverless functions)    │
│                                                      │
│  /api/health              health check               │
│  /api/encrypt/session     FHE session init           │
│  /api/encrypt/health      homomorphic health compute │
│  /api/encrypt/prove       Groth16 adequacy proof     │
│  /api/encrypt/liquidation-check  liquidation eval    │
│  /api/ika/create          dWallet creation           │
│  /api/ika/pool            cross-chain pool + liq     │
│  /api/oracle/prices       asset price feed           │
└──────────────────────────────────────────────────────┘

┌──────────────────────────────────────────────────────┐
│         SOLANA DEVNET  (separate deploy)             │
│                                                      │
│  anchor deploy → program ID → paste in .env         │
└──────────────────────────────────────────────────────┘
```

No separate Express server. No Docker. No backend URL.
Everything is in one `vercel deploy`.

---

## Part 1 — Run locally

### Prerequisites
- Node.js 18+
- Phantom wallet browser extension (set to devnet)

### Steps

```bash
# 1. Unzip and install
unzip shadowfi-v2.zip
cd shadowfi/frontend
npm install --legacy-peer-deps

# 2. Copy env file
cp .env.example .env.local
# The defaults already work for devnet — no editing needed

# 3. Start dev server
npm run dev
# → http://localhost:3000

# 4. Open Phantom, switch to Devnet:
#    Settings → Developer Settings → Change Network → Devnet

# 5. Get devnet SOL (needed to sign transactions):
#    https://faucet.solana.com  (paste your wallet address, request 2 SOL)
#    OR in browser console:  
#    fetch('/api/health').then(r => r.json()).then(console.log)
```

---

## Part 2 — Deploy to Vercel

### Option A: CLI (fastest)

```bash
cd shadowfi/frontend

# Install Vercel CLI
npm install -g vercel

# First deploy (follow prompts — all defaults are correct)
vercel

# When asked:
#   Set up and deploy? → Y
#   Which scope? → your account
#   Link to existing project? → N
#   Project name? → shadowfi
#   In which directory? → ./  (already in frontend/)
#   Override settings? → N

# Production deploy
vercel --prod
```

### Option B: GitHub → Vercel (recommended for teams)

```bash
# Push to GitHub
cd shadowfi
git init
git add .
git commit -m "ShadowFi initial commit"
gh repo create shadowfi --public --push
# OR: git remote add origin https://github.com/YOUR_USERNAME/shadowfi.git
#     git push -u origin main

# Then on vercel.com:
# 1. New Project → Import from GitHub → select 'shadowfi'
# 2. Root Directory → frontend   ← IMPORTANT
# 3. Framework Preset → Next.js  (auto-detected)
# 4. Add env variables (see below)
# 5. Deploy
```

### Environment variables in Vercel dashboard

Go to: Project → Settings → Environment Variables

| Name | Value | Environment |
|------|-------|-------------|
| `NEXT_PUBLIC_SOLANA_RPC_URL` | `https://api.devnet.solana.com` | All |
| `NEXT_PUBLIC_SOLANA_NETWORK` | `devnet` | All |
| `NEXT_PUBLIC_PROGRAM_ID` | `SHADoFi11111111111111111111111111111111111111` | All |
| `ENCRYPT_PUBLIC_KEY` | `enc_pk_devnet_mock` | All |
| `ENCRYPT_API_SECRET` | `enc_secret_mock` | All |
| `IKA_API_KEY` | `ika_key_mock` | All |

> For production: replace mock values with real keys from Encrypt and Ika.
> `NEXT_PUBLIC_*` variables are exposed to the browser.
> Other variables are server-only (inside `pages/api/`).

---

## Part 3 — Deploy the Solana program (optional for full devnet test)

> Skip this if you just want to test the UI. The frontend works without the program deployed.

### Prerequisites
```bash
# Install Rust
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh

# Install Solana CLI
sh -c "$(curl -sSfL https://release.solana.com/v1.18.0/install)"

# Install Anchor
cargo install --git https://github.com/coral-xyz/anchor avm --force
avm install 0.30.0
avm use 0.30.0
```

### Deploy
```bash
cd shadowfi/program

# Configure for devnet
solana config set --url devnet

# Create or import a keypair (this pays for deployment)
solana-keygen new --outfile ~/.config/solana/id.json
# OR use existing: solana config set --keypair ~/.config/solana/id.json

# Get some devnet SOL (deployment costs ~0.5 SOL)
solana airdrop 2

# Build the program
anchor build

# Deploy to devnet
anchor deploy --provider.cluster devnet

# Output will show:
# Program Id: XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX
#             ↑ Copy this
```

### After deploy: update your env

```bash
# In shadowfi/frontend/.env.local:
NEXT_PUBLIC_PROGRAM_ID=XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX
# (the address printed by anchor deploy)

# On Vercel: update the environment variable too
vercel env add NEXT_PUBLIC_PROGRAM_ID
```

---

## Part 4 — Use a better RPC (recommended)

The public `api.devnet.solana.com` is rate-limited and slow. Use a free tier from:

| Provider | Free tier | URL |
|----------|-----------|-----|
| Helius | 100k credits/day | https://dev.helius.xyz |
| QuickNode | 100 req/s | https://quicknode.com |
| Alchemy | 100 req/s | https://alchemy.com |

```bash
# After getting your endpoint, update:
NEXT_PUBLIC_SOLANA_RPC_URL=https://devnet.helius-rpc.com/?api-key=YOUR_KEY
```

---

## Part 5 — Connect Phantom for real devnet testing

1. Install [Phantom](https://phantom.app) browser extension
2. Open Phantom → Settings → Developer Settings → **Change Network → Devnet**
3. Go to https://faucet.solana.com → paste your wallet address → Request 2 SOL
4. Visit your deployed app (or localhost:3000)
5. Click **Connect Wallet** → select Phantom
6. You'll see your devnet balance in the wallet chip
7. Click **Deposit Collateral** — the FHE session and Ika dWallet are created via API calls to `/api/encrypt/session` and `/api/ika/create`

### What calls what

```
User clicks "Deposit" →
  Dashboard calls /api/encrypt/session   (creates FHE session)
  Dashboard calls /api/ika/create        (creates dWallet addresses)
  User fills form →
  encryptValue() runs in browser         (RLWE simulation)
  Dashboard calls /api/encrypt/prove     (Groth16 adequacy proof)
  Vault state updated                    (encrypted ciphertext stored)

User clicks "Borrow" →
  encryptValue() encrypts amount
  Dashboard calls /api/encrypt/prove     (health check homomorphic)
  Vault state updated

User clicks "Liquidation Demo" →
  Dashboard calls /api/encrypt/liquidation-check
  Returns { shouldLiquidate: false }     (only boolean — no values)
```

---

## Part 6 — Switching to mainnet

When you're ready for production:

1. Deploy program to mainnet-beta: `anchor deploy --provider.cluster mainnet-beta`
2. Update env vars:
   ```
   NEXT_PUBLIC_SOLANA_NETWORK=mainnet-beta
   NEXT_PUBLIC_SOLANA_RPC_URL=https://your-mainnet-rpc.com
   NEXT_PUBLIC_PROGRAM_ID=<mainnet program address>
   ```
3. Replace mock FHE/Ika with real SDK calls in `pages/api/encrypt/` and `pages/api/ika/`
4. Replace static prices in `pages/api/oracle/prices.ts` with Pyth Network feed
5. `vercel --prod`

---

## Troubleshooting

| Problem | Fix |
|---------|-----|
| `npm install` fails | Add `--legacy-peer-deps` flag |
| Wallet doesn't connect | Make sure Phantom is on Devnet |
| `/api/*` returns 500 | Check Vercel function logs: Dashboard → Functions tab |
| Build fails on Vercel | Set Root Directory to `frontend/` in Vercel project settings |
| SOL balance shows 0 | Get devnet SOL from https://faucet.solana.com |
| `Cannot find module` errors | Delete `.next` folder and rebuild |
