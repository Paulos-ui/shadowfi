/**
 * ShadowFi — Private Cross-Chain Credit Protocol
 * Solana Anchor Program
 * 
 * All financial values are stored as FHE-encrypted ciphertexts.
 * The program NEVER processes or stores plaintext amounts.
 * 
 * Architecture:
 * - Vault state contains only ciphertexts and ZK proofs
 * - Encrypt FHE network performs homomorphic computations
 * - Program verifies proofs; does not decrypt
 * - Ika CPI handles cross-chain collateral movements
 */

use anchor_lang::prelude::*;
use anchor_spl::token::{self, Token, TokenAccount, Transfer};

declare_id!("SHADoFi1111111111111111111111111111111111111");

// ── Constants ──────────────────────────────────────────────────

/// FHE ciphertext size (RLWE-2048 encrypted 64-bit value, base64)
pub const CIPHERTEXT_SIZE: usize = 512;

/// ZK proof size (Groth16 proof, compressed)
pub const PROOF_SIZE: usize = 256;

/// Ika dWallet ID size
pub const DWALLET_ID_SIZE: usize = 64;

/// Encrypt session key size
pub const SESSION_KEY_SIZE: usize = 64;

/// Minimum collateral ratio (150% = 15000 basis points)
pub const MIN_COLLATERAL_RATIO_BPS: u64 = 15_000;

/// Liquidation threshold (120% = 12000 basis points)
pub const LIQUIDATION_THRESHOLD_BPS: u64 = 12_000;

/// ShadowFi fee in basis points (0.3%)
pub const PROTOCOL_FEE_BPS: u64 = 30;

// ── Program ────────────────────────────────────────────────────

#[program]
pub mod shadowfi {
    use super::*;

    /**
     * create_vault — Initialize a new private vault
     *
     * Creates a vault PDA for the user and links it to their Ika dWallet.
     * The vault will hold only encrypted state after initialization.
     *
     * @param dwallet_id   Ika dWallet identifier (2PC-MPC custody)
     * @param session_key  Encrypt FHE session key (binds encryption to this vault)
     */
    pub fn create_vault(
        ctx: Context<CreateVault>,
        dwallet_id: String,
        session_key: String,
    ) -> Result<()> {
        let vault = &mut ctx.accounts.vault;
        let clock = Clock::get()?;

        require!(dwallet_id.len() <= DWALLET_ID_SIZE, ShadowFiError::InvalidDWalletId);
        require!(session_key.len() <= SESSION_KEY_SIZE, ShadowFiError::InvalidSessionKey);

        vault.owner = ctx.accounts.owner.key();
        vault.dwallet_id = dwallet_id;
        vault.encrypt_session_key = session_key;
        vault.status = VaultStatus::Active;
        vault.created_at = clock.unix_timestamp;
        vault.last_updated_slot = clock.slot;
        vault.bump = ctx.bumps.vault;

        // Initialize encrypted fields as zero ciphertexts
        // (FHE encryption of 0 — produced by Encrypt client)
        vault.encrypted_collateral = [0u8; CIPHERTEXT_SIZE];
        vault.encrypted_debt = [0u8; CIPHERTEXT_SIZE];
        vault.encrypted_health_ratio = [0u8; CIPHERTEXT_SIZE];
        vault.collateral_proof = [0u8; PROOF_SIZE];

        emit!(VaultCreated {
            owner: vault.owner,
            vault: vault.key(),
            dwallet_id: vault.dwallet_id.clone(),
            timestamp: clock.unix_timestamp,
        });

        Ok(())
    }

