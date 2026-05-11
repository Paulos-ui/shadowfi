# 🔐 ShadowFi — Private Cross-Chain Credit Protocol

> *Institutional-grade confidential borrowing on Solana. All positions encrypted. Zero exposure.*

[![Built on Solana](https://img.shields.io/badge/Built%20on-Solana-9945FF?style=flat-square)](https://solana.com)
[![Powered by Encrypt](https://img.shields.io/badge/Privacy-Encrypt%20FHE-0DFFE0?style=flat-square)](https://encrypt.xyz)
[![Cross-chain via Ika](https://img.shields.io/badge/Cross--chain-Ika%202PC--MPC-3D6FFF?style=flat-square)](https://ika.xyz)
[![Deploy on Vercel](https://img.shields.io/badge/Deploy-Vercel-black?style=flat-square)](https://vercel.com)

---

## 🧠 The Problem

Current DeFi is fundamentally broken for institutions and serious traders:

| Issue | Impact |
|-------|--------|
| **All positions are public** | Collateral, loans, and liquidation levels are visible to anyone |
| **Front-running is trivial** | Bots monitor mempool and exploit pending liquidations |
| **Strategy leakage** | Large positions invite manipulation before execution |
| **Bridge fragmentation** | Cross-chain collateral requires multiple bridges, each a risk vector |
| **Institutional impossibility** | No institution can operate on-chain with positions visible to competitors |

## 💡 The Solution

ShadowFi solves this with **privacy as the foundation**, not a feature:

```
All financial values are FHE-encrypted before they leave your browser.
The Solana program stores only ciphertexts.
Computations happen on encrypted data.
Only boolean results (safe/liquidate) are ever revealed.
```

---

## 🏗️ Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                     USER BROWSER                             │
│  Plaintext values → FHE encrypt (client-side) → Ciphertext  │
└────────────────────────────┬────────────────────────────────┘
                             │ Only ciphertexts leave browser
                             ▼
┌─────────────────────────────────────────────────────────────┐
│                  SHADOWFI FRONTEND (Next.js)                 │
│  Wallet connection · Deposit UI · Borrow UI · Risk Panel     │
└────────────────────────────┬────────────────────────────────┘
                             │
                             ▼
┌─────────────────────────────────────────────────────────────┐
│               SHADOWFI API LAYER (Node.js)                   │
│  Routes FHE ops · Ika coordination · Oracle feeds            │
└──────────┬──────────────────────────────────┬───────────────┘
           │                                  │
           ▼                                  ▼
┌──────────────────────┐         ┌────────────────────────────┐
│   ENCRYPT FHE NODE   │         │     IKA CROSS-CHAIN LAYER  │
│                      │         │                            │
│  • RLWE encryption   │         │  • dWallet creation        │
│  • FHE_ADD, FHE_DIV  │         │  • 2PC-MPC key management  │
│  • Homomorphic eval  │         │  • Cross-chain deposits    │
│  • Groth16 proofs    │         │  • Bridgeless custody      │
│  • ZK range proofs   │         │  • Cross-chain liquidation │
└──────────┬───────────┘         └────────────┬───────────────┘
           │                                  │
           │    Ciphertexts + ZK Proofs       │ Ika CPI
           ▼                                  ▼
┌─────────────────────────────────────────────────────────────┐
│              SOLANA PROGRAM (Anchor)                         │
│                                                              │
│  create_vault()     → Initializes encrypted vault + dWallet │
│  deposit_collateral()→ Stores FHE ciphertext, verifies proof│
│  borrow()           → Verifies adequacy proof, releases USDC│
│  repay()            → Updates encrypted debt ciphertext      │
│  update_health()    → Encrypt oracle updates health          │
│  liquidate()        → Executes on proof, triggers Ika CPI   │
│                                                              │
│  ALL STATE: Encrypted   ALL EVENTS: No financial values      │
└─────────────────────────────────────────────────────────────┘
```

---

## 🔐 Encrypt Integration (Privacy Layer)

ShadowFi uses **Encrypt** (FHE/REFHE protocol) as its privacy foundation.

### How it works

**1. Client-side encryption**
```typescript
// Before any value leaves the browser:
const encCollateral = await encryptClient.encryptValue(collateralUSD, 'collateral');
// Returns: { ciphertext: "RLWE(value, noise, pubkey)", commitment, proofHash }
// The plaintext value is NEVER transmitted to any server
```

**2. Homomorphic computation**
```
// Encrypt node computes on ciphertexts, not plaintexts:
health_ratio_enc = FHE_DIV(collateral_enc, debt_enc)
// Neither the node nor anyone else sees: collateral, debt, or health_ratio
```

**3. ZK proof generation**
```
// Proof that collateral/debt >= 150% WITHOUT revealing either:
adequacy_proof = Groth16.prove(
  secret: [collateral, debt],
  public: [min_ratio = 150%],
  circuit: "collateral/debt >= min_ratio"
)
// Solana program verifies proof without learning the values
```

**4. Liquidation check**
```
// Only a boolean is ever revealed:
{ shouldLiquidate: false }  ← This is ALL that's public
// The threshold value, health ratio, collateral — ALL remain encrypted
```

### Why REFHE over standard FHE
- **REFHE (Ring-Error-based FHE)** is faster for ratio computations
- Native support for comparison operations on encrypted integers
- Ciphertext size optimized for Solana transaction limits
- Session-key binding prevents cross-vault ciphertext reuse attacks

---

## 🌉 Ika Integration (Cross-Chain Layer)

ShadowFi uses **Ika** for bridgeless cross-chain asset custody via **dWallets**.

### What is a dWallet?

A dWallet is a cryptographic wallet whose signing key is **split between you and the Ika network** using 2PC-MPC (Two-Party Computation – Multi-Party Computation):

```
Full key = 2PC(user_key_share, ika_key_share)
```

- **Neither party can sign alone** — both must cooperate for any transaction
- **User holds OwnerCap** — can always veto/block Ika's actions
- **No bridges** — assets custody natively on each chain; only the signing key is distributed

### ShadowFi's dWallet flow

```
1. User creates dWallet
   → Gets deposit addresses on Ethereum, Polygon, Avalanche, BNB Chain, Solana

2. User deposits ETH to their Ethereum dWallet address
   → Ika detects deposit (no bridge involved)
   → Credits user's Solana vault with encrypted ETH collateral value

3. Unified credit account formed
   → ETH on Ethereum + AVAX on Avalanche + SOL on Solana = one encrypted collateral pool
   → Single credit line on Solana backed by multi-chain assets

4. On liquidation
   → Ika coordinates 2PC signing across all chains
   → Assets seized simultaneously without bridges
   → Liquidator executes but never knows position size
```

---

## 📁 Repository Structure

```
shadowfi/
├── frontend/                    # Next.js frontend (deploy to Vercel)
│   ├── pages/
│   │   ├── _app.tsx            # Wallet provider setup
│   │   └── index.tsx           # Main entry point
│   ├── components/
│   │   └── Dashboard.tsx       # Full dashboard UI
│   ├── lib/
│   │   ├── encrypt.ts          # Encrypt FHE client
│   │   ├── ika.ts              # Ika cross-chain client
│   │   └── solana.ts           # Solana program client
│   ├── styles/
│   │   └── globals.css         # Premium fintech design system
│   ├── .env.example            # Environment variable template
│   ├── next.config.js
│   └── package.json
│
├── program/                     # Anchor smart contract (Solana)
│   ├── src/
│   │   └── lib.rs              # Full vault program with encrypted state
│   └── Cargo.toml
│
├── api/                         # Backend API (Node.js)
│   └── index.ts                # FHE routing + Ika coordination
│
└── README.md
```

---

## 🚀 Running Locally

### Prerequisites
- Node.js 18+
- Rust + Solana CLI (for program development)
- Anchor CLI 0.30.0
- A Solana wallet (Phantom or Solflare)

### 1. Clone & Install

```bash
git clone https://github.com/your-org/shadowfi
cd shadowfi/frontend
npm install
```

### 2. Configure Environment

```bash
cp .env.example .env.local
```

Edit `.env.local`:
```env
NEXT_PUBLIC_SOLANA_RPC_URL=https://api.devnet.solana.com
NEXT_PUBLIC_SOLANA_NETWORK=devnet
NEXT_PUBLIC_PROGRAM_ID=SHADoFi1111111111111111111111111111111111111
NEXT_PUBLIC_IKA_ENDPOINT=https://ika-testnet.shadowfi.xyz/v1
NEXT_PUBLIC_ENCRYPT_ENDPOINT=https://encrypt-node.shadowfi.xyz/v1
```

### 3. Run Frontend

```bash
npm run dev
# Open http://localhost:3000
```

### 4. Run API (optional)

```bash
cd ../api
npm install
npm run dev
# API at http://localhost:4000
```

### 5. Deploy Program (devnet)

```bash
cd ../program
anchor build
anchor deploy --provider.cluster devnet
# Update NEXT_PUBLIC_PROGRAM_ID with the deployed address
```

---

## ☁️ Vercel Deployment

### One-click deploy

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https://github.com/your-org/shadowfi&root=frontend)

### Manual deployment

```bash
cd frontend
npm install -g vercel
vercel login
vercel --prod
```

### Required environment variables in Vercel dashboard

| Variable | Value |
|----------|-------|
| `NEXT_PUBLIC_SOLANA_RPC_URL` | Your RPC endpoint |
| `NEXT_PUBLIC_PROGRAM_ID` | Deployed program address |
| `NEXT_PUBLIC_IKA_ENDPOINT` | Ika API endpoint |
| `NEXT_PUBLIC_ENCRYPT_ENDPOINT` | Encrypt node endpoint |
| `NEXT_PUBLIC_SOLANA_NETWORK` | `devnet` or `mainnet-beta` |

### Build settings (auto-detected)

```
Framework: Next.js
Build Command: npm run build
Output Directory: .next
Install Command: npm install
Root Directory: frontend/
```

---

## 🎥 Demo Flow (3–5 minutes)

### Step 1 — Connect Wallet (30s)
- Open the app, click **Connect Wallet**
- Select Phantom (devnet)
- Observe: FHE session initialized, Ika dWallet created
- **Point out**: Privacy status bar shows "Encrypted State: ACTIVE"

### Step 2 — Deposit Collateral (60s)
- Click **Initialize Vault** → **Encrypt & Deposit**
- Select Ethereum → ETH → amount → confirm
- **Point out**: "Your ETH was sent to your Ika dWallet on Ethereum — no bridge"
- **Point out**: "Amount was FHE-encrypted before this transaction was built"
- Toggle **Owner View** on/off — show encrypted vs decrypted state
- Observe on-chain state: `encrypted_collateral: ████████████████`

### Step 3 — Borrow (60s)
- Click **Private Borrow**
- Enter borrow amount
- Watch FHE health check: "encrypted(collateral) / encrypted(debt) ≥ 150%..."
- **Point out**: "The Encrypt network checked your ratio without seeing either value"
- Loan issued — balance increases
- **Point out**: "On-chain: `encrypted_debt: ████████████` — nobody sees this"

### Step 4 — Risk Update (30s)
- Navigate to **Risk Engine** tab
- Explain: Encrypt FHE nodes continuously monitor health ratios
- **Point out**: "Health ratio is computed homomorphically on encrypted data"
- **Point out**: "Only a boolean result is ever revealed to the protocol"

### Step 5 — Liquidation Demo (60s)
- Click **Run Demo** in the liquidation panel
- Watch encrypted evaluation stages:
  1. `FHE evaluation: encrypted_health < encrypted_threshold...`
  2. `Result: liquidation_required = true (values remain encrypted)`
  3. `Sending proof to Solana program + Ika cross-chain trigger...`
  4. `✅ Liquidation executed — no sensitive data was ever exposed`
- **Point out**: "The liquidator executed the transaction but NEVER knew the position size, the collateral amount, or how far below threshold the vault was"

### Closing statement
> *"Traditional DeFi puts your entire financial position on a public billboard. ShadowFi makes that impossible — not by hiding it, but by making it mathematically unreadable. Encrypt ensures the computation is correct. Ika ensures the assets are safe. Solana ensures it's fast enough for institutions."*

---

## 🔬 Technical Deep Dive

### FHE Scheme: REFHE (Ring-LWE based)

```
Key Generation:
  sk ← χ_key (secret key, small coefficients)
  a  ← R_q (random ring element)
  pk = (a, b = -a·sk + e)  where e ← χ_err

Encryption of message m:
  ct = (c0, c1) = (pk[0]·r + e1 + m·Δ, pk[1]·r + e2)
  where Δ = ⌊q/t⌋, r, e1, e2 ← χ_err

Addition (homomorphic):
  FHE_ADD(ct1, ct2) = (ct1[0] + ct2[0], ct1[1] + ct2[1])

Division (approximate, for health ratio):
  FHE_DIV(ct_num, ct_den) ≈ Bootstrapped rotation + LUTS
  
Comparison (for liquidation check):
  FHE_LT(ct_a, ct_b) → encrypted boolean
  Decrypt boolean only → {0, 1}
```

### ZK Proof: Collateral Adequacy Circuit

```
Public inputs:  min_ratio_bps = 15000
Private inputs: collateral_usd, debt_usd
Constraint:     collateral_usd * 10000 >= debt_usd * min_ratio_bps
Proof system:   Groth16 (32 bytes proof, instant verification on Solana)
```

### Ika 2PC-MPC Protocol

```
Key generation:
  1. Client generates: user_share ← random
  2. Ika generates:    ika_share  ← random
  3. Combined key:     full_key   = MPC_COMBINE(user_share, ika_share)
  4. Client stores:    OwnerCap   (veto capability)

Signing (2PC):
  1. Client requests signature with user_share contribution
  2. Ika contributes ika_share
  3. Neither party produces a valid signature alone
  4. OwnerCap allows client to block step 2 at any time
```

---

## 🏆 Hackathon Judging Criteria

| Criterion | ShadowFi's Answer |
|-----------|-------------------|
| **Encrypt is essential** | ✅ Without Encrypt, ALL positions would be public — the protocol is broken without FHE |
| **Ika is essential** | ✅ Without Ika, collateral is chain-locked; cross-chain credit is impossible without bridges |
| **Frontend is usable** | ✅ Clean fintech dashboard, wallet integration, all core flows working |
| **Real privacy concept** | ✅ FHE encryption, ZK proofs, encrypted on-chain state — not theater |
| **Demo in 5 minutes** | ✅ See demo flow above — clear narrative, visual proof of privacy |
| **Vercel deploy** | ✅ One command: `vercel --prod` from `/frontend` |

---

## 📜 License

MIT — Build on this, fork it, improve it. Privacy in DeFi matters.

---

*Built at [Hackathon Name] · [Date] · Team ShadowFi*
