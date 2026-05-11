# ShadowFi × Ika — Cross-Chain Integration Design

## Overview

ShadowFi uses Ika's dWallet infrastructure to enable **bridgeless cross-chain collateral custody**.
Users can deposit assets from any supported chain, and ShadowFi aggregates them into a single
unified credit line on Solana — without any bridge, without wrapping assets.

## What is a dWallet?

A dWallet is a **cryptographic wallet** whose signing private key is split between two parties
using **2PC-MPC (Two-Party Computation + Multi-Party Computation)**:

```
Full signing key K = 2PC-MPC(user_share, ika_share)
```

Key properties:
- **Neither party can sign alone** — invalid signatures are produced independently
- **User holds OwnerCap** — can revoke Ika's participation at any time
- **Native custody** — assets sit natively on source chains; no wrapping required
- **Multi-chain** — one dWallet controls addresses on all supported chains

## ShadowFi Integration

### Supported Chains
| Chain | Chain ID | Native Asset | Supported Tokens |
|-------|----------|-------------|-----------------|
| Ethereum | 1 | ETH | WBTC, USDC, USDT |
| Polygon | 137 | MATIC | USDC, WETH |
| Avalanche | 43114 | AVAX | USDC.e, WETH.e |
| BNB Chain | 56 | BNB | USDC, BTCB |
| Solana | - | SOL | USDC, mSOL |

### dWallet Lifecycle

```
CREATION
  1. User initiates via ShadowFi frontend
  2. Browser generates user_share ← random 256-bit entropy
  3. ShadowFi backend requests dWallet from Ika API
     POST https://ika-api/v1/dwallet/create
     Body: { protocol: 'shadowfi', chain_ids: [1, 137, 43114, 56] }
  4. Ika generates ika_share, combines via 2PC protocol
  5. Returns: { dWalletId, ownerCapId, deposit_addresses }
  6. User stores ownerCapId locally (their veto capability)

DEPOSIT FLOW
  1. User deposits ETH to their Ethereum dWallet address
     (a regular ETH address — no special contract interaction needed)
  2. Ika monitors all dWallet addresses across chains
  3. On confirmation (12 blocks for Ethereum), Ika notifies ShadowFi API
  4. ShadowFi API FHE-encrypts the USD value of the deposit
  5. ShadowFi API submits deposit_collateral() instruction to Solana program
  6. Encrypted collateral credited to user's vault

UNIFIED POOL
  - ETH deposited on Ethereum: $7,600
  - AVAX deposited on Avalanche: $3,800
  - SOL deposited on Solana: $3,600
  ────────────────────────────────────
  Total unified collateral: $15,000 (all FHE-encrypted)
  Available credit: $9,000 USDC (60% LTV)
  
  The user has ONE credit account on Solana backed by assets on THREE chains.
  No bridge. No wrapped tokens. No fragmentation.
```

### Liquidation via Ika

When the Encrypt FHE network determines that a vault should be liquidated:

```
LIQUIDATION FLOW
  1. Encrypt network: FHE_LT(health, threshold) → true
  2. Encrypt network: generates execution_proof
  3. ShadowFi API: calls update_health() on Solana
     → vault.status = UnderLiquidation
  4. Liquidator: calls liquidate() with execution_proof
  5. Solana program verifies proof, calls Ika CPI
  6. Ika API: POST /liquidate { dWalletId, vaultId, proof }
  7. Ika coordinates 2PC signing on ALL source chains simultaneously
  8. Assets transferred to liquidator's addresses on each chain
  9. Vault marked Liquidated on Solana

PRIVACY:
  - Liquidator submits the transaction but learns ZERO about position size
  - The liquidation_proof is a ZK boolean: "threshold was crossed"
  - Collateral amount on each chain: hidden by Ika's encrypted accounting
  - Only execution result (success/fail) is public
```

### Key Technical APIs Used

```typescript
// Create dWallet
POST /v1/dwallet/create
Request: { userId, protocol, chain_ids }
Response: { dWalletId, ownerCapId, addresses: { eth, polygon, avax, bnb, sol } }

// Monitor for deposits
POST /v1/deposit/monitor
Request: { dWalletId, chain, expectedAsset, webhookUrl }
Response: { monitorId, status }

// Webhook: deposit confirmed
POST /your-webhook-url
Body: { dWalletId, chain, txHash, asset, amount, confirmations }
(amount is encrypted by ShadowFi before storage)

// Get unified pool
GET /v1/pool/:dWalletId
Response: { byChain: { eth: {...}, polygon: {...} }, syncedAt }

// Execute liquidation
POST /v1/liquidate
Request: { dWalletId, vaultId, liquidationProof, solanaTxSig }
Response: { executionHash, status }
```

### 2PC-MPC Protocol Detail

The signing ceremony between user and Ika:

```
Phase 1 — Commitment:
  User:   generates r_user ← random, commits to it: C_user = Hash(r_user)
  Ika:    generates r_ika  ← random, commits to it: C_ika  = Hash(r_ika)

Phase 2 — Exchange:
  Both parties reveal their r values
  Combined nonce: r = r_user ⊕ r_ika (cannot be biased by either party alone)

Phase 3 — Partial Signatures:
  User:  s_user = (hash(tx) + r·user_share) mod n
  Ika:   s_ika  = (hash(tx) + r·ika_share)  mod n

Phase 4 — Combination:
  Full sig: s = s_user + s_ika mod n
  (equivalent to signing with full key K = user_share + ika_share)

OwnerCap:
  If user declines Phase 3, the signature never completes.
  This is the "veto" — user can always block a signing by not participating.
```

## Security Properties

| Property | Implementation |
|----------|---------------|
| No bridges | Assets custody natively; Ika coordinates signing cross-chain |
| User veto | OwnerCap allows blocking any signing in Phase 3 |
| No single point of failure | Ika key share distributed across Ika MPC nodes |
| Liquidation enforcement | Program-enforced — OwnerCap does not override liquidation proof |
| Chain abstraction | One Solana account controls assets on 5+ chains |