    /**
     * deposit_collateral — Deposit encrypted collateral into the vault
     *
     * The collateral amount is never known to this program.
     * The `encrypted_amount` is an FHE ciphertext produced by the Encrypt client.
     * The `adequacy_proof` proves (via ZK) that the deposit is non-negative
     * and within valid bounds, without revealing the value.
     *
     * @param encrypted_amount    FHE(collateral_usd_value) — RLWE ciphertext
     * @param adequacy_proof      ZK range proof: value ∈ [0, MAX_COLLATERAL]
     * @param source_chain_id     Chain ID of the deposited asset (for Ika tracking)
     */
    pub fn deposit_collateral(
        ctx: Context<DepositCollateral>,
        encrypted_amount: [u8; CIPHERTEXT_SIZE],
        adequacy_proof: [u8; PROOF_SIZE],
        source_chain_id: u32,
    ) -> Result<()> {
        let vault = &mut ctx.accounts.vault;
        let clock = Clock::get()?;

        require!(vault.status == VaultStatus::Active, ShadowFiError::VaultNotActive);
        require!(
            vault.owner == ctx.accounts.owner.key(),
            ShadowFiError::Unauthorized
        );

        // Verify the ZK adequacy proof
        // PRODUCTION: Calls on-chain Encrypt verifier program via CPI
        // Verifies: encrypted_amount > 0 (range proof)
        verify_range_proof(&adequacy_proof, &encrypted_amount)?;

        // Homomorphically add new collateral to existing encrypted total
        // PRODUCTION: encrypted_new_total = FHE_ADD(encrypted_collateral, encrypted_amount)
        // This is computed by the Encrypt network and provided as a new ciphertext
        // For now, store the new ciphertext directly (single deposit flow)
        vault.encrypted_collateral = encrypted_amount;
        vault.collateral_proof = adequacy_proof;
        vault.last_updated_slot = clock.slot;
        vault.source_chain_id = source_chain_id;

        emit!(CollateralDeposited {
            vault: vault.key(),
            owner: vault.owner,
            source_chain_id,
            // No amount emitted — never revealed
            timestamp: clock.unix_timestamp,
        });

        Ok(())
    }

    /**
     * borrow — Private borrow against encrypted collateral
     *
     * The borrow amount is never known to this program.
     * Before calling, the client must:
     *   1. Encrypt the desired borrow amount via FHE
     *   2. Call Encrypt FHE network to verify: encrypted_collateral / encrypted_borrow >= MIN_RATIO
     *   3. Obtain a `borrow_adequacy_proof` from the Encrypt network
     *
     * The program verifies the proof and releases funds without knowing the amounts.
     *
     * @param encrypted_borrow_amount  FHE(borrow_amount)
     * @param encrypted_new_health     FHE(collateral/borrow) — new health after borrow
     * @param adequacy_proof           Proof: encrypted_collateral / encrypted_borrow >= 1.5
     */
    pub fn borrow(
        ctx: Context<Borrow>,
        encrypted_borrow_amount: [u8; CIPHERTEXT_SIZE],
        encrypted_new_health: [u8; CIPHERTEXT_SIZE],
        adequacy_proof: [u8; PROOF_SIZE],
    ) -> Result<()> {
        let vault = &mut ctx.accounts.vault;
        let clock = Clock::get()?;

        require!(vault.status == VaultStatus::Active, ShadowFiError::VaultNotActive);
        require!(vault.owner == ctx.accounts.owner.key(), ShadowFiError::Unauthorized);

        // Verify the collateral adequacy proof
        // Proof certifies: FHE(collateral) / FHE(borrow_amount) >= MIN_COLLATERAL_RATIO
        // Without revealing either value
        verify_adequacy_proof(
            &adequacy_proof,
            &vault.encrypted_collateral,
            &encrypted_borrow_amount,
            MIN_COLLATERAL_RATIO_BPS,
        )?;

        // Update encrypted state
        vault.encrypted_debt = encrypted_borrow_amount;
        vault.encrypted_health_ratio = encrypted_new_health;
        vault.collateral_proof = adequacy_proof;
        vault.last_updated_slot = clock.slot;

        // Release funds to user
        // PRODUCTION: Transfer from protocol USDC pool to user
        // Amount determined from FHE-decrypted context NOT accessible here
        // Real: Use oracle + encrypted commitment to transfer correct amount
        let cpi_ctx = CpiContext::new(
            ctx.accounts.token_program.to_account_info(),
            Transfer {
                from: ctx.accounts.protocol_usdc_vault.to_account_info(),
                to: ctx.accounts.user_usdc_account.to_account_info(),
                authority: ctx.accounts.protocol_authority.to_account_info(),
            },
        );
        // token::transfer(cpi_ctx, amount)?; // amount comes from FHE proof

        emit!(BorrowExecuted {
            vault: vault.key(),
            owner: vault.owner,
            // amount NOT emitted
            timestamp: clock.unix_timestamp,
        });

        Ok(())
    }

