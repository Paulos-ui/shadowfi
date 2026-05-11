# ShadowFi × Encrypt — FHE Integration Design

## Overview

ShadowFi integrates Encrypt's FHE/REFHE protocol as the **privacy foundation** of the
credit protocol. Every financial value — collateral, debt, health ratio — is encrypted
using Ring-LWE before it ever leaves the user's browser.

## Encryption Scheme: REFHE (Ring-Error-based FHE)

### Parameter Selection
```
Ring dimension:    n = 2048
Ciphertext modulus: q = 2^60
Plaintext modulus:  t = 2^16  (supports 64-bit USD values with scaling)
Security level:    128-bit (post-quantum)
Ciphertext size:   ~4KB per encrypted value (fits in Solana account)
```

### Key Flow
```
1. Client generates ephemeral FHE keypair (session-scoped)
   sk ← χ_key ⊂ R_{2048}
   pk = (a, -a·sk + e)  where a ← U(R_q), e ← χ_err

2. Session key is anchored to wallet address
   session_id = BLAKE3(wallet_pubkey || timestamp || entropy)

3. Encrypt node registers session (does NOT receive sk — sk stays client-side)
```

### Value Encryption
```
Encoding (plaintext → polynomial):
  m_USD = amount * 100  (cents, integer)
  m_poly = [m_USD, 0, 0, ..., 0]  (length n=2048, padded)

Encryption:
  ct = (c0, c1) where
    c0 = pk[0]·r + e1 + m·⌊q/t⌋
    c1 = pk[1]·r + e2
    r, e1, e2 ← χ_small
```

### Homomorphic Operations Used by ShadowFi

#### 1. Health Ratio Computation
```
Purpose: Compute collateral/debt ratio without revealing either
Input:   ct_collateral = Enc(collateral_usd)
         ct_debt = Enc(debt_usd)
Output:  ct_health = Enc(collateral_usd / debt_usd * 100)

Method:
  - Division via bootstrapped FHE: approximate LUTS + carry propagation
  - 12–18 homomorphic operations on the Encrypt network
  - Result: encrypted ratio, sent back to client/Solana
```

#### 2. Liquidation Threshold Check
```
Purpose: Check if health ratio fell below 120% — reveal ONLY boolean
Input:   ct_health = Enc(health_ratio)
         ct_threshold = Enc(12000)  (120.00% in basis points, encrypted constant)
Output:  bool (0 or 1)  ← ONLY this is decrypted

Method:
  - Comparison circuit: FHE_LT(ct_health, ct_threshold)
  - Evaluates x < y via bit decomposition in encrypted domain
  - Result is FHE(0) or FHE(1) — decrypt with protocol key
  - Protocol key is a threshold key (t-of-n MPC) → no single party can decrypt
  - Only the boolean is ever in plaintext — neither operand is revealed
```

#### 3. Collateral Adequacy ZK Proof
```
Purpose: Prove collateral/debt >= 150% without revealing values
Circuit:
  Public inputs:   min_ratio_bps = 15000
  Private inputs:  collateral_usd, debt_usd (known only to prover)
  Constraint:      collateral_usd * 10000 >= debt_usd * min_ratio_bps

Proof System: Groth16
  Proof size:   192 bytes (fits in Solana instruction)
  Verify time:  ~0.5ms on-chain (single pairing check)
  Prove time:   ~200ms (client-side, WebAssembly)

On-chain verification:
  shadowfi_program::verify_adequacy_proof(proof, public_inputs)
  → CPI to Encrypt verifier program
  → bool: is_adequate
```

## Data Flow: Deposit

```
User enters: 5.0 ETH @ $3,800 = $19,000 collateral

Browser:
  1. collateral_usd = 1900000  (cents)
  2. ct_collateral = FHE.encrypt(1900000, session_key)
  3. range_proof = Groth16.prove(1900000 ∈ [0, 10^9])
  4. POST /deposit { ct_collateral, range_proof, source_chain: 'ethereum' }

Solana Program:
  5. verify_range_proof(range_proof, ct_collateral) → valid
  6. vault.encrypted_collateral = ct_collateral  ← stored on-chain
  7. Emit CollateralDeposited { vault, owner, chain }  ← NO amount

On-chain state: { encrypted_collateral: [u8; 512] }
What's public: "Someone deposited something"
What's private: how much, in which asset, at what price
```

## Data Flow: Borrow

```
User requests: $6,000 USDC borrow

Browser:
  1. ct_borrow = FHE.encrypt(600000, session_key)
  2. POST /encrypt/check/adequacy { ct_collateral, ct_borrow, min_ratio: 15000 }

Encrypt Network:
  3. Evaluate: FHE(collateral) / FHE(borrow) >= 1.5 (homomorphic)
  4. Generate Groth16 proof of constraint satisfaction
  5. Return: { adequate: true, proof: "0x...", ct_new_health: "..." }

Browser → Solana:
  6. POST borrow { ct_borrow, ct_new_health, adequacy_proof }

Solana Program:
  7. verify_adequacy_proof(proof, { min_ratio: 15000 }) → valid
  8. vault.encrypted_debt = ct_borrow
  9. vault.encrypted_health_ratio = ct_new_health
  10. Transfer USDC to user  ← amount known here via oracle commitment
  11. Emit BorrowExecuted { vault, owner }  ← NO amount

On-chain state: { encrypted_debt: [u8; 512], encrypted_health: [u8; 512] }
```

## Security Properties

### What is never public
- Collateral amount (in USD or asset units)
- Debt amount
- Health ratio value
- Liquidation threshold distance
- Position size at any time

### What IS public
- Vault exists (address on-chain)
- Vault owner
- Vault status: active / under_liquidation / liquidated
- Event timestamps
- Whether a liquidation occurred

### Threat Model
| Threat | Mitigation |
|--------|-----------|
| MEV / front-running | No plaintext values in mempool — nothing to front-run |
| Liquidation bots | Only boolean "is liquidatable" exposed — no lead time |
| Competitor analysis | Position sizes never on-chain — no strategy leakage |
| Encrypt network compromise | Protocol key is threshold MPC — no single node can decrypt |
| Client-side key leak | FHE session key is ephemeral — rotated each session |
| Proof forgery | Groth16 proofs are computationally unforgeable under DLP |