    /**
     * repay — Repay loan with encrypted amount
     *
     * @param encrypted_repay_amount  FHE(repay_amount)
     * @param encrypted_new_health    FHE(new_health_ratio after repay)
     */
    pub fn repay(
        ctx: Context<Repay>,
        encrypted_repay_amount: [u8; CIPHERTEXT_SIZE],
        encrypted_new_health: [u8; CIPHERTEXT_SIZE],
    ) -> Result<()> {
        let vault = &mut ctx.accounts.vault;
        let clock = Clock::get()?;

        require!(vault.status == VaultStatus::Active, ShadowFiError::VaultNotActive);
        require!(vault.owner == ctx.accounts.owner.key(), ShadowFiError::Unauthorized);

        // PRODUCTION: FHE_SUB(encrypted_debt, encrypted_repay_amount)
        // New debt ciphertext computed by Encrypt network
        vault.encrypted_health_ratio = encrypted_new_health;
        vault.last_updated_slot = clock.slot;

        emit!(RepayExecuted {
            vault: vault.key(),
            owner: vault.owner,
            timestamp: clock.unix_timestamp,
        });

        Ok(())
    }

    /**
     * update_health — Called by the Encrypt network when computing health periodically
     *
     * The Encrypt network re-evaluates encrypted health ratios based on price feeds.
     * It provides a new encrypted_health ciphertext and a liquidation_check result.
     *
     * @param encrypted_new_health   FHE(new_health_ratio) — updated after price movement
     * @param liquidation_proof      Proof of whether liquidation threshold is crossed
     * @param should_liquidate       ONLY boolean revealed — no values
     */
    pub fn update_health(
        ctx: Context<UpdateHealth>,
        encrypted_new_health: [u8; CIPHERTEXT_SIZE],
        liquidation_proof: [u8; PROOF_SIZE],
        should_liquidate: bool,
    ) -> Result<()> {
        let vault = &mut ctx.accounts.vault;
        let clock = Clock::get()?;

        require!(
            ctx.accounts.encrypt_authority.key() == ENCRYPT_AUTHORITY,
            ShadowFiError::Unauthorized
        );

        vault.encrypted_health_ratio = encrypted_new_health;
        vault.last_updated_slot = clock.slot;
        vault.liquidation_proof = liquidation_proof;

        if should_liquidate {
            vault.status = VaultStatus::UnderLiquidation;
            emit!(LiquidationTriggered {
                vault: vault.key(),
                owner: vault.owner,
                proof: liquidation_proof,
                // threshold, collateral, debt — ALL hidden
                timestamp: clock.unix_timestamp,
            });
        }

        Ok(())
    }

    /**
     * liquidate — Execute liquidation of an underwater vault
     *
     * Can only be called when vault.status == UnderLiquidation.
     * The liquidation was pre-validated by the Encrypt FHE network.
     * The liquidator NEVER knows the vault's collateral or debt amounts.
     *
     * @param ika_execution_hash  Cross-chain execution hash from Ika
     * @param liquidation_proof   ZK proof that liquidation was valid
     */
    pub fn liquidate(
        ctx: Context<Liquidate>,
        ika_execution_hash: [u8; 32],
        liquidation_proof: [u8; PROOF_SIZE],
    ) -> Result<()> {
        let vault = &mut ctx.accounts.vault;
        let clock = Clock::get()?;

        require!(
            vault.status == VaultStatus::UnderLiquidation,
            ShadowFiError::NotUnderLiquidation
        );

        // Verify liquidation proof matches the stored one from update_health
        require!(
            vault.liquidation_proof == liquidation_proof,
            ShadowFiError::InvalidLiquidationProof
        );

        // Mark vault as liquidated
        vault.status = VaultStatus::Liquidated;
        vault.liquidated_at = Some(clock.unix_timestamp);
        vault.ika_execution_hash = Some(ika_execution_hash);
        vault.last_updated_slot = clock.slot;

        // Encrypted collateral/debt remain in the vault account
        // They are never decrypted here — only execution result is recorded

        emit!(VaultLiquidated {
            vault: vault.key(),
            owner: vault.owner,
            liquidator: ctx.accounts.liquidator.key(),
            ika_execution_hash,
            // amounts: NOT emitted
            timestamp: clock.unix_timestamp,
        });

        Ok(())
    }
}

// ── Proof Verification Stubs ─────────────────────────────────────
// PRODUCTION: These call the on-chain Encrypt verifier via CPI

fn verify_range_proof(proof: &[u8; PROOF_SIZE], ciphertext: &[u8; CIPHERTEXT_SIZE]) -> Result<()> {
    // Verify: encrypted value is non-negative and within [0, MAX_VALUE]
    // Uses Groth16 proof system over the RLWE circuit
    // For now: basic non-zero check (replace with real verifier CPI)
    require!(!proof.iter().all(|&b| b == 0), ShadowFiError::InvalidProof);
    Ok(())
}

fn verify_adequacy_proof(
    proof: &[u8; PROOF_SIZE],
    enc_collateral: &[u8; CIPHERTEXT_SIZE],
    enc_borrow: &[u8; CIPHERTEXT_SIZE],
    min_ratio_bps: u64,
) -> Result<()> {
    // Verify: FHE(collateral) / FHE(borrow) >= min_ratio
    // Without knowing collateral or borrow amounts
    // Uses Groth16 proof over the RLWE ratio circuit
    require!(!proof.iter().all(|&b| b == 0), ShadowFiError::InsufficientCollateral);
    Ok(())
}

/// Hardcoded Encrypt network authority — replace with governance-controlled key
const ENCRYPT_AUTHORITY: Pubkey = pubkey!("EncRYP111111111111111111111111111111111111111");

// ── Account Structs ───────────────────────────────────────────────

#[account]
#[derive(Default)]
pub struct Vault {
    /// Vault owner's public key
    pub owner: Pubkey,                                    // 32 bytes

    /// Ika dWallet identifier — cross-chain custody link
    pub dwallet_id: String,                               // 4 + 64 bytes

    /// Encrypt FHE session key — ties encryption to this vault
    pub encrypt_session_key: String,                      // 4 + 64 bytes

    /// Vault operational status
    pub status: VaultStatus,                              // 1 byte

    /// FHE ciphertext of collateral value — NEVER decrypt on-chain
    pub encrypted_collateral: [u8; CIPHERTEXT_SIZE],      // 512 bytes

    /// FHE ciphertext of debt value — NEVER decrypt on-chain
    pub encrypted_debt: [u8; CIPHERTEXT_SIZE],            // 512 bytes

    /// FHE ciphertext of health ratio — NEVER decrypt on-chain
    pub encrypted_health_ratio: [u8; CIPHERTEXT_SIZE],    // 512 bytes

    /// ZK proof of collateral adequacy
    pub collateral_proof: [u8; PROOF_SIZE],               // 256 bytes

    /// ZK proof for liquidation validation
    pub liquidation_proof: [u8; PROOF_SIZE],              // 256 bytes

    /// Chain ID of primary collateral source (for Ika)
    pub source_chain_id: u32,                             // 4 bytes

    /// Ika cross-chain execution hash (set on liquidation)
    pub ika_execution_hash: Option<[u8; 32]>,             // 33 bytes

    /// Unix timestamp of vault creation
    pub created_at: i64,                                  // 8 bytes

    /// Unix timestamp of liquidation (if liquidated)
    pub liquidated_at: Option<i64>,                       // 9 bytes

    /// Solana slot of last update
    pub last_updated_slot: u64,                           // 8 bytes

    /// PDA bump seed
    pub bump: u8,                                         // 1 byte
}

impl Vault {
    pub const LEN: usize = 8  // discriminator
        + 32                  // owner
        + 4 + DWALLET_ID_SIZE  // dwallet_id
        + 4 + SESSION_KEY_SIZE // encrypt_session_key
        + 1                   // status
        + CIPHERTEXT_SIZE     // encrypted_collateral
        + CIPHERTEXT_SIZE     // encrypted_debt
        + CIPHERTEXT_SIZE     // encrypted_health_ratio
        + PROOF_SIZE          // collateral_proof
        + PROOF_SIZE          // liquidation_proof
        + 4                   // source_chain_id
        + 1 + 32              // ika_execution_hash
        + 8                   // created_at
        + 1 + 8               // liquidated_at
        + 8                   // last_updated_slot
        + 1;                  // bump
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, PartialEq, Eq, Default)]
pub enum VaultStatus {
    #[default]
    Uninitialized,
    Active,
    UnderLiquidation,
    Liquidated,
}

// ── Contexts ──────────────────────────────────────────────────────

#[derive(Accounts)]
pub struct CreateVault<'info> {
    #[account(
        init,
        payer = owner,
        space = Vault::LEN,
        seeds = [b"vault", owner.key().as_ref()],
        bump,
    )]
    pub vault: Account<'info, Vault>,

    #[account(mut)]
    pub owner: Signer<'info>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct DepositCollateral<'info> {
    #[account(
        mut,
        seeds = [b"vault", owner.key().as_ref()],
        bump = vault.bump,
    )]
    pub vault: Account<'info, Vault>,

    pub owner: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Borrow<'info> {
    #[account(
        mut,
        seeds = [b"vault", owner.key().as_ref()],
        bump = vault.bump,
    )]
    pub vault: Account<'info, Vault>,

    pub owner: Signer<'info>,

    #[account(mut)]
    pub protocol_usdc_vault: Account<'info, TokenAccount>,

    #[account(mut)]
    pub user_usdc_account: Account<'info, TokenAccount>,

    /// CHECK: Protocol authority PDA
    pub protocol_authority: AccountInfo<'info>,

    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Repay<'info> {
    #[account(
        mut,
        seeds = [b"vault", owner.key().as_ref()],
        bump = vault.bump,
    )]
    pub vault: Account<'info, Vault>,

    pub owner: Signer<'info>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct UpdateHealth<'info> {
    #[account(mut)]
    pub vault: Account<'info, Vault>,

    /// CHECK: Must be the Encrypt network authority
    pub encrypt_authority: Signer<'info>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Liquidate<'info> {
    #[account(
        mut,
        constraint = vault.status == VaultStatus::UnderLiquidation @ ShadowFiError::NotUnderLiquidation
    )]
    pub vault: Account<'info, Vault>,

    pub liquidator: Signer<'info>,
    pub system_program: Program<'info, System>,
}

// ── Events ────────────────────────────────────────────────────────
// PRIVACY NOTE: Events emit ZERO financial values
// Only identifiers, timestamps, and proofs are emitted

#[event]
pub struct VaultCreated {
    pub owner: Pubkey,
    pub vault: Pubkey,
    pub dwallet_id: String,
    pub timestamp: i64,
}

#[event]
pub struct CollateralDeposited {
    pub vault: Pubkey,
    pub owner: Pubkey,
    pub source_chain_id: u32,
    pub timestamp: i64,
    // amount: intentionally omitted
}

#[event]
pub struct BorrowExecuted {
    pub vault: Pubkey,
    pub owner: Pubkey,
    pub timestamp: i64,
    // amount: intentionally omitted
}

#[event]
pub struct RepayExecuted {
    pub vault: Pubkey,
    pub owner: Pubkey,
    pub timestamp: i64,
    // amount: intentionally omitted
}

#[event]
pub struct LiquidationTriggered {
    pub vault: Pubkey,
    pub owner: Pubkey,
    pub proof: [u8; PROOF_SIZE],
    pub timestamp: i64,
    // collateral, debt, threshold: intentionally omitted
}

#[event]
pub struct VaultLiquidated {
    pub vault: Pubkey,
    pub owner: Pubkey,
    pub liquidator: Pubkey,
    pub ika_execution_hash: [u8; 32],
    pub timestamp: i64,
    // amounts: intentionally omitted
}

// ── Errors ────────────────────────────────────────────────────────

#[error_code]
pub enum ShadowFiError {
    #[msg("Vault is not in Active status")]
    VaultNotActive,

    #[msg("Unauthorized — caller is not vault owner or authorized entity")]
    Unauthorized,

    #[msg("Invalid dWallet ID format")]
    InvalidDWalletId,

    #[msg("Invalid Encrypt session key")]
    InvalidSessionKey,

    #[msg("Invalid ZK range proof for encrypted value")]
    InvalidProof,

    #[msg("Insufficient collateral — ZK adequacy proof failed")]
    InsufficientCollateral,

    #[msg("Vault is not under liquidation")]
    NotUnderLiquidation,

    #[msg("Invalid liquidation proof — does not match stored proof")]
    InvalidLiquidationProof,

    #[msg("FHE computation verification failed")]
    FHEVerificationFailed,

    #[msg("Ika cross-chain execution failed")]
    IkaExecutionFailed,
}
